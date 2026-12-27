# MED-04 Video Call & ISL Integration Test Plan

**Date**: 2026-12-18

---

## 1. Automated Verification Matrix

| Suite | Target Coverage | Pass Criteria |
| :--- | :--- | :--- |
| **Backend Pytest (`pytest -v`)** | 1. Consultation lifecycle (`initiated -> ringing -> accepted -> connected -> ended`, `rejected`, `cancelled`, `failed`) & timestamps (`created_at`, `accepted_at`, `started_at`, `ended_at`, `termination_reason`).<br>2. Bidirectional `call-invite` (Patient rings Doctor AND Doctor rings Patient) + admin-approved doctor enforcement.<br>3. Signaling WS auth (`1008` rejection for unauthorized users), SDP offer/answer/ICE relay, per-socket rate limiting.<br>4. `WEBRTC_*` / `TURN_*` ICE config aliases without exposing creds when unset.<br>5. MediaPipe Holistic `94x4` adapter, ISLiM checkpoint load, Transformer + T5 generation, incomplete/no-hand states. | Exit code `0`, `0` skipped, `0` failed, plus failure-mode assertions (`403`, `409`, `429`, `1008`). |
| **Frontend Vitest + ESLint + Build** | 1. `ConsultationShellPage` patient waiting/ringing state + doctor ring/accept/end controls + AI error independence.<br>2. `IncomingCallBanner` across both Patient Portal and Doctor Portal (accept/reject actions).<br>3. `PatientIslComposer`, `DoctorSpeechPanel`, `SignAvatarPanel` fallback honesty, camera/mic permission error UI.<br>4. `eslint .` and `tsc -b && vite build`. | Exit code `0`, all Vitest specs pass. |
| **Dual-Browser Real Chrome WebRTC E2E** | Two isolated headless Chrome browser contexts (`--use-fake-ui-for-media-stream --use-fake-device-for-media-stream`) + separate JWT sessions + isolated DB:<br>1. **Patient-initiated flow**: Patient books verified Doctor -> clicks **Start Video Consultation** -> Doctor Portal receives live **Incoming Call** alert -> Doctor clicks **Accept & Join Call** -> DB status advances `ringing -> accepted -> connected` ONLY after real P2P WebRTC connects -> both browsers show live remote `<video>` (`videoWidth > 0`) & active remote `<audio>` tracks (`tracks >= 1`) -> mute/camera toggles work -> Doctor ends call -> DB status = `ended` with `ended_at` & `termination_reason`.<br>2. **Reject & Disconnect Recovery flow**: Verify rejecting call transitions to `rejected` and ISLiM failure never drops WebRTC tracks. | Exit code `0`, `0` browser console/page errors, genuine peer audio+video tracks verified on both sides. |

---

## 2. Classification Distinctions
- **Unit / Integration Tests**: Validate API contracts, DB constraints, RBAC isolation, and WS relay (`TestClient`).
- **Two-Session Localhost Browser Tests**: Validate genuine `RTCPeerConnection` audio/video media exchange across two isolated Chrome contexts on `localhost` (`STUN`/host candidates).
- **Cross-Network / Separate-Device Verification**: Documented separately as **NOT TESTED / REQUIRES TURN** whenever `WEBRTC_TURN_URL` / `TURN_URLS` is unconfigured.
