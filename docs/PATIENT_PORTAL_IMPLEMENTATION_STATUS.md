# MED-04 Patient Portal Implementation Status

**Last Updated**: 2026-12-18 (All Patient Portal Repairs Implemented & Verified)

| Area | Pre-Repair Baseline | Target State After Repair |
| :--- | :--- | :--- |
| Backend `/health`, `/health/ready`, `/health/live` & Non-blocking Startup | Only `/health`; sync preload blocked port binding; hardcoded `127.0.0.1` | Completed & Tested |
| Dynamic LAN-Safe Frontend API Client + Global Connectivity Indicator | Hardcoded `127.0.0.1:8000`; generic `"Backend Offline"` | Completed & Tested |
| Complete Patient Health Profile (`gender`, `blood_group`, `height_cm`, `weight_kg`, photo) | Fields & photo upload missing | Completed & Tested |
| Admin-Verified Doctor Discovery (`GET /api/doctors/verified`) | Unverified default `True`; no `/verified` endpoint or filters | Completed & Tested |
| Appointment Booking (`consultation_mode`, status tabs, verified guard) | Mode & verified-only check missing | Completed & Tested |
| Medical Records (PDF/image upload, categories, private download/delete, OCR status) | Missing entity & UI | Completed & Tested |
| Patient Query System (text, voice rec, audio/doc/image upload, STT edit) | Mic-only audio/video rec & text; no docs/images/transcript review | Completed & Tested |
| Prescriptions Section | Embedded card only; lacked dedicated section & retry controls | Completed & Tested |
| QR Health Identity & Doctor Scanner States | Lacked expiry countdown & explicit structured state alerts | Completed & Tested |
| AI Health Assistant / RAG Chatbot (Embeddings, Local QA / OpenAI / Gemini) | Missing Gemini branch & startup health status visibility | Completed & Tested |
| ISL Camera + Real Temporal ISLiM Recognition in Patient Portal | Pre-Flight tab hardcoded `recognitionState = 'not_connected'` | Completed & Tested |
| Two-Way Video Call + Incoming Call Accept/Reject Flow | Direct room join only; no incoming call invite/accept/reject | Completed & Verified via 2-Browser Chrome WebRTC E2E |
| Doctor Onboarding, Verification, Live TTL Presence & Full Doctor Portal | Missing onboarding form, `approved` workflow, TTL presence, KPIs, Patient workspace, & Rx panel | Completed & Verified (`48/48` pytest, `22/22` vitest) |
| Clinical RAG Knowledge Base Upload (`POST /api/rag/documents`) | Static pre-seeded guides only | Completed & Verified (chunked/embedded/cited E2E) |
