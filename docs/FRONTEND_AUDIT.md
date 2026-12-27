# SanketCare — Frontend Audit

**Audit Date:** 2026-12-19  
**Scope:** Full React + TypeScript + Vite frontend in `c:/Users/HP/Downloads/med04/med04/src`

## 1. Architecture & Routing Inspected
- Entry & layout: `main.tsx`, `App.tsx`, `layouts/PublicLayout.tsx`, `Navbar.tsx`, `Footer.tsx`, `Brand/Logo.tsx`.
- Pages: `LandingPage`, `LoginPage`, `ForgotPasswordPage`, `ResetPasswordPage`, `PatientDashboardPage`, `DoctorDashboardShellPage`, `ConsultationShellPage`, `NotFoundPage`.
- Real-time hooks & API: `apiClient.ts`, `authService.ts`, `AuthContext.tsx`, `devSession.ts`, `useWebRTC.ts`, `useDoctorPresence.ts`, `useIslRecognition.ts`, `useLandmarkStream.ts`, `useWebcam.ts`, `NotificationBell.tsx`, `IncomingCallBanner.tsx`.

## 2. Issues Identified & Resolved
1. **Triple-duplicate welcome header on Patient Overview:** `PatientDashboardPage` sticky header + `PatientProfileCard` + `PatientOverviewPanel` gradient hero repeated user name, language, and Sign Out. Removed `PatientProfileCard` from `Overview` and flattened `PatientOverviewPanel` to a white/light-blue Quick Actions bar + **4 real backend KPIs** (`Online Doctors`, `Upcoming Appointments`, `Active Queries`, `Prescriptions`).
2. **Stale promotional Landing Page & dead `#` anchors:** Trimmed verbose 499-line marketing page (`bg-gradient-to-b`, `"Planned Integration"` copy) down to a crisp Blue + White SaaS landing page with direct `Patient Login` & `Doctor Login` actions; updated `Navbar` & `Footer` links to match live routes only.
3. **11 verified unreferenced legacy files removed:**
   - `src/App.css`, `src/assets/hero.png`, `src/assets/react.svg`, `src/assets/vite.svg`
   - `src/components/illustrations/{AccessibilityIllustration,FeatureIllustrations,HeroTelehealthIllustration}.tsx`
   - `src/components/ui/SectionHeading.tsx` (+ export removed from `ui/index.ts`)
   - `src/pages/{PatientDashboardShellPage,StagePendingPage}.tsx`
   - `src/components/patient/PatientProfileCard.tsx`
4. **Missing route-level error recovery:** Added `src/components/common/ErrorBoundary.tsx` wrapping `<Suspense><Routes>` in `App.tsx`.
5. **Doctor Portal call navigation visibility:** Separated `Video Consultations` (blue active count) and `Incoming Calls` (emerald ringing badge) in `DoctorDashboardShellPage.tsx`'s left sidebar.
6. **Honest demo badge labelling:** `PatientAppointmentsPanel.tsx` now distinguishes `DEMO / TEST DOCTOR`, `Verified`, and `Verification Pending` (no longer showing `Verified` next to demo accounts).
7. **Theme standardization:** Updated `src/index.css` `@theme` tokens to crisp White + Medical Blue (`#2563eb` primary, `#eff6ff` / `#dbeafe` secondary surfaces, `#0f172a` readable slate typography).
8. **Remaining stale label cleanup:** Replaced remaining `MediLink` error text in `apiClient.ts` and `MED-04` JSDoc in `LoginPage.tsx` with `SanketCare`. (Backend database filenames and internal test identifiers intentionally preserved to avoid breaking existing APIs/tests.)

## 3. Remaining Non-Blocking Notes
- `three-vendor` chunk (`594.50 kB`, `148.65 kB` gzip) is loaded only when opening consultation/avatar routes; Vite still warns on chunks >`500 kB`.
- `PatientAppointmentsPanel.tsx` (`44 kB`), `ConsultationShellPage.tsx` (`39 kB`), and `DoctorDashboardShellPage.tsx` (`39 kB`) are functional and clean; further splitting into sub-components can be done later if needed.
