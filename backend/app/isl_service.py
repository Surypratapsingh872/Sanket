from __future__ import annotations

import os

os.environ.setdefault("USE_TF", "0")
os.environ.setdefault("TRANSFORMERS_NO_TF", "1")

import json
import math
import re
import threading
import time
from collections import deque
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F
from transformers import T5Config, T5ForConditionalGeneration, T5TokenizerFast

from .config import settings
from .isl_adapter import (
    KEYPOINT_COORDS,
    NUM_KEYPOINTS,
    frame_landmarks_to_94x4,
    interpolate_keypoints,
    normalize_and_sample_keypoints,
)


class TemporalConv1D(nn.Module):
    def __init__(self, in_channels: int, out_channels: int, kernel_size: int = 5, dropout: float = 0.1):
        super().__init__()
        padding = kernel_size // 2
        self.conv = nn.Conv1d(in_channels, out_channels, kernel_size, padding=padding)
        self.bn = nn.BatchNorm1d(out_channels)
        self.dropout = nn.Dropout(dropout)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return self.dropout(F.relu(self.bn(self.conv(x))))


class FullFrameVisualEncoder(nn.Module):
    """Exact ISLiM visual encoder matching `ISLiM_full_posestitch_pre_processed.pt`."""

    def __init__(
        self,
        keypoint_dim: int = KEYPOINT_COORDS,
        num_keypoints: int = NUM_KEYPOINTS,
        temporal_channels: tuple[int, ...] = (376, 256, 256),
        temporal_kernel: int = 5,
        transformer_embed_dim: int = 512,
        transformer_num_heads: int = 8,
        transformer_num_layers: int = 4,
        transformer_dropout: float = 0.1,
        output_dim: int = 512,
    ):
        super().__init__()
        flat_dim = num_keypoints * keypoint_dim
        self.keypoint_proj = nn.Linear(flat_dim, temporal_channels[0])
        self.temporal_convs = nn.ModuleList()
        in_ch = temporal_channels[0]
        for out_ch in temporal_channels[1:]:
            self.temporal_convs.append(
                TemporalConv1D(in_ch, out_ch, temporal_kernel, transformer_dropout)
            )
            in_ch = out_ch
        self.transformer_proj = nn.Linear(temporal_channels[-1], transformer_embed_dim)
        self.pos_embedding = nn.Parameter(torch.randn(1, 1000, transformer_embed_dim) * 0.1)
        self.attention_query = nn.Parameter(torch.randn(1, 1, transformer_embed_dim) * 0.1)
        encoder_layer = nn.TransformerEncoderLayer(
            d_model=transformer_embed_dim,
            nhead=transformer_num_heads,
            dim_feedforward=transformer_embed_dim * 4,
            dropout=transformer_dropout,
            activation="gelu",
            batch_first=True,
            norm_first=True,
        )
        self.transformer = nn.TransformerEncoder(encoder_layer, num_layers=transformer_num_layers)
        self.attention_proj = nn.Linear(transformer_embed_dim, 1)
        self.output_proj = nn.Linear(transformer_embed_dim, output_dim)
        self.layer_norm = nn.LayerNorm(transformer_embed_dim)

    def _encode_sequence(self, keypoints: torch.Tensor, mask: torch.Tensor | None = None) -> torch.Tensor:
        if keypoints.dim() == 4 and keypoints.shape[1] == KEYPOINT_COORDS:
            keypoints = keypoints.permute(0, 3, 2, 1)
        B, T, _, _ = keypoints.shape
        x = self.keypoint_proj(keypoints.reshape(B, T, -1))
        x = x.transpose(1, 2)
        for conv in self.temporal_convs:
            x = conv(x)
        x = x.transpose(1, 2)
        x = self.transformer_proj(x)
        if x.shape[1] <= self.pos_embedding.shape[1]:
            x = x + self.pos_embedding[:, : x.shape[1], :]
        x = self.transformer(x, src_key_padding_mask=mask)
        x = self.layer_norm(x)
        return x

    def get_sequence_output(self, keypoints: torch.Tensor, mask: torch.Tensor | None = None) -> torch.Tensor:
        x = self._encode_sequence(keypoints, mask)
        return self.output_proj(x)


