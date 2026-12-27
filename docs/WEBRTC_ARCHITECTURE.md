# MED-04 WebRTC Architecture

## 1. Media vs Signaling Separation
- **Audio/Video Media Transport**: Native browser `RTCPeerConnection` (RTP/RTCP, DTLS-SRTP encryption, ICE NAT traversal, STUN/TURN, RTX when negotiated by the browser). Video/audio frames are **never** sent through WebSocket.
- **Signaling & Call Events**: Authenticated FastAPI WebSocket `/ws/signaling/{consultation_id}?token=<JWT>` (`backend/app/routers/consultations.py`) + live notification socket `/ws/notifications?token=<JWT>`.

## 2. WebRTC Client Pipeline (`src/hooks/useWebRTC.ts`)
- Requests `navigator.mediaDevices.getUserMedia({ video: true, audio: true })` with explicit error handling.
- Fetches dynamic ICE servers from `GET /api/webrtc/ice-config` (Google STUN defaults + optional `TURN_URLS`/`WEBRTC_TURN_URL` + credentials from backend env).
- Polite/impolite glare handling, queued ICE candidates flushed after `setRemoteDescription`, `iceRestart()` on transient drops, camera/mic mute toggles, and guaranteed track `stop()` + `pc.close()` cleanup.
- Connection status reports real `RTCPeerConnection` state transitions (`new -> connecting -> connected -> disconnected|failed|closed`).
- Completely decoupled from MediaPipe and `ISLiM`/`iSign` AI inference so AI failures never drop an active call.

## 3. Room Authorization & Isolation
- `WS /ws/signaling/{consultation_id}` authenticates the caller via `verify_ws_user()` (supports Supabase JWKS and dev-only HS256 demo doctor tokens when `ALLOW_DEV_DOCTOR_AUTH=true`).
- Confirms the caller is either `session.patient_id` or `session.doctor_id` — unauthorized users are rejected (`403` / WebSocket close).
- Terminal call states (`ended`, `rejected`, `cancelled`) block re-entry.
- Incoming consultation requests are routed exclusively to the selected `doctor_id` inside `SignalingRoomManager` and `notifications`.
