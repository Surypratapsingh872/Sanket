from __future__ import annotations

import math
from collections.abc import Sequence
from typing import Any

import numpy as np
import torch

# Verified ISLiM 94-keypoint contract from ahmedshoaib/ISLiM scripts/preprocess/extract_keypoints.py
POSE_INDICES: tuple[int, ...] = (11, 12, 13, 14, 23, 24)  # L/R shoulder, elbow, hip
FACE_LIPS: tuple[int, ...] = (
    61, 146, 91, 181, 84, 17, 314, 405, 321, 375,
    291, 409, 270, 95, 88, 178, 87, 14, 78, 308,
)
FACE_EYES: tuple[int, ...] = (
    33, 133, 160, 158, 153, 144, 145, 246,
    362, 263, 387, 385, 380, 373, 374, 249,
)
FACE_EYEBROWS: tuple[int, ...] = (
    107, 66, 105, 63, 70, 336, 296, 334, 293, 300,
)
FACE_INDICES: tuple[int, ...] = FACE_LIPS + FACE_EYES + FACE_EYEBROWS

NUM_KEYPOINTS = 94
KEYPOINT_COORDS = 4
MAX_MISSING_CONSECUTIVE = 5


def _safe_float(val: Any, default: float = 0.0) -> float:
    if val is None:
        return default
    try:
        parsed = float(val)
    except (TypeError, ValueError):
        return default
    return parsed if math.isfinite(parsed) else default


def _extract_point_tuple(pt: Any, default_visibility: float = 1.0) -> tuple[float, float, float, float]:
    if isinstance(pt, dict):
        x = _safe_float(pt.get("x"), 0.0)
        y = _safe_float(pt.get("y"), 0.0)
        z = _safe_float(pt.get("z"), 0.0)
        raw_vis = pt.get("visibility")
        if raw_vis is None:
            raw_vis = pt.get("score")
        vis = _safe_float(raw_vis, default_visibility)
        return (x, y, z, vis)
    if isinstance(pt, (list, tuple, np.ndarray)):
        x = _safe_float(pt[0], 0.0) if len(pt) > 0 else 0.0
        y = _safe_float(pt[1], 0.0) if len(pt) > 1 else 0.0
        z = _safe_float(pt[2], 0.0) if len(pt) > 2 else 0.0
        vis = _safe_float(pt[3], default_visibility) if len(pt) > 3 else default_visibility
        return (x, y, z, vis)
    x = _safe_float(getattr(pt, "x", None), 0.0)
    y = _safe_float(getattr(pt, "y", None), 0.0)
    z = _safe_float(getattr(pt, "z", None), 0.0)
    raw_vis = getattr(pt, "visibility", None)
    if raw_vis is None:
        raw_vis = getattr(pt, "score", None)
    vis = _safe_float(raw_vis, default_visibility)
    return (x, y, z, vis)


def frame_landmarks_to_94x4(frame_data: Any) -> tuple[np.ndarray, dict[str, Any]]:
    """
    Convert a single frame of MediaPipe Holistic landmarks (dict, Pydantic object,
    or raw MP NormalizedLandmarkList container) into the exact (94, 4) float32 tensor
    expected by ISLiM, returning `(kp_94x4, quality_metrics)`.
    """
    kp = np.zeros((NUM_KEYPOINTS, KEYPOINT_COORDS), dtype=np.float32)

    if isinstance(frame_data, np.ndarray) and frame_data.shape == (NUM_KEYPOINTS, KEYPOINT_COORDS):
        kp = frame_data.astype(np.float32, copy=True)
        has_hands = bool((kp[6:48, 3] > 0.5).any())
        has_pose = bool((kp[0:6, 3] > 0.5).any())
        return kp, {"has_hands": has_hands, "has_pose": has_pose, "has_face": bool((kp[48:94, 3] > 0.25).any())}

    def _get_field(name: str, alt: str | None = None) -> Any:
        if isinstance(frame_data, dict):
            val = frame_data.get(name)
            return val if val is not None or not alt else frame_data.get(alt)
        val = getattr(frame_data, name, None)
        if val is None and alt:
            val = getattr(frame_data, alt, None)
        return val

    def _seq_of(raw: Any) -> Sequence[Any] | None:
        if raw is None:
            return None
        if hasattr(raw, "landmark"):
            return raw.landmark
        if isinstance(raw, (list, tuple, np.ndarray)):
            return raw
        return None

    pose_seq = _seq_of(_get_field("pose_landmarks", "pose"))
    left_hand_seq = _seq_of(_get_field("left_hand_landmarks", "left_hand"))
    right_hand_seq = _seq_of(_get_field("right_hand_landmarks", "right_hand"))
    face_seq = _seq_of(_get_field("face_landmarks", "face"))

    has_pose = False
    if pose_seq is not None and len(pose_seq) >= max(POSE_INDICES) + 1:
        for i, idx in enumerate(POSE_INDICES):
            x, y, z, vis = _extract_point_tuple(pose_seq[idx], default_visibility=1.0)
            kp[i] = (x, y, z, vis)
        has_pose = bool((kp[0:6, 3] > 0.5).any())
    elif pose_seq is not None and len(pose_seq) == 6:
        for i in range(6):
            kp[i] = _extract_point_tuple(pose_seq[i], default_visibility=1.0)
        has_pose = bool((kp[0:6, 3] > 0.5).any())

    has_left_hand = False
    if left_hand_seq is not None and len(left_hand_seq) >= 21:
        for i in range(21):
            x, y, z, _ = _extract_point_tuple(left_hand_seq[i], default_visibility=1.0)
            kp[6 + i] = (x, y, z, 1.0)
        has_left_hand = True

    has_right_hand = False
    if right_hand_seq is not None and len(right_hand_seq) >= 21:
        for i in range(21):
            x, y, z, _ = _extract_point_tuple(right_hand_seq[i], default_visibility=1.0)
            kp[27 + i] = (x, y, z, 1.0)
        has_right_hand = True

    has_face = False
    if face_seq is not None:
        if len(face_seq) >= max(FACE_INDICES) + 1:
            for i, idx in enumerate(FACE_INDICES):
                x, y, z, _ = _extract_point_tuple(face_seq[idx], default_visibility=1.0)
                kp[48 + i] = (x, y, z, 1.0 if z > -0.5 else 0.5)
            has_face = True
        elif len(face_seq) == len(FACE_INDICES):
            for i in range(len(FACE_INDICES)):
                x, y, z, _ = _extract_point_tuple(face_seq[i], default_visibility=1.0)
                kp[48 + i] = (x, y, z, 1.0 if z > -0.5 else 0.5)
            has_face = True

    return kp, {
        "has_hands": has_left_hand or has_right_hand,
        "has_left_hand": has_left_hand,
        "has_right_hand": has_right_hand,
        "has_pose": has_pose,
        "has_face": has_face,
    }


