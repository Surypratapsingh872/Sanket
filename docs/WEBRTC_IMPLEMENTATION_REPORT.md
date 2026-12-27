# MED-04 WebRTC Implementation Report

**Status:** **PASS** — Verified End-to-End Across Two Isolated Chrome Browser Sessions.

## 1. Architecture Summary
- **Media Capture**: `src/hooks/useWebRTC.ts` manages `navigator.mediaDevices.getUserMedia({ video: true, audio: true })`, mute/unmute, camera toggle, `RTCIceServer` loading from `/api/webrtc/ice-config`, glare-safe SDP offer/answer negotiation, pending ICE queuing, `iceRestart()` recovery, and guaranteed media track teardown on end/unmount.
- **Signaling & Room Isolation (`backend/app/routers/consultations.py`)**:
  - `WS /ws/signaling/{consultation_id}?token=...` validates JWT via `verify_ws_user()`, confirms participant membership `(patient_id, doctor_id)`, enforces terminal state rejections, and isolates SDP/ICE/caption/avatar/clinical messages strictly within `consultation_id`.
  - `WS /ws/notifications?token=...` delivers real-time `consultation.request`, `consultation.accepted`, `consultation.rejected`, and clinical alerts across Doctor & Patient portals.
- **Lifecycle State Machine & Persistence**:
  - Direct consultation and scheduled call lifecycle transitions: `REQUESTED -> ACCEPTED -> CONNECTING -> CONNECTED -> ENDED` (plus `REJECTED`, `CANCELLED`, `MISSED`, `FAILED`).
  - Live E2E verified database timestamps (`requested_at`, `accepted_at`, `started_at`, `ended_at`, `termination_reason="ended_by_doctor"`).
- **STUN/TURN Configuration**:
  - Default STUN (`stun:stun.l.google.com:19302,stun1.l.google.com:19302`).
  - Optional TURN configured server-side via `TURN_URLS` / `WEBRTC_TURN_URL` + `WEBRTC_TURN_USERNAME` + `WEBRTC_TURN_CREDENTIAL`. Honest banner surfaced when `turnConfigured === false`.
- **AI Isolation**:
  - `WS /ws/isl/{consultation_id}` runs MediaPipe and `ISLiM`/`iSign` independently of `RTCPeerConnection`. Verified live that toggling ISL recognition or mute/camera never disconnects WebRTC.
