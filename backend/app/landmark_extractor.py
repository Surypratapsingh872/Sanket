import base64
import binascii
import json
import math
import struct
import time
from typing import Any, Literal

import cv2
import numpy as np

from .config import settings
from .schemas import (
    ExtractionDiagnostics,
    HandDiagnostic,
    LandmarkCounts,
    LandmarkPayload,
    LandmarkPoint,
)

try:
    import mediapipe as mp
except Exception as import_exc:  # pragma: no cover - environment dependent
    mp = None
    _MEDIAPIPE_IMPORT_ERROR: str | None = str(import_exc)
else:
    _MEDIAPIPE_IMPORT_ERROR = None

LEFT_WRIST_POSE_INDEX = 15
RIGHT_WRIST_POSE_INDEX = 16
BINARY_FRAME_MAGIC = b"MLF1"
BINARY_HEADER_STRUCT = struct.Struct("<4sId")
JPEG_SOI_MAGIC = b"\xff\xd8"


def current_timestamp_ms() -> int:
    """Returns current UTC epoch time in milliseconds."""
    return int(time.time() * 1000)


def check_mediapipe_readiness() -> tuple[bool, str | None]:
    """Verifies whether MediaPipe Holistic is available for landmark extraction."""
    if mp is None:
        return False, f"MediaPipe import failed: {_MEDIAPIPE_IMPORT_ERROR}"

    solutions = getattr(mp, "solutions", None)
    holistic_mod = getattr(solutions, "holistic", None) if solutions else None
    if holistic_mod is None or not hasattr(holistic_mod, "Holistic"):
        return (
            False,
            "Installed mediapipe package does not expose mp.solutions.holistic. "
            "Install mediapipe==0.10.21 on Python 3.10-3.12.",
        )

    return True, None


def _serialize_landmarks_dicts(
    landmark_list: Any, include_visibility: bool = False
) -> list[dict[str, Any]]:
    """Fast hot-path serialization of MediaPipe landmarks into plain Python dicts."""
    if landmark_list is None:
        return []
    raw_landmarks = getattr(landmark_list, "landmark", None)
    if not raw_landmarks:
        return []

    points: list[dict[str, Any]] = []
    isfinite = math.isfinite
    for lm in raw_landmarks:
        x = float(lm.x)
        y = float(lm.y)
        z = float(lm.z)
        if not (isfinite(x) and isfinite(y) and isfinite(z)):
            continue

        visibility: float | None = None
        if include_visibility:
            vis_raw = getattr(lm, "visibility", None)
            if vis_raw is not None:
                vis_val = float(vis_raw)
                if isfinite(vis_val):
                    visibility = round(vis_val, 4)

        points.append(
            {
                "x": round(x, 5),
                "y": round(y, 5),
                "z": round(z, 5),
                "visibility": visibility,
            }
        )
    return points


def _serialize_landmarks(
    landmark_list: Any, include_visibility: bool = False
) -> list[LandmarkPoint]:
    return [
        LandmarkPoint(**pt)
        for pt in _serialize_landmarks_dicts(
            landmark_list, include_visibility=include_visibility
        )
    ]


def _pt_xy(pt: LandmarkPoint | dict[str, Any]) -> tuple[float, float]:
    if isinstance(pt, dict):
        return pt["x"], pt["y"]
    return pt.x, pt.y


def _pt_vis(pt: LandmarkPoint | dict[str, Any]) -> float | None:
    if isinstance(pt, dict):
        return pt.get("visibility")
    return pt.visibility


def _evaluate_wrist_state(
    pose_points: list[Any], wrist_index: int
) -> tuple[float | None, bool | None]:
    if len(pose_points) <= wrist_index:
        return None, None
    wrist = pose_points[wrist_index]
    wx, wy = _pt_xy(wrist)
    in_frame = 0.02 <= wx <= 0.98 and 0.02 <= wy <= 0.98
    return _pt_vis(wrist), in_frame