def interpolate_keypoints(kp_seq: np.ndarray, max_gap: int = MAX_MISSING_CONSECUTIVE) -> np.ndarray:
    """
    Official ISLiM gap interpolation over gaps <= max_gap frames where visibility > 0.5,
    plus leading/trailing boundary hold.
    """
    seq = kp_seq.astype(np.float32, copy=True)
    T, K, _ = seq.shape
    for k in range(K):
        valid = np.where(seq[:, k, 3] > 0.5)[0]
        if len(valid) == 0:
            seq[:, k, :] = 0.0
            continue
        for i in range(len(valid) - 1):
            a, b = int(valid[i]), int(valid[i + 1])
            gap = b - a
            if 1 < gap <= max_gap:
                for j in range(1, gap):
                    alpha = j / gap
                    seq[a + j, k, :3] = (1.0 - alpha) * seq[a, k, :3] + alpha * seq[b, k, :3]
                    seq[a + j, k, 3] = (1.0 - alpha) * seq[a, k, 3] + alpha * seq[b, k, 3]
        first_v, last_v = int(valid[0]), int(valid[-1])
        for f in range(first_v):
            if seq[f, k, 3] < 0.5:
                seq[f, k] = seq[first_v, k]
        for f in range(last_v + 1, T):
            if seq[f, k, 3] < 0.5:
                seq[f, k] = seq[last_v, k]
    seq[seq[:, :, 3] < 0.5] = 0.0
    return seq


def normalize_and_sample_keypoints(
    kp_seq: np.ndarray, max_frames: int = 128
) -> tuple[torch.Tensor, int]:
    """
    Official ISLiM sequence normalization (`_normalize_keypoints` in src/data/dataset.py):
    1. Independent global min-max normalization for X, Y, Z across (T, 94).
    2. Uniform sampling via torch.linspace if T > max_frames, else right zero-padding.
    3. Transpose (T, 94, 4) -> (4, 94, max_frames) and add batch dim (1, 4, 94, max_frames).
    """
    if kp_seq.ndim != 3 or kp_seq.shape[1:] != (NUM_KEYPOINTS, KEYPOINT_COORDS):
        raise ValueError(
            f"Expected keypoint sequence shape (T, {NUM_KEYPOINTS}, {KEYPOINT_COORDS}), got {kp_seq.shape}"
        )

    seq = kp_seq.astype(np.float32, copy=True)
    x, y, z = seq[:, :, 0:1], seq[:, :, 1:2], seq[:, :, 2:3]
    for arr in (x, y, z):
        arr_min = float(arr.min())
        rng = float(arr.max()) - arr_min
        if rng > 1e-8:
            arr[...] = (arr - arr_min) / rng
        else:
            arr[...] = arr - arr_min
    seq[:, :, :3] = np.concatenate([x, y, z], axis=2)

    orig_len = seq.shape[0]
    if orig_len > max_frames:
        indices = torch.linspace(0, orig_len - 1, max_frames).long().numpy()
        seq = seq[indices]
    elif orig_len < max_frames:
        pad = np.zeros((max_frames - orig_len, NUM_KEYPOINTS, KEYPOINT_COORDS), dtype=np.float32)
        seq = np.concatenate([seq, pad], axis=0)

    # (max_frames, 94, 4) -> (4, 94, max_frames) -> (1, 4, 94, max_frames)
    tensor_chw = np.transpose(seq, (2, 1, 0))
    batched = torch.from_numpy(tensor_chw).float().unsqueeze(0)
    return batched, min(orig_len, max_frames)
