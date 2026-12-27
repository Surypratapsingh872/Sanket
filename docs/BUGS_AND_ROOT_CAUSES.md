# SanketCare — Bugs & Root Causes Log

All `7` genuine bugs identified during the autonomous audit were fixed and verified (`0` open broken bugs remaining):

| ID | Bug | Root Cause | Fix | Affected Files |
| --- | --- | --- | --- | --- |
| **B-01** | `CALL NOW` & `BOOK AND START CONSULTATION` did not open the call room | `onSuccess` showed a banner on `/patient` instead of navigating to `/consultation/{id}` | Call `navigate('/consultation/' + id)` immediately on success | `src/components/patient/PatientAppointmentsPanel.tsx` |
| **B-02** | Alternate Vite dev ports bypassed proxy and caused `401` against `:8000` | `resolveApiBaseUrl()` only used `window.location.origin` for `https:`, `5173`, and `4173` | Also use `origin` whenever `import.meta.env.DEV` is true | `src/services/apiClient.ts` |
| **B-03** | Demo doctor session wiped on transient network errors | `AuthContext` called `clearDevDoctorSession()` inside bare `catch` | Only clear when `err instanceof ApiError && (err.status === 401 || err.status === 403)` | `src/context/AuthContext.tsx` |
| **B-04** | Clicking `Navbar` `Sign Out` left doctors `ONLINE` for `90s` | `Navbar` called `AuthContext.signOut()`, bypassing `DoctorDashboardShellPage`'s offline heartbeat | Send `heartbeat('offline')` inside `AuthContext.signOut()` when `profile?.role === 'doctor'` | `src/context/AuthContext.tsx` |
| **B-05** | Accepting a call marked doctor `offline` during route transition | `useDoctorPresence` unmount cleanup fired `markOfflineKeepalive()` on SPA navigation | Trigger offline keepalive only on `beforeunload`, `pagehide`, and explicit `Sign Out` | `src/hooks/useDoctorPresence.ts` |
| **B-06** | `DEMO / TEST DOCTOR` displayed `Verified` badge alongside test label | Hardcoded `<BadgeCheck /> Verified` rendered unconditionally for all doctors | Conditionally render `DEMO / TEST DOCTOR`, `Verified`, or `Verification Pending` | `src/components/patient/PatientAppointmentsPanel.tsx` |
| **B-07** | Three.js canvas used `innerHTML = ''` and leaked geometries/materials on unmount | Missing `.dispose()` traversal + `forceContextLoss()` in cleanup | Replaced with `container.replaceChildren()` and added full mesh geometry/material disposal | `src/components/consultation/Isl3DAvatarCanvas.tsx` |