class ISLiMEncoderWrapper(nn.Module):
    def __init__(self, max_frames: int = 128):
        super().__init__()
        self.max_frames = max_frames
        self.encoder = FullFrameVisualEncoder()

    def _normalize_frames(self, keypoints: torch.Tensor) -> torch.Tensor:
        if keypoints.dim() == 4 and keypoints.shape[1] == KEYPOINT_COORDS:
            keypoints = keypoints.permute(0, 3, 2, 1)
        B, T, K, D = keypoints.shape
        if T > self.max_frames:
            idx = torch.linspace(0, T - 1, self.max_frames).long().to(keypoints.device)
            keypoints = keypoints[:, idx, :, :]
        elif T < self.max_frames:
            pad = torch.zeros(B, self.max_frames - T, K, D, device=keypoints.device, dtype=keypoints.dtype)
            keypoints = torch.cat([keypoints, pad], dim=1)
        return keypoints

    def get_sequence_output(self, keypoints: torch.Tensor) -> torch.Tensor:
        keypoints = self._normalize_frames(keypoints)
        return self.encoder.get_sequence_output(keypoints)


class LoadedISLiM(nn.Module):
    def __init__(self, t5_cfg_dict: dict[str, Any] | None = None):
        super().__init__()
        max_frames = int((t5_cfg_dict or {}).get("max_target_len", 128))
        self.visual_encoder = ISLiMEncoderWrapper(max_frames=max_frames)
        cfg = T5Config(
            vocab_size=int((t5_cfg_dict or {}).get("vocab_size", 32128)),
            d_model=int((t5_cfg_dict or {}).get("d_model", 512)),
            d_kv=int((t5_cfg_dict or {}).get("d_kv", 64)),
            num_layers=int((t5_cfg_dict or {}).get("num_layers", 6)),
            num_decoder_layers=int((t5_cfg_dict or {}).get("num_decoder_layers", 6)),
            num_heads=int((t5_cfg_dict or {}).get("num_heads", 8)),
            d_ff=int((t5_cfg_dict or {}).get("d_ff", 2048)),
            pad_token_id=int((t5_cfg_dict or {}).get("pad_token_id", 0)),
            eos_token_id=int((t5_cfg_dict or {}).get("eos_token_id", 1)),
            decoder_start_token_id=int((t5_cfg_dict or {}).get("decoder_start_token_id", 0)),
        )
        self.t5 = T5ForConditionalGeneration(cfg)


@dataclass(slots=True)
class IslPredictionResult:
    status: str  # model_not_loaded | insufficient_frames | no_sign_detected | low_confidence | predicted | inference_failed
    text: str | None
    raw_text: str | None
    confidence_score: float | None
    avg_logprob: float | None
    frames_used: int
    hand_frames_count: int
    inference_ms: float
    is_duplicate: bool
    uncertainty_note: str | None
    model_provider: str = "islim"
    alternate_predictions: list[dict[str, Any]] | None = None
    gloss_tokens: list[str] | None = None
    segment_boundary: str = "window_stride"
    clinical_analysis: dict[str, Any] | None = None
    error: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "status": self.status,
            "model_provider": self.model_provider,
            "alternate_predictions": self.alternate_predictions or [],
            "text": self.text,
            "raw_text": self.raw_text,
            "gloss_tokens": self.gloss_tokens or [],
            "gloss_source": (
                "isign_t5_decoded_tokens"
                if self.model_provider == "isign"
                else "islim_t5_decoded_tokens"
            ),
            "segment_boundary": self.segment_boundary,
            "clinical_analysis": self.clinical_analysis or {},
            "confidence_score": self.confidence_score,
            "avg_logprob": self.avg_logprob,
            "frames_used": self.frames_used,
            "hand_frames_count": self.hand_frames_count,
            "inference_ms": round(self.inference_ms, 2),
            "is_duplicate": self.is_duplicate,
            "uncertainty_note": self.uncertainty_note,
            "error": self.error,
        }


