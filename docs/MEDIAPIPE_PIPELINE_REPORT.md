# MED-04 MediaPipe Holistic Pipeline Report

**Audit Date**: 2026-12-18  
**Core Files**: `backend/app/landmark_extractor.py`, `backend/app/isl_adapter.py`, `src/hooks/useWebcam.ts`, `src/hooks/useLandmarkStream.ts`, `src/components/consultation/PatientIslComposer.tsx`

---

## 1. Keypoint Extraction Pipeline
- **Holistic Configuration**: `MediaPipeHolisticSession` runs with `static_image_mode=False`, `model_complexity=0`, `refine_face_landmarks=False`, `min_detection_confidence=0.35`, `min_tracking_confidence=0.35`, and smart `mp.solutions.hands` fallback when a wrist is visible in frame without Holistic hand attribution.
- **Landmark Serialization Contract**:
  - `pose`: `33` landmarks (includes `visibility` scores).
  - `face`: `468` landmarks (`visibility=None`).
  - `left_hand`: `21` landmarks (`visibility=None`).
  - `right_hand`: `21` landmarks (`visibility=None`).
- **94-Keypoint ISLiM Adapter (`backend/app/isl_adapter.py`)**:
  - Extracts `6` pose (`11, 12, 13, 14, 23, 24`), `21` left hand, `21` right hand, `20` lips (`FACE_LIPS`), `16` eyes (`FACE_EYES`), `10` eyebrows (`FACE_EYEBROWS`) = `94` keypoints × `(x, y, z, visibility)`.
  - Uses `_safe_float()` so `"visibility": None` cleanly preserves valid keypoints (`1.0` default visibility for detected face/hand points).
  - Performs up-to-5-frame linear temporal interpolation (`interpolate_keypoints`), independent XYZ min-max normalization, and uniform sampling/zero-padding to `(1, 4, 94, 128)`.

## 2. Asynchronous & Non-Blocking Separation From WebRTC
- Pre-Flight camera tab streams `MLF1` binary JPEG frames to `WS /ws/landmarks` using a bounded single-slot latest-frame queue (`LatestFrameSlot`), preventing stale queue growth on CPU.
- Live consultations run `PatientIslComposer.tsx` sampling offscreen `480x360` JPEG frames every `250 ms` over `WS /ws/isl/{consultation_id}`. MediaPipe runs inside a single-worker `ThreadPoolExecutor` (`isl-mp`) and ISLiM inference runs via `asyncio.to_thread` with `self._infer_lock`, keeping WebRTC `RTCPeerConnection` audio/video tracks completely independent.
