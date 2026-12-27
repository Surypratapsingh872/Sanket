# MED-04 Communication Pipeline Gap Analysis

## 1. Pipeline A (Patient -> Doctor: Continuous ISL Recognition to Clinical Captions)

| Capability | Existing State | Identified Gap | Implemented Resolution |
| --- | --- | --- | --- |
| Live webcam + MediaPipe extraction | Operational on CPU (`640x480` / `480x360`, binary JPEG WebSocket framing) | None (preserve latency optimizations) | Keep binary JPEG + `_LatestFrameSlot` unchanged. |
| Continuous sequence model routing | Only `ISLiM` epoch 103 (`94x4` keypoints) loaded | `manavdhamecha77/iSign-t5-pose-to-text` (`18,867` continuous iSign sentences) was researched but not downloaded/integrated for comparison/routing | Integrate verified `iSignPoseService` (`t5-small-motion`, `75x4 + motion`) with `ISL_MODEL_PROVIDER` (`islim` \| `isign` \| `dual`) and report active engine on `isl.ready` & `/health/ready`. |
| Landmark adapter compatibility | Supports `94x4` (`ISLiM`) only | `iSign` requires `33 pose + 21 left + 21 right` (`75x4` -> `300`), z-score normalization, and frame-wise motion `v[t]=x[t]-x[t-1]` -> `600` features | Build dedicated `frames_to_isign_600()` adapter consuming existing MediaPipe Holistic dicts cleanly without `pose-format` binary files. |
| Unconfirmed vs confirmed safety | `PatientIslComposer` separates draft/confirm and preserves negations | Needs transparent display of which pretrained engine produced a draft & optional alternate prediction in `dual` mode | Surface `model_provider` + `alternate_predictions` safely without inflating confidence scores. |

## 2. Pipeline B (Doctor -> Patient: Speech/Text -> Multilingual Translation -> Speech + Validated ISL Avatar)

| Capability | Existing State | Identified Gap | Implemented Resolution |
| --- | --- | --- | --- |
| Doctor voice capture & STT | Browser `SpeechRecognition` works on Chrome online; server `/api/speech/transcribe` returned `provider_unconfigured` if `OPENAI_API_KEY` unset | No local offline neural ASR model when Chrome Web Speech fails or API key is absent | Integrate **`openai/whisper-tiny`** (`37.76M` params via HF `transformers`) + pure TypeScript WebAudio 16kHz PCM `.wav` Mic Recorder fallback directly inside `DoctorSpeechPanel.tsx`. |
| Clinical text normalization & translation | `deep_translator` (`MyMemoryTranslator`) works online for all 11 supported Indian languages | Document optional offline neural translation (`facebook/nllb-200-distilled-600M` / gated `indictrans2`) | Add optional `TRANSLATION_PROVIDER=nllb` lazy loader alongside default `deep_translator` + `libretranslate`. |
| Doctor-to-patient TTS | `edge-tts` server synthesis + browser `speechSynthesis` fallback | None (ensure clean test verification) | Verify WAV/MP3 endpoint cleanly in automated tests. |
| Validated ISL 3D Avatar | `SignAvatarPanel` + Three.js `Isl3DAvatarCanvas` + honest `supported=false` fallback | No locally curated clinical human motion assets in `backend/data/sign_assets/` (INCLUDE Zenodo archives are `45.5 GB`) | Preserve honest `supported=false` clinical clause segmentation and explicitly test & document external INCLUDE fetch prerequisite rather than fabricating motions. |
