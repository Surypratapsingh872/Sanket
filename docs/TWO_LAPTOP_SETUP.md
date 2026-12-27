# SanketCare — Two-Laptop Setup Guide

**Laptop A** runs the shared backend, SQLite database, frontend Vite proxy, and WebSocket signaling. **Laptop B** connects to the **same** secure URL — never `localhost` and never a separate database.

## 1. Laptop A (Host)
1. **Confirm LAN IP & start both servers:**
   ```powershell
   cd c:\Users\HP\Downloads\med04\med04
   .\scripts\show_network_config.ps1
   .\scripts\start_all.ps1
   ```
   Verify readiness: `http://127.0.0.1:8000/health/ready` and `http://127.0.0.1:5173/health/ready` both return `status: "ready"`.
2. **Print or regenerate demo doctor credentials locally (never commit passwords):**
   ```powershell
   cd c:\Users\HP\Downloads\med04\med04\backend
   .\.venv\Scripts\python.exe scripts\seed_demo_doctors.py --allow-dev
   # Add --reset to generate fresh random passwords printed only in your terminal
   ```
3. **Expose ONE secure HTTPS/WSS URL (required for camera/mic on Laptop B):**
   ```powershell
   winget install --id Cloudflare.cloudflared -e
   cloudflared tunnel --url http://localhost:5173
   ```
   *(If staying on the same LAN without a tunnel, allow ports `5173`/`8000` in Windows Firewall and enable `chrome://flags/#unsafely-treat-insecure-origin-as-secure` for `http://10.23.15.194:5173` on Laptop B.)*
4. **(Optional for separate Wi-Fi / strict NAT):** Add `WEBRTC_TURN_URL`, `WEBRTC_TURN_USERNAME`, and `WEBRTC_TURN_CREDENTIAL` to `backend/.env` and restart the backend.

## 2. Laptop B (Demo Doctor)
1. Open the shared `https://<random>.trycloudflare.com/login?role=doctor` URL (or the flagged LAN URL).
2. Sign in with `demo.doctor1@med04.local` (`General Physician`), `demo.doctor2@med04.local` (`Neurologist`), or `demo.doctor3@med04.local` (`Orthopedic Specialist`) and the password printed locally on Laptop A.
3. Confirm the Doctor Portal displays **Online** (via heartbeat). Keep the tab open to receive instant **Incoming Calls** over WebSocket.

## 3. Patient Call (Laptop A)
1. Open `<SAME_URL>/login?role=patient` and sign in with a patient account (Supabase Auth).
2. Open **Find Doctors & Appointments**, confirm the signed-in demo doctor shows **ONLINE**, and click **CALL NOW** (no appointment or follow prerequisite).
3. On Laptop B, click **Accept & Join Call**. Approve camera/mic on both laptops and verify the header switches to **`Connected (DTLS-SRTP)`** with `1V/1A` media.
