# SanketCare — End-to-End Test Report

**Updated:** 2026-12-19

| Test Suite | Command / Method | Result | Key Metrics |
| --- | --- | --- | --- |
| **Full Backend Suite** | `pytest -v` (`task-3086`) | **PASSED** | `57 passed, 0 failed` (`118.45s`) |
| **DB Integrity & Schema Sync** | `autonomous_audit.py` (`task-3085`) | **PASSED** | `integrity_check=ok`, `fk_check=[]`, `28` DB / `27` ORM tables, `0` missing cols |
| **FE↔BE Route Contract** | `route_contract_audit.py` (`task-3103`) | **PASSED** | `107` backend routes, `77` unique FE calls, **`0` unmatched** |
| **Test A — Two-Browser `CALL NOW` + WebRTC** | `verify_call_now_webrtc_e2e.py` (`task-3009`) | **PASSED** | `9/9` steps via Vite proxy, `Connected (DTLS-SRTP)` `1V/1A` both ways, `RUNTIME_ERRORS=0`, Doctor `OFFLINE` on `Navbar` Sign Out |
| **Test B / Test 3 — MediaPipe Holistic** | `MediaPipeHolisticSession.process_bgr_frame` (`task-3068`) | **PASSED** | 1-hand (`258.8 ms` cold): `pose=33, lh=0, rh=21, face=468`; 2-hand (`72.0 ms`): `pose=33, lh=21, rh=21, face=468` |
| **Test 4 — Staged ISLiM Forward Pass** | `ISLiMService` (`task-3068`) | **PASSED** | `strict=True`, `TemporalConv1D` `(1,256,128)` → `Transformer` `4` layers `(1,128,512)` → `T5-Small` `'what does he do'` (`327.99 ms` CPU) |
| **Test 6 — Whisper STT & Avatar Fallback** | `local_whisper_service` + `avatar_service` (`task-3056`) | **PASSED** | `openai/whisper-tiny` (`37.76M`), `1,148.8 ms` load, `725.4 ms` 1s WAV infer; avatar `validated_sign_count=0`, honest fallback |
| **Frontend Regression** | `eslint`, `vitest`, `tsc -b && vite build` (`task-3104`) | **PASSED** | `0` lint errors/warnings, `26/26` vitest (`9.89s`), `2416` modules (`9.76s`), `index.js` `242.85 kB` (`75.99 kB` gzip) |
| **Physical Two-Laptop Call** | Laptop A ↔ Laptop B | **NOT TESTED** | Automated Chromium E2E ran on Laptop A only |
| **Human Clinical ISL WER / Live Speech** | Real signing & voice | **NOT TESTED** | Synthetic tone / static test portraits only |
