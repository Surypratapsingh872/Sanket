# SanketCare Network Configuration (Laptop A ↔ Laptop B)

## 1. Detected Host Interface (Laptop A, 2026-12-19)
- **Active LAN (`Ethernet 3`):** `10.23.15.194`
- **Backend Binding:** `0.0.0.0:8000` (FastAPI + WebSocket `/ws/signaling`, `/ws/notifications`, `/ws/isl`, `/ws/landmarks`)
- **Frontend Binding:** `0.0.0.0:5173` (Vite server with `allowedHosts: true` and proxy for `/api`, `/health`, and `/ws` with `ws: true` → `http://127.0.0.1:8000`)

Run `.\scripts\show_network_config.ps1` anytime to refresh detected LAN IPs.

## 2. Environment Variables
- **Backend (`backend/.env`):**
  - `HOST=0.0.0.0`, `PORT=8000`
  - `ALLOW_DEV_DOCTOR_AUTH=true`, `REQUIRE_DOCTOR_VERIFICATION=false`, `DEMO_INSTANT_CONSULTATION=true`
  - `DEV_AUTH_JWT_SECRET` (randomly generated; never commit to git)
  - Optional TURN relay for restrictive NAT / cross-network WebRTC:
    - `WEBRTC_TURN_URL`, `WEBRTC_TURN_USERNAME`, `WEBRTC_TURN_CREDENTIAL`
- **Frontend (`.env.local`):**
  - `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`
  - Leave `VITE_API_BASE_URL` **unset** so `resolveApiBaseUrl()` uses the single-origin Vite proxy automatically on `https:`, dev servers, and ports `5173`/`4173`.

## 3. Secure Context (`getUserMedia()` Camera & Mic)
Plain `http://10.23.15.194:5173` blocks camera/mic on remote laptops. Choose one:
1. **Single HTTPS Tunnel (Recommended):** Install `cloudflared` (`winget install --id Cloudflare.cloudflared -e`) and run `cloudflared tunnel --url http://localhost:5173`. One `https://<random>.trycloudflare.com` URL serves frontend, REST API, and `wss://` signaling with zero mixed-content errors.
2. **Chrome Local Dev Flag (Same LAN Only):** On Laptop B, open `chrome://flags/#unsafely-treat-insecure-origin-as-secure`, add `http://10.23.15.194:5173`, select **Enabled**, and relaunch Chrome.

## 4. Windows Firewall (Laptop A Elevated PowerShell)
```powershell
New-NetFirewallRule -DisplayName "SanketCare Dev Frontend" -Direction Inbound -Protocol TCP -LocalPort 5173 -Action Allow -Profile Private
New-NetFirewallRule -DisplayName "SanketCare Dev Backend" -Direction Inbound -Protocol TCP -LocalPort 8000 -Action Allow -Profile Private
```
