# MED-04 Two-Way Video Consultation & WebRTC Audit

**Inspected Modules**: `src/hooks/useWebRTC.ts`, `src/pages/ConsultationShellPage.tsx`, `src/components/patient/IncomingCallBanner.tsx`, `backend/app/routers/consultations.py`

## 1. Existing Architecture Findings
- **Transport**: Genuine `RTCPeerConnection` media transport (`audio` + `video`) negotiated via authenticated FastAPI WebSocket signaling (`/ws/signaling/{consultation_id}?token=<jwt>`). No continuous video over WebSocket.
- **Signaling Asymmetry**: Doctor (`role === 'doctor'`) initiates `createAndSendOffer()` upon `signaling.ready` (if peer present) or `peer.joined`, preventing SDP offer glare.
- **ICE Configuration (`GET /api/webrtc/ice-config`)**: Serves configurable `STUN_URLS` (`stun.l.google.com:19302`) and optional `TURN_URLS` + `TURN_USERNAME` + `TURN_CREDENTIAL` strictly on the backend without embedding credentials in frontend code. Currently `TURN_URLS` is unset (`turnConfigured: false`), clearly surfaced in UI with the same-network/open-NAT notice.

## 2. Bugs & Gaps Identified During Audit

1. **Stale `iceConfig` Closure Bug on Peer Leave (`src/hooks/useWebRTC.ts:232`)**:
   - Inside `startCall()`, `ws.onmessage` evaluated `if (iceConfig && localStreamRef.current)` where `iceConfig` was React component state still equal to `null` inside the `startCall` closure! Thus, when one participant left and returned, the surviving participant failed to re-initialize a fresh `RTCPeerConnection`.
   - **Fix**: Store `ice` in `iceConfigRef` and pass the local `ice` variable to `createPeer(ice, localStreamRef.current)`.
2. **Stale `pc` Closure Reference in Signaling Handlers (`src/hooks/useWebRTC.ts:236, 246, 253`)**:
   - After `peer.left` invoked `createPeer(...)` (updating `pcRef.current`), subsequent `webrtc.offer`, `webrtc.answer`, and `webrtc.ice_candidate` handlers still operated on the closed local `const pc` from initial `startCall()`.
   - **Fix**: Always resolve `const activePc = pcRef.current` inside `ws.onmessage` handlers and guard `if (!activePc) return`.
3. **Missing Real-Time `call.declined` / `call.accepted` UI Handling in Consultation Room (`ConsultationShellPage.tsx`)**:
   - Although `/api/consultations/{id}/call-respond` broadcasts `{ type: 'call.accepted' | 'call.declined' }`, `ConsultationShellPage.tsx` `onEvent` ignored these events, leaving the doctor without immediate status feedback when the patient declined or accepted.
   - **Fix**: Surface live banner/badge updates (`Patient accepted — connecting video...` / `Patient declined the call invite`) and expose explicit `leaveCall` vs `End Consultation for Both` actions cleanly.
4. **Live Two-Context Browser Verification Needed**:
   - Unit tests and FastAPI `TestClient` verify signaling JSON relay, but have not yet launched two separate authenticated browser sessions exchanging live media tracks over `RTCPeerConnection`.
   - **Fix**: Execute a real dual-context headless Chromium WebRTC verification script using Chrome's `--use-fake-device-for-media-stream --use-fake-ui-for-media-stream` against the live localhost FastAPI (`8000`) & Vite (`5173`) servers to prove genuine P2P `connectionState === 'connected'` and non-zero remote video/audio track exchange on both Doctor and Patient sides.