def _hands_overlap(
    hand_a: list[Any],
    hand_b: list[Any],
    wrist_threshold: float = 0.07,
    mean_threshold: float = 0.06,
) -> bool:
    """
    Returns True if two 21-point hand landmark sets represent the same physical hand,
    preventing a single hand from being duplicated into both left_hand and right_hand.
    """
    if not hand_a or not hand_b:
        return False

    ax0, ay0 = _pt_xy(hand_a[0])
    bx0, by0 = _pt_xy(hand_b[0])
    wrist_dist = math.hypot(ax0 - bx0, ay0 - by0)
    if wrist_dist > wrist_threshold * 1.5:
        return False

    pair_count = min(len(hand_a), len(hand_b))
    total_dist = 0.0
    for i in range(pair_count):
        axi, ayi = _pt_xy(hand_a[i])
        bxi, byi = _pt_xy(hand_b[i])
        total_dist += math.hypot(axi - bxi, ayi - byi)
    mean_dist = total_dist / pair_count
    return wrist_dist <= wrist_threshold and mean_dist <= mean_threshold


def _build_hand_diagnostic_dict(
    handedness: Literal["left", "right"],
    hand_points: list[Any],
    source: Literal["holistic", "hands_fallback", "none"],
    handedness_confidence: float | None,
    pose_points: list[Any],
    wrist_index: int,
) -> dict[str, Any]:
    wrist_vis, wrist_in_frame = _evaluate_wrist_state(pose_points, wrist_index)
    detected = len(hand_points) > 0

    if detected:
        reason: Literal[
            "detected",
            "uncertain_handedness",
            "no_person_detected",
            "wrist_out_of_frame",
            "low_wrist_visibility",
            "not_detected_in_roi",
        ] = "detected"
    elif len(pose_points) == 0:
        reason = "no_person_detected"
    elif wrist_in_frame is False:
        reason = "wrist_out_of_frame"
    elif wrist_vis is not None and wrist_vis < 0.5:
        reason = "low_wrist_visibility"
    else:
        reason = "not_detected_in_roi"

    return {
        "detected": detected,
        "handedness": handedness,
        "source": source if detected else "none",
        "detection_confidence": handedness_confidence,
        "handedness_confidence": handedness_confidence,
        "pose_wrist_visibility": wrist_vis,
        "wrist_in_frame": wrist_in_frame,
        "reason": reason,
    }


def _build_hand_diagnostic(
    handedness: Literal["left", "right"],
    hand_points: list[LandmarkPoint],
    source: Literal["holistic", "hands_fallback", "none"],
    handedness_confidence: float | None,
    pose_points: list[LandmarkPoint],
    wrist_index: int,
) -> HandDiagnostic:
    return HandDiagnostic(
        **_build_hand_diagnostic_dict(
            handedness=handedness,
            hand_points=hand_points,
            source=source,
            handedness_confidence=handedness_confidence,
            pose_points=pose_points,
            wrist_index=wrist_index,
        )
    )


def _extract_handedness_entry(handedness_item: Any) -> tuple[str | None, float | None]:
    classifications = getattr(handedness_item, "classification", None)
    if not classifications:
        return None, None
    top = classifications[0]
    label = getattr(top, "label", None)
    score_raw = getattr(top, "score", None)
    score = (
        round(float(score_raw), 4)
        if isinstance(score_raw, (int, float)) and math.isfinite(float(score_raw))
        else None
    )
    return (str(label) if label is not None else None), score


def _classify_handedness_side(
    mp_label: str | None,
    handedness_score: float | None,
    min_handedness_confidence: float,
    assume_unmirrored_input: bool,
) -> Literal["left", "right", "unknown"]:
    """
    Determines anatomical handedness strictly from MediaPipe handedness label and
    confidence score. Returns 'unknown' when handedness is missing or uncertain.
    """
    if (
        mp_label not in ("Left", "Right")
        or handedness_score is None
        or handedness_score < min_handedness_confidence
    ):
        return "unknown"

    if assume_unmirrored_input:
        # MediaPipe Hands assumes mirrored selfie frames; raw browser video frames
        # present anatomical left as 'Right' and anatomical right as 'Left'.
        return "left" if mp_label == "Right" else "right"

    return "left" if mp_label == "Left" else "right"


