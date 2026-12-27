# MED-04 Remaining Issues & Manual Configuration Requirements

1. **External TURN Relay Unconfigured (`turn_server_unconfigured`)**:
   - `WEBRTC_TURN_URL` / `TURN_URLS` are currently blank in `backend/.env`. Same-network and open-NAT WebRTC calls succeed via STUN (`stun.l.google.com:19302`), while strict corporate/cellular symmetric NAT networks require setting real TURN credentials in `backend/.env`.
2. **HTTPS Required for Non-Localhost Multi-Device Camera Access**:
   - Modern browsers restrict `navigator.mediaDevices.getUserMedia()` to `https://` origins or `localhost`/`127.0.0.1`. Deploying on a LAN IP or public domain requires TLS termination before testing remote cameras/microphones on two separate devices.
3. **Production Database Doctor Provisioning**:
   - Live SQLite `backend/data/med04.db` currently has `0` seeded doctor records. An actual doctor must onboard via `/login` (`Register for Verification`) and be approved by an administrator (`POST /api/admin/doctors/{id}/verify` with `X-Admin-Key`), or be provisioned via `backend/scripts/provision_doctor.py`.
4. **Doctor-to-Patient Sign Avatar Assets Not Installed**:
   - ISLiM (`ISLiM_full_posestitch_pre_processed.pt`) is a sign-to-text model only. Because `backend/data/sign_assets/manifest.json` is empty (`0` validated assets), `SignAvatarPanel` honestly renders translated captions + TTS audio playback (`fallback_mode="captions_and_audio"`).
5. **Cross-Network Calls & Clinical Sign Recognition Accuracy**:
   - Cross-network symmetric-NAT calling is **NOT TESTED** without external TURN credentials. Clinical ISL accuracy metrics (BLEU/WER on labeled patient test videos) remain **NOT EVALUATED**; clinical messages always require explicit patient review and confirmation before recording.
