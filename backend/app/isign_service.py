from __future__ import annotations

import math
import os
import threading
import time
from pathlib import Path
from typing import Any

os.environ.setdefault("USE_TF", "0")
os.environ.setdefault("TRANSFORMERS_NO_TF", "1")

import numpy as np
import torch
import torch.nn as nn
from huggingface_hub import snapshot_download
from transformers import AutoTokenizer, T5ForConditionalGeneration

from .config import settings
from .isl_adapter import _extract_point_tuple

ISIGN_POSE_POINTS = 33
ISIGN_HAND_POINTS = 21
ISIGN_TOTAL_POINTS = ISIGN_POSE_POINTS + ISIGN_HAND_POINTS * 2  # 75
ISIGN_BASE_DIM = ISIGN_TOTAL_POINTS * 4  # 300
ISIGN_MOTION_DIM = ISIGN_BASE_DIM * 2  # 600


class ISignPoseEncoder(nn.Module):
    """Exact PoseEncoder architecture from manavdhamecha77/iSign-t5-pose-to-text inference/model.py."""

    def __init__(self, pose_dim: int = ISIGN_MOTION_DIM, embedding_dim: int = 512, hidden_dim: int = 256):
        super().__init__()
        self.pose_dim = pose_dim
        self.embedding_dim = embedding_dim
        self.encoder = nn.Sequential(
            nn.Linear(pose_dim, hidden_dim),
            nn.ReLU(),
            nn.Dropout(0.1),
            nn.Linear(hidden_dim, embedding_dim),
        )

    def forward(self, pose: torch.Tensor) -> torch.Tensor:
        return self.encoder(pose)


def frame_landmarks_to_isign_300(frame_data: Any) -> tuple[np.ndarray, bool]:
    """
    Convert one frame of MediaPipe Holistic output into the exact flat 300-float vector
    expected by iSign (`POSE_LANDMARKS` [33*4] + `LEFT_HAND_LANDMARKS` [21*4] + `RIGHT_HAND_LANDMARKS` [21*4]).
    """
    vec = np.zeros((ISIGN_TOTAL_POINTS, 4), dtype=np.float32)

    def _get(name: str, alt: str) -> Any:
        if isinstance(frame_data, dict):
            v = frame_data.get(name)
            return v if v is not None else frame_data.get(alt)
        v = getattr(frame_data, name, None)
        return v if v is not None else getattr(frame_data, alt, None)

    def _seq(raw: Any) -> Any:
        if raw is None:
            return None
        return raw.landmark if hasattr(raw, "landmark") else raw

    has_hands = False
    pose_seq = _seq(_get("pose_landmarks", "pose"))
    if pose_seq is not None:
        for i in range(min(ISIGN_POSE_POINTS, len(pose_seq))):
            vec[i] = _extract_point_tuple(pose_seq[i], default_visibility=1.0)

    lh_seq = _seq(_get("left_hand_landmarks", "left_hand"))
    if lh_seq is not None and len(lh_seq) > 0:
        has_hands = True
        for i in range(min(ISIGN_HAND_POINTS, len(lh_seq))):
            vec[ISIGN_POSE_POINTS + i] = _extract_point_tuple(lh_seq[i], default_visibility=1.0)

    rh_seq = _seq(_get("right_hand_landmarks", "right_hand"))
    if rh_seq is not None and len(rh_seq) > 0:
        has_hands = True
        offset = ISIGN_POSE_POINTS + ISIGN_HAND_POINTS
        for i in range(min(ISIGN_HAND_POINTS, len(rh_seq))):
            vec[offset + i] = _extract_point_tuple(rh_seq[i], default_visibility=1.0)

    return vec.reshape(-1), has_hands


def preprocess_isign_sequence(
    raw_frames: list[Any],
    *,
    max_length: int = 128,
    use_motion: bool = True,
) -> tuple[np.ndarray, int, int]:
    """
    Reproduce `manavdhamecha77/iSign-t5-pose-to-text/inference/pose_utils.py`:
    extract (T, 300) keypoints -> z-score normalize per feature -> append velocity v[t]=x[t]-x[t-1] -> truncate/pad.
    Returns `(padded_array [<=max_length, 600], actual_length, hand_frames_count)`.
    """
    if not raw_frames:
        dim = ISIGN_MOTION_DIM if use_motion else ISIGN_BASE_DIM
        return np.zeros((1, dim), dtype=np.float32), 0, 0

    rows: list[np.ndarray] = []
    hand_count = 0
    for f in raw_frames:
        vec, has_hand = frame_landmarks_to_isign_300(f)
        rows.append(vec)
        if has_hand:
            hand_count += 1

    pose = np.stack(rows, axis=0).astype(np.float32)  # (T, 300)
    if pose.shape[0] > max_length:
        idx = np.linspace(0, pose.shape[0] - 1, max_length, dtype=int)
        pose = pose[idx]

    mean = np.nanmean(pose, axis=0, keepdims=True)
    std = np.nanstd(pose, axis=0, keepdims=True)
    pose = np.nan_to_num((pose - mean) / np.where(std == 0, 1.0, std)).astype(np.float32)

    if use_motion:
        velocity = np.zeros_like(pose, dtype=np.float32)
        if pose.shape[0] > 1:
            velocity[1:] = pose[1:] - pose[:-1]
        pose = np.concatenate([pose, velocity], axis=1)

    return pose, int(pose.shape[0]), hand_count


