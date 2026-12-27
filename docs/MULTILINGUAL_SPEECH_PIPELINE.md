# MED-04 Multilingual Speech (STT, Translation, TTS) Pipeline Report

**Audit Date**: 2026-12-18  
**Core Files**: `backend/app/services/speech_translation.py`, `backend/app/routers/speech.py`, `src/components/consultation/DoctorSpeechPanel.tsx`, `src/components/consultation/SignAvatarPanel.tsx`

---

## 1. Configured Supported Languages
- `en` (English), `hi` (Hindi), `mr` (Marathi), `ta` (Tamil), `te` (Telugu), `bn` (Bengali), `gu` (Gujarati), `kn` (Kannada), `ml` (Malayalam), `pa` (Punjabi), `ur` (Urdu).

## 2. Speech-to-Text (Doctor Input)
- **Live Browser Mode**: `DoctorSpeechPanel.tsx` invokes browser `SpeechRecognition` / `webkitSpeechRecognition` (`continuous=true`, `interimResults=true`). Needs selectable Doctor spoken locale (`en-IN`, `hi-IN`, `mr-IN`, `ta-IN`, `te-IN`, `bn-IN`, `gu-IN`) rather than hardcoded `en-IN`, plus clear empty/error messaging when unavailable (e.g., headless Chrome or offline browser).
- **Server Audio Upload (`/api/speech/transcribe`)**: Supports `STT_PROVIDER=openai_whisper` when `OPENAI_API_KEY` is configured; otherwise honestly returns `status: "unavailable"` without fabricated transcripts.

## 3. Multilingual Clinical Translation
- **Backend (`/api/speech/translate` & `/api/consultations/{id}/messages`)**: Supports `deep_translator` (GoogleTranslator + MyMemory fallback), `libretranslate`, `openai`, or explicit `none`. Preserves doctor's original authoritative text (`original_text`) alongside per-language child rows (`message_translations`).

## 4. Text-to-Speech (Patient Output)
- **Backend (`POST /api/speech/tts`)**: Non-blocking async MP3 synthesis using `edge_tts` across Indian neural voices (`EDGE_TTS_VOICES`).
- **Frontend (`SignAvatarPanel.tsx`)**: Play, Pause, Stop/Replay controls with Blob URL lifecycle cleanup; upgrading to expose selectable speech playback rate (`0.85x`, `1.0x`, `1.15x`) cleanly.
