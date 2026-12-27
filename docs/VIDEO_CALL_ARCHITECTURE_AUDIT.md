# MED-04 Video Call Architecture Audit

**Audit Date**: 2026-12-18  
**Repository**: `c:\Users\HP\Downloads\med04\med04`

---

## 1. Existing End-to-End Call Architecture

| Layer | Inspected Modules | Endpoints / Tables / Components | Current Status |
| :--- | :--- | :--- | :--- |
| **Database Schema** | `backend/app/models.py`, `backend/alembic/versions/` | `appointments`, `consultation_sessions`, `consultation_participants`, `clinical_messages`, `message_translations`, `notifications` | **Partial**: `consultation_sessions` only allows `scheduled\|waiting\|active\|ended` and lacks `accepted_at` and `termination_reason`. |
| **Appointment & Room Creation** | `backend/app/routers/appointments.py` | `POST /api/appointments`, `GET /api/appointments` | **Working**: Creates linked `ConsultationSession` (`consultation_id`) per booked appointment; prevents unverified bookings and slot conflicts. |
| **Consultation & Call Lifecycle API** | `backend/app/routers/consultations.py` | `GET /api/consultations`, `GET /api/consultations/{id}`, `POST /api/consultations/{id}/join`, `POST /api/consultations/{id}/end`, `POST /api/consultations/{id}/call-invite`, `POST /api/consultations/{id}/call-respond` | **Partial**: `call-invite` uses `Depends(require_doctor)` so patients cannot initiate/ring the doctor; `join` immediately sets status `'active'` instead of verifying real WebRTC `'connected'` state; missing `'initiated'`, `'ringing'`, `'accepted'`, `'connected'`, `'rejected'`, `'missed'`, `'cancelled'`, `'failed'` transitions. |
| **WebSocket Signaling** | `backend/app/routers/consultations.py` (`SignalingRoomManager`, `webrtc_signaling_websocket`) | `WS /ws/signaling/{consultation_id}?token=<jwt>` | **Working**: Authenticates Supabase JWKS / test JWT and enforces `patient_id`/`doctor_id` room isolation; lacks per-socket rate limiting and explicit call-cancellation / ICE connection state persistence hooks. |
| **Patient & Doctor Portals** | `src/pages/DoctorDashboardShellPage.tsx`, `src/components/patient/PatientAppointmentsPanel.tsx`, `src/components/patient/IncomingCallBanner.tsx` | `IncomingCallBanner`, appointment action buttons | **Partial**: Only Patient Portal renders `<IncomingCallBanner />`. Doctor Portal has no incoming call alert banner when a patient initiates a consultation; Patient appointment cards show `Join Video Call` rather than an explicit `Start Video Consultation` ring/waiting flow. |
| **Consultation Workspace** | `src/pages/ConsultationShellPage.tsx`, `src/components/consultation/*` | `useWebRTC`, `PatientIslComposer`, `DoctorSpeechPanel`, `SignAvatarPanel` | **Working + Gaps**: Live video/audio, mute/camera/switch, notes/Rx, recording consent, and transcript log work cleanly; needs `Request / Ring Doctor` wait state for patients and doctor approval guard checks on incoming invites. |

---

## 2. Identified Architectural Root Causes

1. **Unidirectional Call Initiation**: `initiate_call_invite` in `backend/app/routers/consultations.py` enforces `require_doctor`, returning HTTP `403` when a patient clicks to initiate/ring a consultation, and `DoctorDashboardShellPage.tsx` does not mount an incoming call banner.
2. **Database Call Lifecycle & Honest Connected State Gap**: `ConsultationSession` (`backend/app/models.py`) omits `accepted_at` and `termination_reason`, and marks sessions `'active'` when `/join` is called over HTTP instead of waiting for `RTCPeerConnection.connectionState === 'connected'`.
3. **STUN/TURN Environment Alias Gap**: `backend/app/config.py` reads `STUN_URLS`, `TURN_URLS`, `TURN_USERNAME`, `TURN_CREDENTIAL`, whereas standard deployments may pass `WEBRTC_STUN_URLS`, `WEBRTC_TURN_URL`, `WEBRTC_TURN_USERNAME`, `WEBRTC_TURN_CREDENTIAL`.
4. **ICE Recovery & Disconnect Handling Gap**: `useWebRTC.ts` leaves `oniceconnectionstatechange` unattached (not triggering `restartIce()` before entering `failed`), and does not report actual `RTCPeerConnection` state transitions (`connected` / `failed`) back to backend persistence.
