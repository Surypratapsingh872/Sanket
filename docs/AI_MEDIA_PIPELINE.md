# SanketCare / MED-04 AI Media Pipeline

## 1. End-to-End Architecture (Decoupled from WebRTC Media)
```
Patient Camera ──► WebRTC RTCPeerConnection (RTP/RTCP) ──────────────────► Doctor Video
      │
      └──► Canvas JPEG (480x360) ──► WS /ws/isl/{id} (LatestFrameSlot=1)
                                          │
                                          ▼ CPU ThreadPool (non-blocking)
                                    MediaPipe Holistic (complexity=0)
                                          │
                    ┌─────────────────────┴─────────────────────┐
                    ▼ [islim: default]                          ▼ [isign / dual]
        ISLiM 94x4 -> VisualEnc + T5               iSign 75x4 + motion (600d)
        Epoch 103 (74,976,697 params)              t5-small-motion (60,792,064 params)
                    └─────────────────────┬─────────────────────┘
                                          ▼
                              Pause/Energy Segmentation
                                          ▼
                        Patient Confirm & Send (Negation Flags)
                                          ▼
                        WS /ws/signaling -> Doctor Live Captions

Doctor Mic/Text ──► Chrome Web Speech OR Local Whisper-tiny (37.76M, 16kHz WAV)
                                          │
                                          ▼
                    Translation (deep_translator / MyMemory)
                                          │
                     ┌────────────────────┼────────────────────┐
                     ▼                    ▼                    ▼
              Patient Captions    edge-tts / WebSpeech    SignAvatarPanel
                                                         (Three.js 3D viewport;
                                                          honest supported=false
                                                          fallback w/o INCLUDE assets)
```

## 2. Actual Model Inventory & Capabilities
- **ISLiM (`C:/Users/HP/Downloads/ISLiM_full_posestitch_pre_processed.pt`, Epoch 103, `74,976,697` params):** Keypoint-to-T5 continuous pose-stitched ISL recognition (`94x4` Holistic landmarks). **NOT** an ASL model.
- **`manavdhamecha77/iSign-t5-pose-to-text` (`t5-small-motion`, `60,792,064` params):** Trained on `18,867` continuous iSign sentence clips (`33 pose + 21L + 21R` + motion velocity = `600` dims). Measured CPU load `754.0 ms`, beam=4 inference `350.0 ms`.
- **`openai/whisper-tiny` (`37,760,640` params, MIT):** Local offline batch PCM `.wav` transcription (`471.5 ms` CPU inference on 16kHz resampled speech; streaming partial transcripts provided by browser `SpeechRecognition` in Chrome).
- **Reverse Sign Avatar (`backend/app/services/avatar_service.py`):** Checks `SIGN_ASSETS_DIR/manifest.json` (`INCLUDE` corpus totals `45.5 GB` and is not bundled locally). Returns `supported: false`, `fallback_mode: "captions_and_audio"` instead of fabricating random gestures.
- **No Raw Video/Audio Over WebSocket:** WebRTC carries live audio/video streams; `WS /ws/isl` processes sampled JPEG frames into bounded overwrite-latest slots (`LatestFrameSlot=1`) so AI latency never freezes or terminates a healthy call.
