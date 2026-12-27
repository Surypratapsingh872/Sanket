# MED-04 WebRTC Audit

**Scope:** Peer-to-peer consultation media transport, authenticated WebSocket signaling, TURN/STUN configuration, and AI/media fault isolation.

## 1. Audited Components & Verified Behavior
- **Frontend Hook (`src/hooks/useWebRTC.ts`)**:
  - Acquires `navigator.mediaDevices.getUserMedia({ video, audio })` cleanly with camera/mic mute controls and device permission surfacing.
  - Fetches dynamic ICE configuration from authenticated `GET /api/webrtc/ice-config` before constructing `RTCPeerConnection`.
  - Connects to `WS /ws/signaling/{consultation_id}` with `?token=<JWT>` query parameter.
  - Implements deterministic polite/impolite glare handling (`role === 'patient'` initiates SDP offer once peer presence confirms), queued ICE candidate flushing before `setRemoteDescription`, connection state tracking (`new -> connecting -> connected -> disconnected|failed|closed`), `iceRestart()` on transient drops, and clean track `stop()` + `pc.close()` on hangup/unmount.
  - Persists lifecycle transitions via `POST /api/consultations/{id}/connection-state` (`connecting`, `connected`, `ended`, `failed`).
- **Backend Signaling (`backend/app/routers/consultations.py`)**:
  - Authenticates WebSocket connections via `verify_ws_user()`, verifies consultation exists, rejects unauthorized users (`close(4003)`), and blocks terminal states (`rejected`, `cancelled`, `ended`).
  - Isolates rooms per `consultation_id` inside `SignalingRoomManager`, routing `webrtc.offer`, `webrtc.answer`, `webrtc.ice`, `caption.update`, `clinical.message`, `sign_avatar.update`, `peer.joined`, and `peer.left`.
  - Implements `WS /ws/user/notifications` so online doctors receive immediate incoming `consultation.request` popups and patients receive instant `consultation.accepted` / `consultation.rejected` transitions.
- **STUN/TURN Configuration (`backend/app/config.py`, `backend/app/routers/consultations.py`)**:
  - Configures Google STUN defaults (`stun:stun.l.google.com:19302,stun1.l.google.com:19302`) plus optional `TURN_URLS`/`WEBRTC_TURN_URL` + credentials via environment variables.
  - Never hardcodes permanent TURN secrets into frontend bundles. When TURN is unconfigured, `has_turn: false` is honestly surfaced (`warning: "TURN server not configured..."`).
- **AI Isolation**:
  - `WS /ws/isl/{consultation_id}` and MediaPipe canvas frame capture run completely decoupled from `RTCPeerConnection` audio/video tracks (`useWebRTC.ts`). Failures in landmark extraction, `ISLiM`, or `iSign` never tear down the WebRTC call.

## 2. Live Two-Browser Verification Baseline
- Verified via headless two-context Chromium E2E test (`verify_webrtc_e2e.py`) prior to this phase: both authenticated Patient and Doctor browser contexts joined `consultation_id`, exchanged SDP + ICE via localhost `WS /ws/signaling`, reached `iceConnectionState === 'connected'`, verified non-zero active `<video>` dimensions, and transmitted `clinical.message` + call termination cleanly. (Expanded in Step 6 to also verify bidirectional AI caption + speech/avatar flows in the same live call.)
