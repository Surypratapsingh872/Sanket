# MED-04 Live WebRTC Video Consultation Architecture

## Media & Signaling Flow
1. Appointment creation automatically provisions a `consultation_sessions` record linked to `(patient_id, doctor_id)`.
2. Both participants navigate to `/consultation/:id`, call `POST /api/consultations/{id}/join`, and fetch authenticated STUN/TURN configuration from `GET /api/webrtc/ice-config`.
3. Client opens `WS /ws/signaling/{consultation_id}?token=<jwt>`. Backend verifies identity and confirms `user_id in (session.patient_id, session.doctor_id)`; unauthorized users are rejected (`1008`).
4. Clinician initiates `RTCPeerConnection.createOffer()` upon peer presence (`signaling.ready` / `peer.joined`); SDP offers, answers, and trickle ICE candidates relay over `/ws/signaling/{consultation_id}` cleanly.
5. `useWebRTC` manages microphone toggle, camera toggle, multi-camera `replaceTrack` switching, track cleanup on exit, automatic socket reconnection, and call termination (`POST /api/consultations/{id}/end`).

## NAT Traversal & TURN Requirements
- Default `STUN_URLS=stun:stun.l.google.com:19302,stun:stun1.l.google.com:19302` supports local network and standard cone-NAT peers.
- Cross-network calls behind symmetric carrier/corporate NAT require a TURN relay configured exclusively via backend environment variables (`TURN_URLS`, `TURN_USERNAME`, `TURN_CREDENTIAL`).
- When TURN is unconfigured (`turnConfigured: false`), `GET /api/webrtc/ice-config` returns an honest network notice banner in the consultation header instead of claiming universal traversal. TURN credentials are never stored in frontend source code.

## Recording Consent Governance
Consultations are never recorded by default. Both participants must independently enable recording consent via `POST /api/consultations/{id}/recording-consent`. `recording_active` transitions to `true` only when `recording_patient_consent && recording_doctor_consent` are simultaneously satisfied, displaying a persistent `RECORDING CONSENTED` indicator to both sides and logging events in `audit_logs`.
