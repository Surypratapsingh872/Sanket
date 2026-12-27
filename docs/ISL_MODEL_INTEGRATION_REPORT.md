# MED-04 ISL Model Integration Report

**Date**: 2026-12-18

---

## 1. Model & Checkpoint Status
- **Verified Model Files**:
  - Checkpoint: `C:\Users\HP\Downloads\ISLiM_full_posestitch_pre_processed.pt` (`epoch: 103`, `load_state_dict(..., strict=True)`).
  - T5 Config: `C:\Users\HP\Downloads\t5_config.json` + HuggingFace `T5TokenizerFast` (`t5-small`).
- **Model Architecture**: `LoadedISLiM` (`FullFrameVisualEncoder` `[376->256->256 TemporalConv1D -> 4-layer 8-head d=512 TransformerEncoder -> 512 proj]` + `T5ForConditionalGeneration`).
- **Preprocessing Contract (`backend/app/isl_adapter.py`)**:
  - Extracts `94` MediaPipe Holistic landmarks × `4` channels `(x, y, z, visibility)`: `6` pose + `21` left hand + `21` right hand + `20` lips + `16` eyes + `10` eyebrows.
  - Handles `"visibility": None` (as emitted by MediaPipe Face/Hands JSON serialization) safely via `_safe_float`.
  - Applies linear gap interpolation (`max_gap=5`), global XYZ min-max normalization, and uniform resampling/zero-padding to `(1, 4, 94, 128)`.

## 2. Non-Blocking Consultation Runtime Separation
- `useWebRTC` transmits peer camera audio/video strictly peer-to-peer (`RTCPeerConnection`), independent of AI inference.
- `PatientIslComposer.tsx` streams offscreen `480x360` JPEG frames (`250ms` interval) over isolated `WS /ws/isl/{consultation_id}`.
- MediaPipe Holistic executes on a single-worker threadpool (`isl-mp`) and PyTorch Transformer+T5 runs via `asyncio.to_thread` protected by `self._infer_lock`.
- WebSocket disconnects, per-frame errors (`inference_failed`), or unready checkpoints (`model_not_loaded`) update only the ISL translation card without dropping WebRTC video or audio.
- Decoded strings remain editable drafts requiring explicit patient confirmation (`POST /api/consultations/{id}/messages`, `is_confirmed=true`) before clinical persistence.

## 3. Verification Boundaries & Honest Limitations
- **Model Load & Execution**: **Verified** (`test_ai_islim_and_rag.py` and live `/health/ready`: `loaded: true`, `epoch: 103`, CPU inference).
- **Medical Translation Accuracy (BLEU/WER)**: **NOT EVALUATED** on labeled clinical ISL corpora; pretrained outputs must always be reviewed and confirmed by the patient before saving to clinical history.
- **Doctor-to-Patient Text-to-Sign Avatar**: **UNSUPPORTED by ISLiM**; `avatar_service.py` checks `backend/data/sign_assets/manifest.json` (`validated_sign_count: 0`) and honestly defaults to `captions_and_audio` fallback (`SignAvatarPanel.tsx`) rather than generating synthetic gestures.
