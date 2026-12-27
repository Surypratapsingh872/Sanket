# SanketCare — Autonomous Fix Log

Chronological log of verified fixes applied in this audit cycle:

1. **Vite HTTPS/WSS single-origin proxy** (`vite.config.ts`, `backend/app/config.py`): Enabled `allowedHosts: true`, proxied `/api`, `/health`, and `/ws` (`ws: true`) to `VITE_PROXY_TARGET || http://127.0.0.1:8000`, and added `trycloudflare.com` / `ngrok-free.app` regex origins.
2. **WebRTC hardening** (`src/hooks/useWebRTC.ts`, `src/pages/ConsultationShellPage.tsx`): Polite rollback on offer glare, `2.5s` debounced ICE restart, `iceFailed` handling, exponential WS reconnect backoff, `switchCamera` cleanup, truthful `Connected (DTLS-SRTP)` badge + `ICE`/`TURN` state display.
3. **Presence & WS invalidation fixes** (`src/hooks/useDoctorPresence.ts`, `src/context/AuthContext.tsx`, `src/components/common/NotificationBell.tsx`, `src/components/patient/IncomingCallBanner.tsx`): Fixed `B-03`, `B-04`, `B-05`; reduced polling (`5s->15s`, `8s->20s`) with instant WS query invalidation.
4. **Instant calling navigation & honest badge** (`src/components/patient/PatientAppointmentsPanel.tsx`): Fixed `B-01` and `B-06`.
5. **Proxy resolution on all dev ports** (`src/services/apiClient.ts`): Fixed `B-02` and renamed remaining `MediLink` errors to `SanketCare`.
6. **Blue-White SaaS UI redesign, cleanup & ErrorBoundary** (`src/index.css`, `src/components/brand/Logo.tsx`, `src/pages/LandingPage.tsx`, `src/components/layout/{Navbar,Footer}.tsx`, `src/pages/{DoctorDashboardShellPage,PatientDashboardPage}.tsx`, `src/components/patient/PatientOverviewPanel.tsx`, `src/components/common/ErrorBoundary.tsx`, `src/App.tsx`): Split `Video Consultations` / `Incoming Calls` in Doctor nav, removed 11 dead files, removed duplicate Patient welcome header, added lazy route splitting (`-85.9%` initial JS).
7. **Credential hygiene** (`docs/DEMO_ACCOUNTS.md`): Removed plaintext dev passwords from documentation (`0` leaks verified).
8. **Three.js WebGL leak & `innerHTML` cleanup** (`src/components/consultation/Isl3DAvatarCanvas.tsx`): Fixed `B-07`.