def decode_jpeg_bytes(raw_bytes: bytes | bytearray | memoryview) -> np.ndarray:
    """Decodes raw JPEG/image bytes into a BGR OpenCV ndarray without Base64 overhead."""
    byte_len = len(raw_bytes)
    if byte_len == 0:
        raise ValueError("Decoded image payload is empty.")

    if byte_len > settings.max_frame_bytes:
        raise ValueError(
            f"Frame exceeds maximum allowed size ({settings.max_frame_bytes} bytes)."
        )

    np_buffer = np.frombuffer(raw_bytes, dtype=np.uint8)
    bgr_frame = cv2.imdecode(np_buffer, cv2.IMREAD_COLOR)
    if bgr_frame is None or bgr_frame.size == 0:
        raise ValueError("Unable to decode image bytes into a valid video frame.")

    return bgr_frame


def decode_base64_image(image_payload: str) -> np.ndarray:
    """Decodes a base64 or data-URL encoded image into a BGR OpenCV ndarray."""
    if not image_payload or not isinstance(image_payload, str):
        raise ValueError("Empty image payload.")

    encoded = image_payload.strip()
    if "," in encoded and encoded.startswith("data:"):
        _, encoded = encoded.split(",", 1)
        encoded = encoded.strip()

    try:
        raw_bytes = base64.b64decode(encoded, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise ValueError("Invalid base64 image encoding.") from exc

    return decode_jpeg_bytes(raw_bytes)


def parse_binary_frame_packet(
    payload: bytes,
) -> tuple[int | None, str | None, int | None, memoryview | bytes]:
    """
    Parses a binary WebSocket frame carrying either:
      1. Framed binary packet: 'MLF1' (4B) + frame_seq (uint32 LE) + client_timestamp_ms (float64 LE) + JPEG bytes.
      2. Raw JPEG bytes starting with SOI marker (0xFF 0xD8).
    """
    if not isinstance(payload, (bytes, bytearray)) or len(payload) < 2:
        raise ValueError("Empty or invalid binary frame payload.")

    if payload[:4] == BINARY_FRAME_MAGIC:
        if len(payload) <= BINARY_HEADER_STRUCT.size:
            raise ValueError("Truncated MLF1 binary frame header or missing JPEG bytes.")
        _magic, frame_seq, raw_client_ts = BINARY_HEADER_STRUCT.unpack_from(payload, 0)
        client_ts = (
            int(raw_client_ts)
            if math.isfinite(raw_client_ts) and raw_client_ts > 0
            else None
        )
        return int(frame_seq), f"f-{frame_seq}", client_ts, memoryview(payload)[BINARY_HEADER_STRUCT.size :]

    if payload[:2] == JPEG_SOI_MAGIC:
        return None, None, None, payload

    raise ValueError("Unsupported binary frame format; expected MLF1 packet or JPEG bytes.")


class MediaPipeHolisticSession:
    """
    Per-connection MediaPipe Holistic extractor for pose, face, and hands, with
    smart wrist-gated MediaPipe Hands fallback using handedness confidence and spatial
    deduplication so a single physical hand is never duplicated into both sides.
    """

    def __init__(
        self,
        min_detection_confidence: float = settings.min_detection_confidence,
        min_tracking_confidence: float = settings.min_tracking_confidence,
        min_handedness_confidence: float = settings.min_handedness_confidence,
        assume_unmirrored_input: bool = settings.assume_unmirrored_input,
        enable_hands_fallback: bool = settings.enable_hands_fallback,
        model_complexity: int = settings.model_complexity,
        refine_face_landmarks: bool = settings.refine_face_landmarks,
        hands_fallback_model_complexity: int = settings.hands_fallback_model_complexity,
        smart_hands_fallback: bool = settings.smart_hands_fallback,
        hands_fallback_no_pose_interval: int = settings.hands_fallback_no_pose_interval,
    ) -> None:
        ready, err = check_mediapipe_readiness()
        if not ready:
            raise RuntimeError(err or "MediaPipe Holistic is unavailable.")

        self._min_detection_confidence = min_detection_confidence
        self._min_tracking_confidence = min_tracking_confidence
        self._min_handedness_confidence = min_handedness_confidence
        self._assume_unmirrored_input = assume_unmirrored_input
        self._enable_hands_fallback = enable_hands_fallback
        self._model_complexity = model_complexity
        self._refine_face_landmarks = refine_face_landmarks
        self._hands_fallback_model_complexity = hands_fallback_model_complexity
        self._smart_hands_fallback = smart_hands_fallback
        self._hands_fallback_no_pose_interval = max(1, hands_fallback_no_pose_interval)
        self._frame_counter = 0

        self._holistic = mp.solutions.holistic.Holistic(
            static_image_mode=False,
            model_complexity=model_complexity,
            smooth_landmarks=True,
            enable_segmentation=False,
            refine_face_landmarks=refine_face_landmarks,
            min_detection_confidence=min_detection_confidence,
            min_tracking_confidence=min_tracking_confidence,
        )

        hands_mod = getattr(mp.solutions, "hands", None)
        if enable_hands_fallback and hands_mod is not None and hasattr(hands_mod, "Hands"):
            self._hands = hands_mod.Hands(
                static_image_mode=False,
                max_num_hands=2,
                model_complexity=hands_fallback_model_complexity,
                min_detection_confidence=min_detection_confidence,
                min_tracking_confidence=min_tracking_confidence,
            )
        else:
            self._hands = None

    def warmup(self, width: int = 480, height: int = 360) -> None:
        """Runs a single blank frame so TFLite XNNPACK delegates are initialized upfront."""
        if self._holistic is None:
            return
        blank = np.zeros((height, width, 3), dtype=np.uint8)
        blank.flags.writeable = False
        self._holistic.process(blank)
        if self._hands is not None:
            self._hands.process(blank)

    def _should_run_hands_fallback(
        self,
        pose_points: list[dict[str, Any]],
        left_hand_points: list[dict[str, Any]],
        right_hand_points: list[dict[str, Any]],
    ) -> bool:
        if self._hands is None:
            return False
        if left_hand_points and right_hand_points:
            return False
        if not self._smart_hands_fallback:
            return True

        # If pose is detected, only trigger full-frame Hands when a missing hand's
        # wrist is actually inside the frame (prevents wasted ~30-60ms inference
        # when the other arm is resting below the frame during one-handed signing).
        if len(pose_points) > RIGHT_WRIST_POSE_INDEX:
            if not left_hand_points:
                lw_vis, lw_in_frame = _evaluate_wrist_state(pose_points, LEFT_WRIST_POSE_INDEX)
                if lw_in_frame is True and (lw_vis is None or lw_vis >= 0.25):
                    return True
            if not right_hand_points:
                rw_vis, rw_in_frame = _evaluate_wrist_state(pose_points, RIGHT_WRIST_POSE_INDEX)
                if rw_in_frame is True and (rw_vis is None or rw_vis >= 0.25):
                    return True
            return False

        # When no pose is detected (empty scene or close-up hand-only frame),
        # check on frame 1 and periodically thereafter so blank frames stay fast.
        return (
            self._frame_counter == 1
            or (self._frame_counter % self._hands_fallback_no_pose_interval) == 0
        )

    def _process_bgr_core(
        self,
        bgr_frame: np.ndarray,
        started: float | None = None,
        decode_ms: float | None = None,
    ) -> tuple[dict[str, Any], dict[str, Any], int, int, float, dict[str, float]]:
        if bgr_frame is None or not isinstance(bgr_frame, np.ndarray) or bgr_frame.size == 0:
            raise ValueError("Invalid or empty BGR video frame.")
        if started is None:
            started = time.perf_counter()

        self._frame_counter += 1
        height, width = bgr_frame.shape[:2]

        t_cvt0 = time.perf_counter()
        rgb_frame = cv2.cvtColor(bgr_frame, cv2.COLOR_BGR2RGB)
        rgb_frame.flags.writeable = False
        t_inf0 = time.perf_counter()
        cvt_ms = round((t_inf0 - t_cvt0) * 1000.0, 2)

        results = self._holistic.process(rgb_frame)

        pose_points = _serialize_landmarks_dicts(
            getattr(results, "pose_landmarks", None), include_visibility=True
        )
        face_points = _serialize_landmarks_dicts(getattr(results, "face_landmarks", None))
        left_hand_points = _serialize_landmarks_dicts(
            getattr(results, "left_hand_landmarks", None)
        )
        right_hand_points = _serialize_landmarks_dicts(
            getattr(results, "right_hand_landmarks", None)
        )
        unknown_hands: list[list[dict[str, Any]]] = []
        unknown_hand_diagnostics: list[dict[str, Any]] = []

        # Guard against Holistic overlapping left/right ROIs onto the same physical hand.
        if (
            left_hand_points
            and right_hand_points
            and _hands_overlap(left_hand_points, right_hand_points)
        ):
            left_vis, _ = _evaluate_wrist_state(pose_points, LEFT_WRIST_POSE_INDEX)
            right_vis, _ = _evaluate_wrist_state(pose_points, RIGHT_WRIST_POSE_INDEX)
            lv = left_vis if left_vis is not None else 0.0
            rv = right_vis if right_vis is not None else 0.0
            if lv - rv >= 0.1:
                right_hand_points = []
            elif rv - lv >= 0.1:
                left_hand_points = []
            else:
                left_hand_points = []
                right_hand_points = []

        left_source: Literal["holistic", "hands_fallback", "none"] = (
            "holistic" if left_hand_points else "none"
        )
        right_source: Literal["holistic", "hands_fallback", "none"] = (
            "holistic" if right_hand_points else "none"
        )
        left_conf: float | None = None
        right_conf: float | None = None
        hands_fallback_used = False

        # Run full-frame MediaPipe Hands fallback only when Holistic missed a likely visible hand.
        if self._should_run_hands_fallback(
            pose_points, left_hand_points, right_hand_points
        ):
            hands_fallback_used = True
            hands_results = self._hands.process(rgb_frame)
            multi_landmarks = getattr(hands_results, "multi_hand_landmarks", None) or []
            multi_handedness = getattr(hands_results, "multi_handedness", None) or []

            for idx, raw_hand in enumerate(multi_landmarks):
                pts = _serialize_landmarks_dicts(raw_hand)
                if not pts:
                    continue

                if (
                    _hands_overlap(pts, left_hand_points)
                    or _hands_overlap(pts, right_hand_points)
                    or any(_hands_overlap(pts, u) for u in unknown_hands)
                ):
                    continue

                label, score = (
                    _extract_handedness_entry(multi_handedness[idx])
                    if idx < len(multi_handedness)
                    else (None, None)
                )
                side = _classify_handedness_side(
                    label,
                    score,
                    self._min_handedness_confidence,
                    self._assume_unmirrored_input,
                )

                if side == "left" and not left_hand_points:
                    left_hand_points = pts
                    left_source = "hands_fallback"
                    left_conf = score
                elif side == "right" and not right_hand_points:
                    right_hand_points = pts
                    right_source = "hands_fallback"
                    right_conf = score
                else:
                    unknown_hands.append(pts)
                    unknown_hand_diagnostics.append(
                        {
                            "detected": True,
                            "handedness": "unknown",
                            "source": "hands_fallback",
                            "detection_confidence": score,
                            "handedness_confidence": score,
                            "pose_wrist_visibility": None,
                            "wrist_in_frame": None,
                            "reason": "uncertain_handedness",
                        }
                    )

        t_inf1 = time.perf_counter()
        inference_ms = round((t_inf1 - t_inf0) * 1000.0, 2)

        payload_dict = {
            "pose": pose_points,
            "face": face_points,
            "left_hand": left_hand_points,
            "right_hand": right_hand_points,
            "unknown_hands": unknown_hands,
            "counts": {
                "pose": len(pose_points),
                "face": len(face_points),
                "left_hand": len(left_hand_points),
                "right_hand": len(right_hand_points),
                "unknown_hands": len(unknown_hands),
            },
        }

        diagnostics_dict = {
            "color_space": "RGB",
            "hands_fallback_used": hands_fallback_used,
            "min_detection_confidence": self._min_detection_confidence,
            "min_tracking_confidence": self._min_tracking_confidence,
            "min_handedness_confidence": self._min_handedness_confidence,
            "left_hand": _build_hand_diagnostic_dict(
                "left",
                left_hand_points,
                left_source,
                left_conf,
                pose_points,
                LEFT_WRIST_POSE_INDEX,
            ),
            "right_hand": _build_hand_diagnostic_dict(
                "right",
                right_hand_points,
                right_source,
                right_conf,
                pose_points,
                RIGHT_WRIST_POSE_INDEX,
            ),
            "unknown_hands": unknown_hand_diagnostics,
        }

        processing_ms = round((time.perf_counter() - started) * 1000.0, 2)
        timings: dict[str, float] = {
            "cvt_ms": cvt_ms,
            "inference_ms": inference_ms,
        }
        if decode_ms is not None:
            timings["decode_ms"] = decode_ms

        return payload_dict, diagnostics_dict, width, height, processing_ms, timings

    def process_frame(
        self, image_payload: str
    ) -> tuple[LandmarkPayload, ExtractionDiagnostics, int, int, float]:
        """Extracts pose, face, and hand landmarks from a single base64 encoded frame."""
        started = time.perf_counter()
        bgr_frame = decode_base64_image(image_payload)
        return self.process_bgr_frame(bgr_frame, started=started)

    def process_bgr_frame(
        self,
        bgr_frame: np.ndarray,
        started: float | None = None,
    ) -> tuple[LandmarkPayload, ExtractionDiagnostics, int, int, float]:
        """Extracts pose, face, and hand landmarks from an OpenCV BGR ndarray."""
        payload_dict, diagnostics_dict, width, height, processing_ms, _timings = (
            self._process_bgr_core(bgr_frame, started=started)
        )
        return (
            LandmarkPayload.model_validate(payload_dict),
            ExtractionDiagnostics.model_validate(diagnostics_dict),
            width,
            height,
            processing_ms,
        )

    def process_encoded_frame_json(
        self,
        raw_payload: bytes | bytearray | memoryview | str,
        *,
        is_binary: bool,
        frame_id: str | None = None,
        frame_seq: int | None = None,
        client_timestamp_ms: int | None = None,
        queue_wait_ms: float | None = None,
        dropped_frames: int = 0,
    ) -> str:
        """
        Decodes binary JPEG or base64 image, runs MediaPipe inference, and serializes
        the compact JSON response directly inside the worker thread to keep the
        FastAPI event loop free of decoding, inference, and JSON serialization.
        """
        started = time.perf_counter()
        if is_binary:
            bgr_frame = decode_jpeg_bytes(raw_payload)  # type: ignore[arg-type]
        else:
            bgr_frame = decode_base64_image(raw_payload)  # type: ignore[arg-type]
        decode_ms = round((time.perf_counter() - started) * 1000.0, 2)

        payload_dict, diagnostics_dict, width, height, _proc_ms, timings = (
            self._process_bgr_core(bgr_frame, started=started, decode_ms=decode_ms)
        )

        counts = payload_dict["counts"]
        any_detected = (
            counts["pose"] > 0
            or counts["face"] > 0
            or counts["left_hand"] > 0
            or counts["right_hand"] > 0
            or counts["unknown_hands"] > 0
        )

        total_processing_ms = round((time.perf_counter() - started) * 1000.0, 2)
        response_dict = {
            "type": "landmarks",
            "processing_status": (
                "landmarks_detected" if any_detected else "no_landmarks_detected"
            ),
            "frame_id": frame_id,
            "frame_seq": frame_seq,
            "client_timestamp_ms": client_timestamp_ms,
            "server_timestamp_ms": current_timestamp_ms(),
            "processing_ms": total_processing_ms,
            "decode_ms": timings.get("decode_ms"),
            "inference_ms": timings.get("inference_ms"),
            "queue_wait_ms": queue_wait_ms,
            "dropped_frames": dropped_frames,
            "image_width": width,
            "image_height": height,
            "landmarks": payload_dict,
            "diagnostics": diagnostics_dict,
            "error": None,
        }
        return json.dumps(response_dict, separators=(",", ":"))

    def close(self) -> None:
        """Releases underlying MediaPipe graph resources."""
        if hasattr(self, "_holistic") and self._holistic is not None:
            self._holistic.close()
            self._holistic = None
        if hasattr(self, "_hands") and self._hands is not None:
            self._hands.close()
            self._hands = None
