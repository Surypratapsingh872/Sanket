# MED-04 WebRTC Existing Implementation Audit

**Audit Date**: 2026-12-18  
**Inspected Files**: `src/hooks/useWebRTC.ts`, `src/pages/ConsultationShellPage.tsx`, `src/components/patient/IncomingCallBanner.tsx`, `backend/app/routers/consultations.py`, `backend/app/config.py`

---

## 1. Media Pipeline (`src/hooks/useWebRTC.ts`)

| Capability | Current Implementation | Finding |
| :--- | :--- | :--- |
| **`getUserMedia` & Permissions** | `ensureMedia()` requests `{ audio: true, video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' } }`; enumerates `videoinput` devices; stores permission failure in `permissionError`. | **Working**. Clean cleanup via `stopMediaTracks()` stops all `MediaStreamTrack`s on hangup/unmount. |
| **Local & Remote Media Rendering** | `localStream` and `remoteStream` attached to `<video>` elements in `ConsultationShellPage.tsx`; `pc.ontrack` collects remote audio + video tracks into `MediaStream`. | **Working**. `localVideoRef` is `muted`; `remoteVideoRef` plays remote audio + video (`autoPlay`, `playsInline`). |
| **Track Controls** | `toggleMic()`, `toggleCamera()`, `switchCamera(deviceId)` using `RTCRtpSender.replaceTrack()`. | **Working**. |
| **SDP & ICE Negotiation** | Doctor initiates `createAndSendOffer()` upon `signaling.ready` (if `peers_present.length > 0`) or `peer.joined`, eliminating offer glare. ICE candidates queued in `pendingIceRef` until `remoteDescription` is set. | **Working**. Dual headless Chrome test (`verify_webrtc_e2e.py`) previously verified `WebRTC: connected` and `videoWidth > 0`. |
| **ICE Connection Recovery** | `onconnectionstatechange` handles `'connected'`, `'connecting'`, `'disconnected'` -> `'reconnecting'`, `'failed'`. `oniceconnectionstatechange` is **not** attached and `pc.restartIce()` / `webrtc.renegotiate` ICE restart flow is unused. | **Needs Enhancement**: Add automatic `restartIce()` + renegotiation request handling on transient `iceConnectionState === 'disconnected'` before declaring `'failed'`. |
| **Peer Connection Persistence Feedback** | Browser `pc.connectionState` stays local in React state and is never reported to `ConsultationSession` in SQLite/Postgres. | **Missing**: Add `POST /api/consultations/{id}/connection-state` (or signaling bridge) called ONLY when `pc.connectionState === 'connected'` or `'failed'`. |

---

## 2. Authenticated Signaling (`backend/app/routers/consultations.py`)

- **Authentication**: `webrtc_signaling_websocket` verifies JWT via `verify_ws_user(websocket, db)` and validates session participation via `_authorize_consultation(db, consultation_id, user)`, closing unauthorized users with WebSocket code `1008`.
- **Doctor Verification Enforcement**: `join_consultation` and `initiate_call_invite` verify `dp.account_status == "active"` and `dp.verification_status in APPROVED_DOCTOR_STATUSES`.
- **Gaps Identified**:
  1. `initiate_call_invite` rejects patients (`require_doctor`). Must permit authorized patient -> doctor initiation (`initiated -> ringing`) while still verifying doctor is approved and active.
  2. Signaling loop (`allowed_relays`) relays `webrtc.offer`, `webrtc.answer`, `webrtc.ice_candidate`, `webrtc.renegotiate`, `caption.update`, `isl.status`, `ping`, without rate limiting noisy bursts or handling `call.cancel` / `call.missed`.
  3. Incoming `Notifications` banner (`IncomingCallBanner`) was only mounted inside `PatientDashboardPage.tsx`, leaving `DoctorDashboardShellPage.tsx` blind to patient-initiated incoming calls until page reload/activity poll.

---

## 3. STUN / TURN Security & Configuration

- `GET /api/webrtc/ice-config` generates `{ iceServers, turnConfigured, networkNotice }` strictly on the server via `settings` (`backend/app/config.py`).
- Currently `TURN_URLS`, `TURN_USERNAME`, `TURN_CREDENTIAL` are empty in `backend/.env`; `/health/ready` reports `missing_config: ["turn_server_unconfigured"]`, and `ConsultationShellPage.tsx` shows an explicit warning banner (`networkNotice`).
- **Fix Required**: Support `WEBRTC_STUN_URLS`, `WEBRTC_TURN_URL`, `WEBRTC_TURN_USERNAME`, and `WEBRTC_TURN_CREDENTIAL` aliases in `Settings` so cross-network TURN credentials can be supplied with standard variable names without exposing secrets to frontend bundles.
