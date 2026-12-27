# MED-04 Selected Multi-Model Telehealth Architecture

## 1. End-to-End Routing Overview (No Redundant Sequential Bottlenecks)
The platform separates transport, visual/pose extraction, sequence translation, speech processing, and clinical confirmation into non-blocking, selectively routed stages:

```
=======================================================================
PIPELINE A: PATIENT -> DOCTOR (Continuous ISL -> Clinical Drafts)
=======================================================================
Patient Webcam (MediaPipe Capture Canvas + WebRTC Local Track)
  ├──► WebRTC P2P Video/Audio Track ───────────────────────► Doctor Remote Video
  └──► Binary JPEG Stream (WS /ws/isl/{id}, LatestFrameSlot=1)
         │
         ▼ [CPU Executor, model_complexity=0]
       MediaPipe Holistic (33 pose + 21L + 21R + 468 face)
         │
         ├──► Route 1 [default: islim] isl_adapter -> (1,4,94,<=128)
         │      └─► ISLiM FullFrameVisualEncoder + T5-small (74.98M)
         │
         ├──► Route 2 [isign] isign_adapter -> z-score + velocity (<=128,600)
         │      └─► manavdhamecha77/iSign-t5-pose-to-text PoseT5 (60.79M)
         │
         └──► Route 3 [dual] Explicit comparison mode (ISLiM primary + iSign alternate)
                │
                ▼
       Pause/Energy Segmentation -> Decode + Negation/Dosage Flags
                │
                ▼
       PatientIslComposer (Unconfirmed Draft) ──► [Patient Edits / Confirms]
                                                         │
                                                         ▼
                                            WS /ws/signaling (clinical.message)
                                                         │
                                                         ▼
                                            Doctor Live Captions & Record DB

=======================================================================
PIPELINE B: DOCTOR -> PATIENT (Voice/Text -> Multilingual Speech + Avatar)
=======================================================================
Doctor Portal (DoctorSpeechPanel)
  ├──► Web Speech API (Chrome)  OR  WebAudio 16kHz PCM WAV Recording
  │                                        │
  │                                        ▼
  │                         POST /api/speech/transcribe
  │                         (openai/whisper-tiny CPU 37.76M or OpenAI)
  │
  ▼
Doctor Text Input / Transcribed Speech
  │
  ▼ POST /api/speech/translate (deep_translator MyMemory / optional NLLB-200)
  ├──► Multilingual Caption (patient.preferred_language)
  ├──► POST /api/speech/tts (edge-tts neural audio / Web Speech fallback)
  └──► lookup_avatar_signing() (clinical clauses + validated asset check)
         │
         ▼ WS /ws/signaling (clinical.message + sign_avatar.update)
       Patient Consultation View
         ├──► Readable Translated Caption Banner + Original Doctor Text
         ├──► Audio Playback Control
         └──► SignAvatarPanel + Three.js Isl3DAvatarCanvas
```

## 2. Routing Design Choices
1. **Default Single-Active ISL Engine (`ISL_MODEL_PROVIDER=islim`)**: Avoids running both `75M` and `60.8M` T5 beam searches per window on CPU (`~350 ms` each), preserving smooth real-time responsiveness while enabling zero-downtime switching to `isign` (`t5-small-motion`) or explicit side-by-side `dual` evaluation via config or per-request query/payload selection.
2. **Offline-Ready Voice Pipeline**: Replacing unconfigured OpenAI-only STT fallback with local `openai/whisper-tiny` guarantees genuine neural voice transcription even when offline or without paid API keys.
3. **Strict Anti-Hallucination & Honest Uncertainty Controls**: Patient ISL outputs never auto-commit as medical truth without patient confirmation (`is_confirmed=False` for live previews), no uncalibrated confidence values are fabricated, and reverse avatar segments without validated human-signed motion data report `supported=False` cleanly.
