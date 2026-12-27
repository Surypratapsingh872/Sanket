import json
from pathlib import Path

import cv2
import numpy as np

from app.landmark_extractor import MediaPipeHolisticSession
from .normalizer import TOTAL_FEATURE_DIM, normalize_landmark_sequence
from .schemas import (
    ExtractedLandmarkSequence,
    ProcessedSequenceIndexEntry,
    TemporalFrameRecord,
    VideoSequenceAnnotation,
)


def extract_sequence_from_video(
    annotation: VideoSequenceAnnotation,
    extractor: MediaPipeHolisticSession,
    target_fps: float | None = None,
    max_corrupted_ratio: float = 0.5,
) -> ExtractedLandmarkSequence:
    """
    Converts an annotated ISL video file into a temporal sequence of MediaPipe
    Holistic landmarks (pose, face, left_hand, right_hand) using the shared
    landmark_extractor pipeline. Handles corrupted frames safely without crashing.
    """
    video_file = Path(annotation.video_path)
    if not video_file.exists() or not video_file.is_file():
        raise FileNotFoundError(f"Video file not found: {annotation.video_path}")

    cap = cv2.VideoCapture(str(video_file))
    if not cap.isOpened():
        cap.release()
        raise ValueError(f"Unable to open video file (corrupted or unsupported): {annotation.video_path}")

    try:
        raw_fps = float(cap.get(cv2.CAP_PROP_FPS) or 0.0)
        fps = raw_fps if raw_fps > 0.0 else 25.0
        reported_total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)

        step = 1
        if target_fps is not None and target_fps > 0.0 and fps > target_fps:
            step = max(1, int(round(fps / target_fps)))

        frames: list[TemporalFrameRecord] = []
        timestamps_ms: list[int] = []
        frame_idx = 0
        attempted_reads = 0
        corrupted_frames = 0

        while True:
            ret, bgr_frame = cap.read()
            if not ret:
                # If container reported more frames than readable, count remainder as unreadable.
                if reported_total > 0 and frame_idx < reported_total and frame_idx == 0:
                    corrupted_frames += 1
                    attempted_reads += 1
                break

            attempted_reads += 1
            timestamp_ms = int(round((frame_idx / fps) * 1000.0))

            if annotation.start_ms is not None and timestamp_ms < annotation.start_ms:
                frame_idx += 1
                continue
            if annotation.end_ms is not None and timestamp_ms > annotation.end_ms:
                break

            if frame_idx % step != 0:
                frame_idx += 1
                continue

            if bgr_frame is None or bgr_frame.size == 0:
                corrupted_frames += 1
                frame_idx += 1
                continue

            try:
                payload, _diag, _w, _h, _ms = extractor.process_bgr_frame(bgr_frame)
            except Exception:
                corrupted_frames += 1
                frame_idx += 1
                continue

            any_detected = (
                payload.counts.pose > 0
                or payload.counts.face > 0
                or payload.counts.left_hand > 0
                or payload.counts.right_hand > 0
                or payload.counts.unknown_hands > 0
            )
            frames.append(
                TemporalFrameRecord(
                    frame_index=frame_idx,
                    timestamp_ms=timestamp_ms,
                    processing_status=(
                        "landmarks_detected"
                        if any_detected
                        else "no_landmarks_detected"
                    ),
                    landmarks=payload,
                )
            )
            timestamps_ms.append(timestamp_ms)
            frame_idx += 1
    finally:
        cap.release()

    if len(frames) == 0:
        raise ValueError(
            f"Video '{annotation.video_path}' yielded 0 valid frames "
            f"(corrupted={corrupted_frames})."
        )

    if attempted_reads > 0 and (corrupted_frames / attempted_reads) > max_corrupted_ratio:
        raise ValueError(
            f"Video '{annotation.video_path}' exceeded corrupted frame threshold "
            f"({corrupted_frames}/{attempted_reads})."
        )

    return ExtractedLandmarkSequence(
        sample_id=annotation.sample_id,
        dataset_name=annotation.dataset_name,
        signer_id=annotation.signer_id,
        label=annotation.label,
        gloss_tokens=annotation.gloss_tokens,
        clinical_domain=annotation.clinical_domain,
        fps=round(fps / step, 3),
        total_frames=frame_idx,
        valid_frames=len(frames),
        corrupted_frames=corrupted_frames,
        timestamps_ms=timestamps_ms,
        frames=frames,
    )


def preprocess_annotations(
    annotations: list[VideoSequenceAnnotation],
    output_dir: Path,
    extractor: MediaPipeHolisticSession | None = None,
    target_fps: float | None = None,
) -> list[ProcessedSequenceIndexEntry]:
    """
    Runs end-to-end preprocessing for a list of validated video annotations,
    saving normalized temporal tensors (.npz) and sequence_index.json locally.
    """
    seen_ids: set[str] = set()
    for item in annotations:
        if item.sample_id in seen_ids:
            raise ValueError(f"Duplicate sample_id detected: '{item.sample_id}'.")
        seen_ids.add(item.sample_id)

    output_dir.mkdir(parents=True, exist_ok=True)
    tensors_dir = output_dir / "tensors"
    tensors_dir.mkdir(parents=True, exist_ok=True)

    owns_extractor = extractor is None
    active_extractor = extractor if extractor is not None else MediaPipeHolisticSession()
    index_entries: list[ProcessedSequenceIndexEntry] = []

    try:
        for item in annotations:
            seq = extract_sequence_from_video(
                item, active_extractor, target_fps=target_fps
            )
            norm = normalize_landmark_sequence(seq)

            npz_file = tensors_dir / f"{item.sample_id}.npz"
            np.savez_compressed(
                npz_file,
                features=norm.features,
                anatomy_mask=norm.anatomy_mask,
                timestamps_ms=norm.timestamps_ms,
                reference_center=np.array(norm.reference_center, dtype=np.float32),
                reference_scale=np.array([norm.reference_scale], dtype=np.float32),
            )

            index_entries.append(
                ProcessedSequenceIndexEntry(
                    sample_id=seq.sample_id,
                    dataset_name=seq.dataset_name,
                    signer_id=seq.signer_id,
                    label=seq.label,
                    gloss_tokens=seq.gloss_tokens,
                    clinical_domain=seq.clinical_domain,
                    npz_path=str(npz_file),
                    sequence_length=int(norm.features.shape[0]),
                    feature_dim=TOTAL_FEATURE_DIM,
                    valid_frames=seq.valid_frames,
                    corrupted_frames=seq.corrupted_frames,
                )
            )
    finally:
        if owns_extractor:
            active_extractor.close()

    index_path = output_dir / "sequence_index.json"
    index_path.write_text(
        json.dumps([entry.model_dump() for entry in index_entries], indent=2),
        encoding="utf-8",
    )
    return index_entries
