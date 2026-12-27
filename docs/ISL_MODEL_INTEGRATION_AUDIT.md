# MED-04 ISL Model & MediaPipe Integration Audit

**Audit Date**: 2026-12-18  
**Inspected Modules**: `backend/app/isl_adapter.py`, `backend/app/isl_service.py`, `backend/app/landmark_extractor.py`, `backend/app/routers/isl.py`, `backend/app/services/avatar_service.py`, `src/components/consultation/PatientIslComposer.tsx`, `src/components/consultation/DoctorSpeechPanel.tsx`, `src/components/consultation/SignAvatarPanel.tsx`, `src/hooks/useIslRecognition.ts`

---

## 1. Pretrained ISLiM Checkpoint & Architecture Verification

| Asset / Component | Verified Path & Configuration | Inspected Properties |
| :--- | :--- | :--- |
| **Checkpoint** | `C:\Users\HP\Downloads\ISLiM_full_posestitch_pre_processed.pt` (`settings.resolve_islim_checkpoint()`) | Loaded with `torch.load(..., weights_only=False)` and strict `load_state_dict(state_dict, strict=True)`. Metadata reports `epoch: 103`, CPU inference (`torch.device("cpu")`). |
| **T5 Config & Tokenizer** | `C:\Users\HP\Downloads\t5_config.json` + HuggingFace `T5TokenizerFast.from_pretrained("t5-small")` (`t5-small` `vocab_size: 32128`, `d_model: 512`, `6` encoder/decoder layers, `8` heads) | Instantiates `LoadedISLiM`: `FullFrameVisualEncoder` (`keypoint_proj(376->376)` -> `TemporalConv1D(376->256->256)` -> `TransformerEncoder(4 layers, 8 heads, d=512, GELU, norm_first=True)` -> `output_proj(512)`) feeding `enc_out` as `inputs_embeds` into `T5ForConditionalGeneration.generate(...)`. |
| **Input Representation (94x4)** | `backend/app/isl_adapter.py` | Strictly enforces `94` keypoints × `(x, y, z, visibility)`: `6` pose (`11,12,13,14,23,24`), `21` left hand, `21` right hand, `20` lip, `16` eye, `10` eyebrow landmarks -> linear gap interpolation (`max_gap=5`) -> global XYZ min-max normalization -> uniform sample/pad to `max_frames=128` -> tensor shape `(1, 4, 94, 128)`. |
| **Live MediaPipe Holistic Pipeline** | `backend/app/landmark_extractor.py` (`MediaPipeHolisticSession`) | Runs CPU `model_complexity=0`, `static_image_mode=False`, `refine_face_landmarks=False`, smart hands fallback. Emits `33` pose + `468` face + `21` L hand + `21` R hand keypoints with `"visibility": None` on face/hands (`_safe_float` handles `None` safely after fix). |

---

## 2. Non-Blocking Separation From WebRTC Media

- **WebRTC Media**: Runs peer-to-peer between browsers (`audio` + `video` tracks in `RTCPeerConnection`) with zero backend media proxying.
- **Consultation ISL AI Channel**: `PatientIslComposer.tsx` samples frames from the existing `localStream` onto an offscreen `480x360` canvas at `250 ms` (`4 FPS`, JPEG quality `0.7`) over authenticated `WS /ws/isl/{consultation_id}`. Backend executes MediaPipe in a single-worker `ThreadPoolExecutor` (`isl-mp`) and PyTorch inference via `asyncio.to_thread` guarded by `self._infer_lock`.
- **Failure Isolation**: If `WS /ws/isl/{consultation_id}` disconnects, throws a per-frame error, or `islim_service` reports `model_not_loaded` / `inference_failed`, only `PatientIslComposer` state updates — `useWebRTC` peer media continues unaffected.
- **Clinical Confirmation Rule**: Unconfirmed model predictions show `uncertainty_note`, `confidence_score` (derived strictly from `gen_out.sequences_scores` when beam scoring returns finite scores; otherwise `null`), and require explicit patient review + `"Confirm & Send to Doctor"` (`POST /api/consultations/{id}/messages` with `is_confirmed=true`) preserving negations, symptoms, and duration verbatim.

---

## 3. Doctor-to-Patient Communication Capability Audit

- `backend/app/services/avatar_service.py` checks `backend/data/sign_assets/manifest.json`. Currently **no `sign_assets` directory or generative text-to-sign checkpoint exists** (`continuous_generation_available: False`, `validated_sign_count: 0`).
- Therefore, the ISLiM model **does NOT generate doctor-to-patient sign animations**. `SignAvatarPanel.tsx` and `/api/avatar/lookup` honestly fall back to `fallback_mode="captions_and_audio"` (displaying translated text captions + real Edge/gTTS audio playback via `/api/speech/tts`) without fabricating random avatar gestures.