class ISignPoseService:
    """
    Thread-safe singleton wrapping pretrained `manavdhamecha77/iSign-t5-pose-to-text`
    (PoseEncoder MLP 600->256->512 + fine-tuned T5-small on 18,867 continuous iSign sentences).
    """

    def __init__(self) -> None:
        self._load_lock = threading.Lock()
        self._infer_lock = threading.Lock()
        self._pose_encoder: ISignPoseEncoder | None = None
        self._t5: T5ForConditionalGeneration | None = None
        self._tokenizer: Any = None
        self._device = torch.device("cpu")
        self._variant_dir: str | None = None
        self._param_count: int | None = None
        self._load_error: str | None = None
        self._load_time_ms: float | None = None
        self._is_loading: bool = False

    def _resolve_variant_dir(self) -> Path | None:
        if settings.isign_model_dir:
            p = Path(settings.isign_model_dir)
            if (p / "pose_encoder.pt").is_file() and (p / "t5").is_dir():
                return p
        variant = settings.isign_variant.strip() or "t5-small-motion"
        try:
            snap = Path(
                snapshot_download(
                    settings.isign_model_id,
                    allow_patterns=[f"{variant}/*", "README.md"],
                    local_files_only=True,
                )
            )
            vdir = snap / variant
            if (vdir / "pose_encoder.pt").is_file() and (vdir / "t5").is_dir():
                return vdir
        except Exception:
            pass
        return None

    def ensure_loaded(self) -> bool:
        if self._pose_encoder is not None and self._t5 is not None and self._tokenizer is not None:
            return True
        with self._load_lock:
            if self._pose_encoder is not None and self._t5 is not None and self._tokenizer is not None:
                return True
            self._is_loading = True
            t0 = time.perf_counter()
            try:
                vdir = self._resolve_variant_dir()
                if vdir is None:
                    variant = settings.isign_variant.strip() or "t5-small-motion"
                    snap = Path(
                        snapshot_download(
                            settings.isign_model_id,
                            allow_patterns=[f"{variant}/*", "README.md"],
                        )
                    )
                    vdir = snap / variant
                if not (vdir / "pose_encoder.pt").is_file() or not (vdir / "t5").is_dir():
                    self._load_error = f"iSign weights missing inside {vdir}"
                    return False

                t5_model = T5ForConditionalGeneration.from_pretrained(str(vdir / "t5"))
                pose_sd = torch.load(vdir / "pose_encoder.pt", map_location=self._device, weights_only=True)
                in_dim = int(pose_sd["encoder.0.weight"].shape[1])
                hid_dim = int(pose_sd["encoder.0.weight"].shape[0])
                emb_dim = int(pose_sd["encoder.3.weight"].shape[0])

                pose_enc = ISignPoseEncoder(pose_dim=in_dim, embedding_dim=emb_dim, hidden_dim=hid_dim)
                pose_enc.load_state_dict(pose_sd, strict=True)
                pose_enc.to(self._device).eval()
                t5_model.to(self._device).eval()

                try:
                    tok = AutoTokenizer.from_pretrained(settings.t5_model_name, local_files_only=True)
                except Exception:
                    tok = AutoTokenizer.from_pretrained(settings.t5_model_name)

                self._pose_encoder = pose_enc
                self._t5 = t5_model
                self._tokenizer = tok
                self._variant_dir = str(vdir)
                self._param_count = int(
                    sum(p.numel() for p in pose_enc.parameters()) + sum(p.numel() for p in t5_model.parameters())
                )
                self._load_error = None
                self._load_time_ms = (time.perf_counter() - t0) * 1000.0
                return True
            except Exception as exc:
                self._pose_encoder = None
                self._t5 = None
                self._tokenizer = None
                self._load_error = f"Failed to load iSign model: {exc}"
                return False
            finally:
                self._is_loading = False

    def status_summary(self) -> dict[str, Any]:
        cached_dir = self._resolve_variant_dir()
        return {
            "model_id": settings.isign_model_id,
            "variant": settings.isign_variant,
            "loaded": self._pose_encoder is not None and self._t5 is not None,
            "initializing": self._is_loading,
            "cached": cached_dir is not None,
            "variant_dir": self._variant_dir or (str(cached_dir) if cached_dir else None),
            "param_count": self._param_count,
            "expected_input_dim": ISIGN_MOTION_DIM,
            "expected_landmarks": ISIGN_TOTAL_POINTS,
            "load_time_ms": round(self._load_time_ms, 1) if self._load_time_ms is not None else None,
            "error": self._load_error,
        }

    def predict_from_frames(self, raw_frames: list[Any], *, previous_text: str = "") -> dict[str, Any]:
        t0 = time.perf_counter()
        if not self.ensure_loaded():
            return {
                "model_provider": "isign",
                "status": "model_not_loaded",
                "text": None,
                "raw_text": None,
                "confidence_score": None,
                "avg_logprob": None,
                "frames_used": len(raw_frames),
                "hand_frames_count": 0,
                "inference_ms": 0.0,
                "is_duplicate": False,
                "uncertainty_note": "iSign Pose-to-Text model could not be loaded.",
                "error": self._load_error,
            }

        use_motion = self._pose_encoder.pose_dim == ISIGN_MOTION_DIM  # type: ignore[union-attr]
        pose_np, used_frames, hand_cnt = preprocess_isign_sequence(
            raw_frames, max_length=settings.isl_max_sequence_frames, use_motion=use_motion
        )
        if used_frames < settings.isl_min_frames_for_inference:
            return {
                "model_provider": "isign",
                "status": "insufficient_frames",
                "text": None,
                "raw_text": None,
                "confidence_score": None,
                "avg_logprob": None,
                "frames_used": used_frames,
                "hand_frames_count": hand_cnt,
                "inference_ms": 0.0,
                "is_duplicate": False,
                "uncertainty_note": f"Need at least {settings.isl_min_frames_for_inference} frames for iSign sequence inference.",
            }
        if hand_cnt == 0:
            return {
                "model_provider": "isign",
                "status": "no_sign_detected",
                "text": None,
                "raw_text": None,
                "confidence_score": None,
                "avg_logprob": None,
                "frames_used": used_frames,
                "hand_frames_count": 0,
                "inference_ms": 0.0,
                "is_duplicate": False,
                "uncertainty_note": "No hand landmarks present in buffered frames.",
            }

        try:
            pose_tensor = torch.from_numpy(pose_np).unsqueeze(0).to(self._device)  # (1, T, D)
            attn_mask = torch.ones((1, used_frames), dtype=torch.long, device=self._device)
            with self._infer_lock:
                assert self._pose_encoder is not None and self._t5 is not None and self._tokenizer is not None
                with torch.no_grad():
                    embeds = self._pose_encoder(pose_tensor)
                    gen_out = self._t5.generate(
                        inputs_embeds=embeds,
                        attention_mask=attn_mask,
                        max_length=64,
                        num_beams=4,
                        length_penalty=2.0,
                        early_stopping=True,
                        return_dict_in_generate=True,
                        output_scores=True,
                    )
                raw_text = self._tokenizer.decode(gen_out.sequences[0], skip_special_tokens=True)

            elapsed_ms = (time.perf_counter() - t0) * 1000.0
            cleaned = " ".join(raw_text.split()).strip()
            avg_logprob: float | None = None
            confidence_score: float | None = None
            if hasattr(gen_out, "sequences_scores") and gen_out.sequences_scores is not None:
                raw_score = float(gen_out.sequences_scores[0].item())
                if math.isfinite(raw_score):
                    avg_logprob = round(raw_score, 4)
                    confidence_score = round(float(max(0.0, min(1.0, math.exp(raw_score)))), 4)

            if not cleaned or len(cleaned) < 2 or not any(c.isalpha() for c in cleaned):
                return {
                    "model_provider": "isign",
                    "status": "low_confidence",
                    "text": None,
                    "raw_text": raw_text,
                    "confidence_score": confidence_score,
                    "avg_logprob": avg_logprob,
                    "frames_used": used_frames,
                    "hand_frames_count": hand_cnt,
                    "inference_ms": elapsed_ms,
                    "is_duplicate": False,
                    "uncertainty_note": "iSign output did not form a readable clinical phrase.",
                }

            return {
                "model_provider": "isign",
                "status": "predicted",
                "text": cleaned,
                "raw_text": raw_text,
                "confidence_score": confidence_score,
                "avg_logprob": avg_logprob,
                "frames_used": used_frames,
                "hand_frames_count": hand_cnt,
                "inference_ms": elapsed_ms,
                "is_duplicate": bool(previous_text and cleaned.lower() == previous_text.lower()),
                "uncertainty_note": "Generated by iSign-t5-pose-to-text continuous pose model; review before confirming.",
            }
        except Exception as exc:
            return {
                "model_provider": "isign",
                "status": "inference_failed",
                "text": None,
                "raw_text": None,
                "confidence_score": None,
                "avg_logprob": None,
                "frames_used": used_frames,
                "hand_frames_count": hand_cnt,
                "inference_ms": (time.perf_counter() - t0) * 1000.0,
                "is_duplicate": False,
                "uncertainty_note": "iSign inference failed.",
                "error": str(exc),
            }


isign_service = ISignPoseService()