class _SessionBuffer:
    def __init__(self, max_frames: int) -> None:
        self.frames: deque[np.ndarray] = deque(maxlen=max_frames)
        self.raw_frames: deque[Any] = deque(maxlen=max_frames)
        self.hand_flags: deque[bool] = deque(maxlen=max_frames)
        self.motion_energies: deque[float] = deque(maxlen=max_frames)
        self.prev_hands: np.ndarray | None = None
        self.frames_since_infer: int = 0
        self.active_motion_frames: int = 0
        self.pause_streak: int = 0
        self.last_boundary: str = "window_stride"
        self.last_prediction: str = ""
        self.last_prediction_time: float = 0.0


def _compute_hand_motion_energy(prev_kp: np.ndarray | None, cur_kp: np.ndarray) -> float:
    if prev_kp is None:
        return 0.0
    cur_hands = cur_kp[6:48]
    prev_hands = prev_kp[6:48]
    valid = (cur_hands[:, 3] > 0.5) & (prev_hands[:, 3] > 0.5)
    if not valid.any():
        return 0.0
    diffs = cur_hands[valid, :2] - prev_hands[valid, :2]
    return float(np.linalg.norm(diffs, axis=1).mean())


_NEGATION_WORDS = {"no", "not", "never", "without", "none", "neither", "cannot", "cant", "don't", "dont", "didn't"}
_DURATION_WORDS = {"day", "days", "week", "weeks", "month", "months", "hour", "hours", "since", "yesterday", "today", "morning", "night"}
_SEVERITY_WORDS = {"mild", "moderate", "severe", "worst", "high", "low", "sharp", "dull", "chronic", "acute"}
_CLINICAL_TERMS = {"pain", "fever", "cough", "headache", "chest", "breathing", "dizzy", "nausea", "vomit", "allergy", "rash", "blood", "throat", "stomach", "doctor", "medicine", "tablet", "mg", "dose"}


def _extract_gloss_and_safety(cleaned_text: str) -> tuple[list[str], dict[str, Any]]:
    raw_words = [w.strip(".,!?;:\"'()[]") for w in cleaned_text.split()]
    words = [w for w in raw_words if w]
    gloss_tokens = [w.upper() for w in words]
    lower_set = {w.lower() for w in words}
    analysis = {
        "negations": sorted(lower_set & _NEGATION_WORDS),
        "durations": sorted(lower_set & _DURATION_WORDS),
        "severity": sorted(lower_set & _SEVERITY_WORDS),
        "clinical_terms": sorted(lower_set & _CLINICAL_TERMS),
        "requires_confirmation": True,
    }
    return gloss_tokens, analysis


def _clean_decoded_text(raw: str) -> str:
    cleaned = re.sub(r"\s+", " ", raw).strip()
    return cleaned


def _is_low_quality_text(text: str) -> bool:
    if not text or len(text) < 2:
        return True
    tokens = text.lower().split()
    if len(tokens) >= 4 and len(set(tokens)) == 1:
        return True
    if not any(ch.isalpha() for ch in text):
        return True
    return False


