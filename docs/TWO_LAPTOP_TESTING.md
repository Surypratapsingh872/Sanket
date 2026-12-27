# SanketCare Two-Laptop Connection & Testing Guide

> **Honest Verification Note:** Automated E2E verification ran on two isolated headless Chromium sessions on Laptop A. Physical two-laptop testing across Laptop A and Laptop B has **not yet been executed** in this environment; follow the exact verified commands below.

## 1. Host Laptop Setup (Laptop A)
Current detected active LAN IPv4 address (2026-12-19):
- **Ethernet 3:** `10.23.15.194` (run `scripts\show_network_config.ps1` if your network changes)

### Start Backend (`0.0.0.0:8000`) & Frontend (`0.0.0.0:5173`)
```powershell
cd c:\Users\HP\Downloads\med04\med04
.\scripts\start_all.ps1
```
Or manually:
```powershell
# Terminal 1 — Backend
cd c:\Users\HP\Downloads\med04\med04\backend
$env:USE_TF="0"; $env:TRANSFORMERS_NO_TF="1"
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 0.0.0.0 --port 8000

# Terminal 2 — Frontend (proxies /api, /health, and /ws -> 127.0.0.1:8000)
cd c:\Users\HP\Downloads\med04\med04
npm run dev -- --host --port 5173
```

Because [vite.config.ts](../vite.config.ts) now sets `allowedHosts: true` and proxies `/api`, `/health`, and `/ws` (`ws: true`) to `http://127.0.0.1:8000`, and [apiClient.ts](../src/services/apiClient.ts) resolves same-origin URLs automatically on HTTPS and ports `5173`/`4173`, **one single HTTPS origin serves the frontend, REST API, and WSS signaling together** with zero mixed-content errors.

## 2. HTTPS & WSS Setup (Required for Camera/Mic on Laptop B)
Browsers block `getUserMedia()` on plain `http://<LAN-IP>:5173`. Currently, `cloudflared`, `mkcert`, `ngrok`, and `openssl` are **not installed** on Laptop A.

### Option A — Recommended: Cloudflare Quick Tunnel (One Single Secure URL)
```powershell
winget install --id Cloudflare.cloudflared -e
cloudflared tunnel --url http://localhost:5173
```
Share the printed `https://<random>.trycloudflare.com` URL with Laptop B. Both REST API calls (`/api/...`) and authenticated WebSockets (`wss://<random>.trycloudflare.com/ws/...`) route automatically through Vite's proxy to the shared backend and database on Laptop A.

### Option B — Same-LAN Dev Flag (Chrome Only, No Tunnel)
On Laptop B, open `chrome://flags/#unsafely-treat-insecure-origin-as-secure`, add `http://10.23.15.194:5173`, select **Enabled**, and relaunch Chrome.

## 3. Windows Firewall (LAN Direct Access)
Run in an **elevated** PowerShell prompt if Laptop B cannot reach port `5173`:
```powershell
New-NetFirewallRule -DisplayName "SanketCare Dev Frontend" -Direction Inbound -Protocol TCP -LocalPort 5173 -Action Allow -Profile Private
New-NetFirewallRule -DisplayName "SanketCare Dev Backend" -Direction Inbound -Protocol TCP -LocalPort 8000 -Action Allow -Profile Private
```

## 4. STUN / TURN Configuration (Cross-Network WebRTC)
Default `backend/app/config.py` includes Google public STUN servers (`stun:stun.l.google.com:19302,stun:stun1.l.google.com:19302`). For restrictive NATs or separate networks where direct P2P fails, add TURN credentials to `backend/.env` and restart the backend:
```env
WEBRTC_TURN_URL=turn:<your-turn-host>:3478?transport=udp
WEBRTC_TURN_USERNAME=<username>
WEBRTC_TURN_CREDENTIAL=<password>
```
The Consultation Workspace header displays **`TURN Relay Ready`** only when all three values are configured; otherwise it honestly displays **`STUN Only`**.

## 5. Two-Laptop Call Walkthrough
1. On **Laptop A**, obtain or reset the demo doctor passwords locally in the terminal (never committed to docs):
   ```powershell
   cd c:\Users\HP\Downloads\med04\med04\backend
   .\.venv\Scripts\python.exe scripts\seed_demo_doctors.py --allow-dev
   ```
   (Pass `--reset` to generate fresh random passwords and print them locally.)
2. **Laptop B (Doctor):** Open `<SECURE_URL>/login?role=doctor`, sign in as `demo.doctor1@med04.local` (`General Physician`), and verify status shows **Online** via heartbeat.
3. **Laptop A (Patient):** Open `<SECURE_URL>/login?role=patient`, sign in via Supabase Auth, open **Find Doctors & Appointments**, confirm **Demo Doctor 1 (Test Profile)** shows **Online**, and click **CALL NOW** (no appointment or follow prerequisite).
4. **Laptop B (Doctor):** Confirm the **Incoming Calls** badge & alert banner arrive instantly over WebSocket (`/ws/notifications`), then click **Accept & Join Call**.
5. **Both Laptops:** Approve camera/microphone permissions, confirm the header badge flips to **`Connected (DTLS-SRTP)`** only after real peer media connects, test **Mute/Unmute**, **Camera On/Off**, **Reconnect Peer**, live ISL/speech captions, and **End Consultation**.
6. **Disconnect Check:** Close or sign out of Laptop B's Doctor Portal and verify Laptop A sees the doctor return to **Offline** (immediately on explicit logout / `pagehide`, or after the `90s` heartbeat TTL on sudden network drop).

## 6. Troubleshooting
- **Camera blocked / `getUserMedia` undefined:** Confirm Laptop B uses `https://...` (Option A) or the Chrome flag (Option B).
- **WebSocket closes immediately (`1008`):** Token expired or user is not an authorized participant of the consultation. Re-login on both laptops.
- **Stuck at `connecting` / `failed` across different Wi-Fi networks:** Configure TURN credentials in `backend/.env` and restart the backend; verify `GET /api/webrtc/ice-config` returns `turnConfigured: true`.
- **Laptop B cannot load `http://10.23.15.194:5173`:** Verify both laptops are on the same LAN, re-run `scripts\show_network_config.ps1`, and apply the Windows Firewall rule above.
