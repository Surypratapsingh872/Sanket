# SanketCare — Frontend Optimization Report

**Date:** 2026-12-19

## 1. Bundle Size — Before vs After (Actual `tsc -b && vite build` Output)

| Metric | Before (Monolithic) | After (Lazy Routes + `manualChunks` + Cleanup) | Delta |
| --- | --- | --- | --- |
| **Modules transformed** | `2419` | `2416` | `-3` modules |
| **Initial entry JS (`index.js`)** | `1,722.14 kB` (`469.80 kB` gzip) | **`242.85 kB` (`75.99 kB` gzip)** | **`-85.9%` raw / `-83.8%` gzip** |
| **CSS bundle (`index.css`)** | `56.55 kB` (`10.27 kB` gzip) | **`53.62 kB` (`9.94 kB` gzip)** | **`-5.2%`** |
| **Landing route chunk** | bundled in entry | `3.41 kB` (`1.28 kB` gzip) | Lazy loaded |
| **Login route chunk** | bundled in entry | `12.74 kB` (`3.47 kB` gzip) | Lazy loaded |
| **Patient Portal chunk** | bundled in entry | `146.74 kB` (`37.92 kB` gzip) | Lazy loaded |
| **Doctor Portal chunk** | bundled in entry | `219.17 kB` (`66.72 kB` gzip) | Lazy loaded |
| **Consultation Workspace chunk** | bundled in entry | `102.74 kB` (`29.94 kB` gzip) | Lazy loaded |
| **Three.js vendor chunk** | bundled in entry | `594.50 kB` (`148.65 kB` gzip) | Only loaded on avatar/call routes |

## 2. Runtime, Network & Lifecycle Optimizations
1. **Reduced aggressive polling via WebSocket invalidation:** `NotificationBell.tsx` now pushes invalidation for `notifications`, `doctor-consultations`, `patient-consultations`, `my-consultations`, `consultation-detail`, and `verified-doctors`, allowing fallback polling intervals to drop (`IncomingCallBanner`: `5s -> 15s`, `doctor-consultations` & `my-consultations`: `8s -> 20s`).
2. **WebSocket reconnect backoff & cleanup:** Added bounded exponential backoff (`2s -> 15s`, max `6` attempts) and explicit handler/timer cleanup to `NotificationBell.tsx` and `useWebRTC.ts`.
3. **WebRTC resource safety:** Debounced `iceConnectionState === 'disconnected'` (`2.5s`) before ICE restart, added polite rollback on renegotiation glare, stopped temporary streams on `switchCamera` failure, and released all timers/listeners/tracks on unmount and hangup.
4. **Dead code elimination:** Removed 11 verified unreferenced legacy files (`App.css`, Vite starter assets, unused landing illustrations, `SectionHeading.tsx`, `PatientDashboardShellPage.tsx`, `StagePendingPage.tsx`, `PatientProfileCard.tsx`).
5. **Resilience:** Added route-level `ErrorBoundary.tsx` wrapping `<Suspense><Routes>`.

## 3. Verification (`task-3048`)
- `npm run lint` (`eslint .`): **PASSED** (`0` errors, `0` warnings)
- `npx vitest run`: **PASSED** (`26 passed (26)`, `6.88s`)
- `npm run build` (`tsc -b && vite build`): **PASSED** (`2416` modules, `11.03s`)
