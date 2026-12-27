# MED-04 ISL Model Integration

## 1. Installed & Verified Pretrained Models

| Model | Location / Repo | Parameters | Input Format | Role | Status |
| --- | --- | --- | --- | --- | --- |
| **ISLiM (`epoch 103`)** | `C:/Users/HP/Downloads/ISLiM_full_posestitch_pre_processed.pt` (`899.97 MB`) | `74,976,697` | `(1, 4, 94, <=128)` Holistic keypoints (`6` pose + `21L` + `21R` + `20` lips + `16` eyes + `10` eyebrows) | Primary continuous ISL-to-text route (`islim`) | **Loaded & Verified** (`backend/app/isl_service.py`) |
| **iSign Pose-to-Text (`t5-small-motion`)** | `manavdhamecha77/iSign-t5-pose-to-text` (HF cache) | `60,792,064` | `(1, <=128, 600)` `33 pose + 21L + 21R` z-score + velocity `v[t]=x[t]-x[t-1]` | Complementary continuous route (`isign`) & `dual` comparison | **Downloaded & Verified** (`backend/app/isign_service.py`, `350.0 ms` CPU gen) |
| **Whisper Tiny** | `openai/whisper-tiny` (HF cache, MIT) | `37,760,640` | 16 kHz mono float32 WAV (auto-resampled via `scipy`) | Local offline doctor STT (`POST /api/speech/transcribe`) | **Downloaded & Verified** (`backend/app/services/local_speech.py`, `471.5 ms` CPU) |
| **RAG Embeddings & QA** | `all-MiniLM-L6-v2` + `roberta-base-squad2` | `22.7M` / `124.6M` | Text chunks | Grounded clinical FAQ assistant | **Loaded & Active** |

## 2. Live Consultation Integration
- **Patient -> Doctor (`WS /ws/isl/{consultation_id}?model_provider=islim|isign|dual`)**:
  - Runs asynchronously in a serialized CPU worker pool decoupled from WebRTC.
  - Emits unconfirmed drafts with gloss tokens, negation/severity/duration flags, and engine metadata.
  - Patient must review/confirm (`Confirm & Send to Doctor`) before clinical persistence.
- **Doctor -> Patient**:
  - Doctor sends typed text or voice transcript (`SpeechRecognition` or `POST /api/speech/transcribe` with `openai/whisper-tiny`).
  - Backend translates to patient's preferred language (`deep_translator`) and synthesizes audio (`edge-tts` / Web Speech fallback).
  - Reverse 3D sign avatar (`SignAvatarPanel.tsx`) honestly returns `supported: false` (`captions_and_audio`) when `backend/data/sign_assets/` contains no validated clinical motion assets (`INCLUDE` corpus is `45.5 GB`).
