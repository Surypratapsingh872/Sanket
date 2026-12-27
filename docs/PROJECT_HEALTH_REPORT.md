# SanketCare — Project Health Report

**Generated:** 2026-12-19  
**Repository:** `c:/Users/HP/Downloads/med04/med04`

## 1. Executive Summary
- **Total Features Inventoried:** `38`
  - **WORKING (verified end-to-end / automated):** `26`
  - **PARTIALLY WORKING:** `3`
  - **BROKEN (remaining open):** `0` *(`7` genuine bugs were discovered and auto-fixed during this audit)*
  - **MISSING:** `1` (dedicated Admin Portal UI; admin API exists)
  - **BLOCKED:** `4` (HTTPS tunnel CLI, Windows Firewall rules, labeled clinical ISL dataset, Lab OCR provider)
  - **NOT TESTED:** `4` (physical Laptop B call, TURN NAT relay, live human ISL/speech WER, external LLM keys)

## 2. Database & Contract Health
- **SQLite Integrity (`backend/data/med04.db`):** `PRAGMA integrity_check = ok`, `PRAGMA foreign_key_check = []`.
- **Schema Sync:** `28` DB tables vs `27` ORM tables (`extra: ['alembic_version']`, `missing tables: []`, `missing columns: {}`).
- **API & WebSocket Contract:** `77` unique frontend `/api` and `/ws` calls checked against `107` auto-discovered backend routes → **`0` unmatched endpoints**.
- **Security Scan (`src/`):** `0` `dangerouslySetInnerHTML`, `0` `eval()`, `0` plaintext demo passwords, `0` remaining `innerHTML =` (fixed in `Isl3DAvatarCanvas.tsx`).

## 3. Core Subsystem Status
- **Backend Automated Tests (`pytest`):** **PASSED** (`57 passed, 0 failed` in `118.45s`, `task-3086`).
- **Frontend Regression (`eslint`, `vitest`, `vite build`):** Re-verified after Three.js disposal fix (`task-3104`).
- **WebRTC Calling (`Test A`, `task-3009`):** **PASSED** (`9/9` steps across two isolated headless Chromium sessions via single-origin Vite HTTP+WS proxy, `RUNTIME_ERRORS=0`).
- **ISLiM Pipeline (`Test 3` + `Test 4`, `task-3068`):** **PASSED** (MediaPipe Holistic `pose=33, lh=21, rh=21, face=468` → `isl_adapter` → `TemporalConv1D` → `TransformerEncoder` → `T5-Small` decoder → `'what does he do'` on CPU in `327.99 ms`).
- **Physical Two-Laptop Call:** **NOT TESTED** (blocked on installing `cloudflared` / HTTPS setup and physical Laptop B access).

See [FEATURE_STATUS_MATRIX.md](FEATURE_STATUS_MATRIX.md), [BUGS_AND_ROOT_CAUSES.md](BUGS_AND_ROOT_CAUSES.md), [AUTO_FIX_LOG.md](AUTO_FIX_LOG.md), [END_TO_END_TEST_REPORT.md](END_TO_END_TEST_REPORT.md), and [REMAINING_BLOCKERS.md](REMAINING_BLOCKERS.md).
