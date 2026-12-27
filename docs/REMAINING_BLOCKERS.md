# SanketCare — Remaining Blockers & Required User Actions

| Blocker | Impact | Required User Action |
| --- | --- | --- |
| **No HTTPS tunnel CLI installed** (`cloudflared`, `ngrok`, `mkcert`, `openssl` absent) | Laptop B cannot call `getUserMedia()` on plain `http://10.23.15.194:5173` without a Chrome dev flag | Install Cloudflare Tunnel (`winget install --id Cloudflare.cloudflared -e`) and run `cloudflared tunnel --url http://localhost:5173` |
| **No Windows Firewall allow rule for `5173`/`8000`** | Direct LAN access from Laptop B may be blocked | Run elevated PowerShell `New-NetFirewallRule` commands in [TWO_LAPTOP_TESTING.md](TWO_LAPTOP_TESTING.md) |
| **No TURN server configured** | Cross-network / symmetric NAT WebRTC calls may fail (`STUN Only` active) | Set `WEBRTC_TURN_URL`, `WEBRTC_TURN_USERNAME`, and `WEBRTC_TURN_CREDENTIAL` in `backend/.env` |
| **No labeled clinical ISL dataset** | Medical vocabulary fine-tuning cannot be executed honestly (`clinical_vocabulary_manifest.json` awaiting curation) | Supply consented annotated clinical ISL video/keypoint splits |
| **No validated reverse sign animation assets** (`backend/data/sign_assets/`) | 3D avatar cannot sign arbitrary sentences; falls back to `captions_and_audio` | Provide validated GLB/GLTF or keyframe manifest JSON with source attribution |
| **No OCR engine configured** (`OCR_PROVIDER=none`) | Uploaded lab PDFs/images are not auto-extracted | Install Tesseract / configure OCR provider if automated extraction is desired |
| **No external LLM API keys** | Advanced generative summaries use grounded `local_clinical_extractor` + `all-MiniLM-L6-v2` RAG | Optional: add `OPENAI_API_KEY` or `GEMINI_API_KEY` in `backend/.env` |
| **No in-app Admin Portal UI** | Doctor verification approval uses `X-Admin-Key` API/CLI | Optional future feature; API already exists |