class ISLiMService:
    """Thread-safe singleton managing the pretrained ISLiM model and per-session temporal buffers."""

    def __init__(self) -> None:
        self._load_lock = threading.Lock()
        self._infer_lock = threading.Lock()
        self._buffer_lock = threading.Lock()
        self._model: LoadedISLiM | None = None
        self._tokenizer: T5TokenizerFast | None = None
        self._device = torch.device("cpu")
        self._checkpoint_path: str | None = None
        self._checkpoint_epoch: int | None = None
        self._load_error: str | None = None
        self._load_time_ms: float | None = None
        self._is_loading: bool = False
        self._buffers: dict[str, _SessionBuffer] = {}

    def ensure_loaded(self) -> bool:
        if self._model is not None and self._tokenizer is not None:
            return True
        with self._load_lock:
            if self._model is not None and self._tokenizer is not None:
                return True
            self._is_loading = True
            t0 = time.perf_counter()
            ckpt_path = settings.resolve_islim_checkpoint()
            if ckpt_path is None:
                self._is_loading = False
                self._load_error = (
                    "ISLiM checkpoint file ISLiM_full_posestitch_pre_processed.pt not found. "
                    "Set ISLIM_CHECKPOINT_PATH or place it in backend/models/."
                )
                return False
            try:
                t5_cfg_dict: dict[str, Any] | None = None
                cfg_path = settings.resolve_t5_config()
                if cfg_path is not None:
                    t5_cfg_dict = json.loads(cfg_path.read_text(encoding="utf-8"))

                model = LoadedISLiM(t5_cfg_dict=t5_cfg_dict)
                ckpt = torch.load(ckpt_path, map_location=self._device, weights_only=False)
                state_dict = ckpt["model_state_dict"] if isinstance(ckpt, dict) and "model_state_dict" in ckpt else ckpt
                model.load_state_dict(state_dict, strict=True)
                model.to(self._device)
                model.eval()

                try:
                    tok = T5TokenizerFast.from_pretrained(settings.t5_model_name, local_files_only=True)
                except Exception:
                    tok = T5TokenizerFast.from_pretrained(settings.t5_model_name)

                self._model = model
                self._tokenizer = tok
                self._checkpoint_path = str(ckpt_path)
                if isinstance(ckpt, dict):
                    ep = ckpt.get("epoch")
                    self._checkpoint_epoch = int(ep) if ep is not None else None
                self._load_error = None
                self._load_time_ms = (time.perf_counter() - t0) * 1000.0
                return True
            except Exception as exc:
                self._model = None
                self._tokenizer = None
                self._load_error = f"Failed to load ISLiM checkpoint: {exc}"
                return False
            finally:
                self._is_loading = False

    def status_summary(self) -> dict[str, Any]:
        from .isign_service import isign_service

        ckpt_resolved = settings.resolve_islim_checkpoint()
        return {
            "active_provider": settings.isl_model_provider,
            "loaded": self._model is not None and self._tokenizer is not None,
            "initializing": self._is_loading,
            "checkpoint_found": ckpt_resolved is not None,
            "checkpoint_path": self._checkpoint_path or (str(ckpt_resolved) if ckpt_resolved else None),
            "checkpoint_epoch": self._checkpoint_epoch,
            "device": str(self._device),
            "load_time_ms": round(self._load_time_ms, 1) if self._load_time_ms is not None else None,
            "error": self._load_error,
            "window_frames": settings.isl_window_frames,
            "min_frames_for_inference": settings.isl_min_frames_for_inference,
            "expected_landmarks": NUM_KEYPOINTS,
            "isign": isign_service.status_summary(),
        }

    def push_frame(self, session_key: str, frame_data: Any) -> tuple[int, int, bool]:
        kp_94, quality = frame_landmarks_to_94x4(frame_data)
        has_hands = bool(quality.get("has_hands", False))
        with self._buffer_lock:
            buf = self._buffers.get(session_key)
            if buf is None:
                buf = _SessionBuffer(max_frames=settings.isl_window_frames)
                self._buffers[session_key] = buf
            energy = _compute_hand_motion_energy(buf.prev_hands, kp_94)
            buf.prev_hands = kp_94
            buf.frames.append(kp_94)
            buf.raw_frames.append(frame_data)
            buf.hand_flags.append(has_hands)
            buf.motion_energies.append(energy)
            buf.frames_since_infer += 1

            if has_hands and energy >= 0.005:
                buf.active_motion_frames += 1
                buf.pause_streak = 0
            elif has_hands:
                buf.pause_streak += 1
            else:
                buf.pause_streak += 1

            pause_boundary = (
                len(buf.frames) >= settings.isl_min_frames_for_inference
                and buf.active_motion_frames >= 6
                and buf.pause_streak >= 4
                and buf.frames_since_infer >= 4
            )
            stride_ready = (
                len(buf.frames) >= settings.isl_min_frames_for_inference
                and buf.frames_since_infer >= settings.isl_stride_frames
            )
            if pause_boundary:
                buf.last_boundary = "pause_segmentation"
                buf.active_motion_frames = 0
                buf.pause_streak = 0
            elif stride_ready:
                buf.last_boundary = "window_stride"
            should_infer = pause_boundary or stride_ready
            return len(buf.frames), sum(1 for h in buf.hand_flags if h), should_infer

    def clear_session(self, session_key: str) -> None:
        with self._buffer_lock:
            self._buffers.pop(session_key, None)

    def predict_session(
        self,
        session_key: str,
        *,
        boundary_override: str | None = None,
        model_provider: str | None = None,
    ) -> IslPredictionResult:
        with self._buffer_lock:
            buf = self._buffers.get(session_key)
            if buf is None or len(buf.frames) < settings.isl_min_frames_for_inference:
                return IslPredictionResult(
                    status="insufficient_frames",
                    text=None,
                    raw_text=None,
                    confidence_score=None,
                    avg_logprob=None,
                    frames_used=len(buf.frames) if buf else 0,
                    hand_frames_count=sum(1 for h in buf.hand_flags if h) if buf else 0,
                    inference_ms=0.0,
                    is_duplicate=False,
                    segment_boundary=boundary_override or "buffering",
                    uncertainty_note=f"Buffering signing frames ({len(buf.frames) if buf else 0}/{settings.isl_min_frames_for_inference} minimum).",
                )
            seq_np = np.stack(list(buf.frames), axis=0)
            raw_list = list(buf.raw_frames)
            hand_count = sum(1 for h in buf.hand_flags if h)
            boundary = boundary_override or buf.last_boundary
            buf.frames_since_infer = 0
            last_pred = buf.last_prediction

        if hand_count < max(2, len(seq_np) // 8):
            return IslPredictionResult(
                status="no_sign_detected",
                text=None,
                raw_text=None,
                confidence_score=None,
                avg_logprob=None,
                frames_used=len(seq_np),
                hand_frames_count=hand_count,
                inference_ms=0.0,
                is_duplicate=False,
                uncertainty_note="No clear signing hand landmarks visible in recent frames.",
            )

        provider = (model_provider or settings.isl_model_provider or "islim").strip().lower()
        if provider == "isign":
            from .isign_service import isign_service

            raw_res = isign_service.predict_from_frames(raw_list, previous_text=last_pred)
            cleaned = raw_res.get("text") or ""
            gloss_tokens, clinical_analysis = (
                _extract_gloss_and_safety(cleaned) if cleaned else ([], {"requires_confirmation": True})
            )
            res = IslPredictionResult(
                status=raw_res["status"],
                model_provider="isign",
                text=raw_res.get("text"),
                raw_text=raw_res.get("raw_text"),
                gloss_tokens=gloss_tokens,
                clinical_analysis=clinical_analysis,
                confidence_score=raw_res.get("confidence_score"),
                avg_logprob=raw_res.get("avg_logprob"),
                frames_used=int(raw_res.get("frames_used", len(seq_np))),
                hand_frames_count=int(raw_res.get("hand_frames_count", hand_count)),
                inference_ms=float(raw_res.get("inference_ms", 0.0)),
                is_duplicate=bool(raw_res.get("is_duplicate", False)),
                segment_boundary=boundary,
                uncertainty_note=raw_res.get("uncertainty_note"),
                error=raw_res.get("error"),
            )
        else:
            res = self.predict_sequence(seq_np, hand_count=hand_count, previous_text=last_pred)
            res.segment_boundary = boundary
            if provider == "dual" and raw_list:
                from .isign_service import isign_service

                alt = isign_service.predict_from_frames(raw_list, previous_text=last_pred)
                res.alternate_predictions = [alt]
                res.model_provider = "dual"
                if res.status == "model_not_loaded" and alt.get("status") in ("predicted", "low_confidence"):
                    cleaned_alt = alt.get("text") or ""
                    gt, ca = _extract_gloss_and_safety(cleaned_alt) if cleaned_alt else ([], {"requires_confirmation": True})
                    res.status = alt["status"]
                    res.text = alt.get("text")
                    res.raw_text = alt.get("raw_text")
                    res.gloss_tokens = gt
                    res.clinical_analysis = ca
                    res.inference_ms = float(alt.get("inference_ms", 0.0))
                    res.error = None

        if res.status == "predicted" and res.text:
            with self._buffer_lock:
                cur_buf = self._buffers.get(session_key)
                if cur_buf is not None:
                    cur_buf.last_prediction = res.text
                    cur_buf.last_prediction_time = time.monotonic()
        return res

    def predict_sequence(
        self,
        kp_seq: np.ndarray,
        *,
        hand_count: int | None = None,
        previous_text: str = "",
    ) -> IslPredictionResult:
        if not self.ensure_loaded():
            return IslPredictionResult(
                status="model_not_loaded",
                text=None,
                raw_text=None,
                confidence_score=None,
                avg_logprob=None,
                frames_used=int(kp_seq.shape[0]) if kp_seq.ndim == 3 else 0,
                hand_frames_count=hand_count or 0,
                inference_ms=0.0,
                is_duplicate=False,
                uncertainty_note="ISLiM model checkpoint is not loaded on this server.",
                error=self._load_error,
            )

        if kp_seq.ndim != 3 or kp_seq.shape[1:] != (NUM_KEYPOINTS, KEYPOINT_COORDS):
            return IslPredictionResult(
                status="inference_failed",
                text=None,
                raw_text=None,
                confidence_score=None,
                avg_logprob=None,
                frames_used=0,
                hand_frames_count=0,
                inference_ms=0.0,
                is_duplicate=False,
                uncertainty_note="Invalid landmark shape supplied.",
                error=f"Expected (T, {NUM_KEYPOINTS}, {KEYPOINT_COORDS}), got {kp_seq.shape}",
            )

        T = kp_seq.shape[0]
        if T < settings.isl_min_frames_for_inference:
            return IslPredictionResult(
                status="insufficient_frames",
                text=None,
                raw_text=None,
                confidence_score=None,
                avg_logprob=None,
                frames_used=T,
                hand_frames_count=hand_count if hand_count is not None else int((kp_seq[:, 6:48, 3] > 0.5).any(axis=1).sum()),
                inference_ms=0.0,
                is_duplicate=False,
                uncertainty_note=f"Need at least {settings.isl_min_frames_for_inference} frames for temporal inference.",
            )

        computed_hands = (
            hand_count
            if hand_count is not None
            else int((kp_seq[:, 6:48, 3] > 0.5).any(axis=1).sum())
        )
        if computed_hands == 0:
            return IslPredictionResult(
                status="no_sign_detected",
                text=None,
                raw_text=None,
                confidence_score=None,
                avg_logprob=None,
                frames_used=T,
                hand_frames_count=0,
                inference_ms=0.0,
                is_duplicate=False,
                uncertainty_note="No hand landmarks present in sequence.",
            )

        t0 = time.perf_counter()
        try:
            interpolated = interpolate_keypoints(kp_seq)
            tensor_in, used_frames = normalize_and_sample_keypoints(
                interpolated, max_frames=settings.isl_max_sequence_frames
            )
            tensor_in = tensor_in.to(self._device)

            with self._infer_lock:
                assert self._model is not None and self._tokenizer is not None
                with torch.no_grad():
                    enc_out = self._model.visual_encoder.get_sequence_output(tensor_in)
                    gen_out = self._model.t5.generate(
                        inputs_embeds=enc_out,
                        max_length=64,
                        num_beams=4,
                        repetition_penalty=1.5,
                        no_repeat_ngram_size=3,
                        length_penalty=1.2,
                        early_stopping=True,
                        return_dict_in_generate=True,
                        output_scores=True,
                    )
                seq_ids = gen_out.sequences[0]
                raw_text = self._tokenizer.decode(seq_ids, skip_special_tokens=True)

            elapsed_ms = (time.perf_counter() - t0) * 1000.0
            cleaned = _clean_decoded_text(raw_text)
            gloss_tokens, clinical_analysis = _extract_gloss_and_safety(cleaned)

            avg_logprob: float | None = None
            confidence_score: float | None = None
            if hasattr(gen_out, "sequences_scores") and gen_out.sequences_scores is not None:
                raw_score = float(gen_out.sequences_scores[0].item())
                if math.isfinite(raw_score):
                    avg_logprob = round(raw_score, 4)
                    confidence_score = round(float(max(0.0, min(1.0, math.exp(raw_score)))), 4)

            if _is_low_quality_text(cleaned):
                return IslPredictionResult(
                    status="low_confidence",
                    text=None,
                    raw_text=raw_text,
                    gloss_tokens=gloss_tokens,
                    clinical_analysis=clinical_analysis,
                    confidence_score=confidence_score,
                    avg_logprob=avg_logprob,
                    frames_used=used_frames,
                    hand_frames_count=computed_hands,
                    inference_ms=elapsed_ms,
                    is_duplicate=False,
                    uncertainty_note="Model output did not form a valid sign phrase; patient confirmation or typing recommended.",
                )

            if avg_logprob is not None and avg_logprob < settings.isl_min_avg_logprob:
                return IslPredictionResult(
                    status="low_confidence",
                    text=cleaned,
                    raw_text=raw_text,
                    gloss_tokens=gloss_tokens,
                    clinical_analysis=clinical_analysis,
                    confidence_score=confidence_score,
                    avg_logprob=avg_logprob,
                    frames_used=used_frames,
                    hand_frames_count=computed_hands,
                    inference_ms=elapsed_ms,
                    is_duplicate=bool(previous_text and cleaned.lower() == previous_text.lower()),
                    uncertainty_note="Low sequence log-probability from ISLiM T5 decoder; review carefully before confirming.",
                )

            is_dup = bool(previous_text and cleaned.lower() == previous_text.lower())
            return IslPredictionResult(
                status="predicted",
                text=cleaned,
                raw_text=raw_text,
                gloss_tokens=gloss_tokens,
                clinical_analysis=clinical_analysis,
                confidence_score=confidence_score,
                avg_logprob=avg_logprob,
                frames_used=used_frames,
                hand_frames_count=computed_hands,
                inference_ms=elapsed_ms,
                is_duplicate=is_dup,
                uncertainty_note=(
                    "Generated by ISLiM visual-to-T5 model from pose landmarks; please verify clinical accuracy before confirming."
                ),
            )
        except Exception as exc:
            return IslPredictionResult(
                status="inference_failed",
                text=None,
                raw_text=None,
                confidence_score=None,
                avg_logprob=None,
                frames_used=T,
                hand_frames_count=computed_hands,
                inference_ms=(time.perf_counter() - t0) * 1000.0,
                is_duplicate=False,
                uncertainty_note="Inference error occurred.",
                error=str(exc),
            )


islim_service = ISLiMService()
