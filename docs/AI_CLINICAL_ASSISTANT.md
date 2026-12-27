# SanketCare / MED-04 AI Clinical Assistant

## 1. Architecture & Safety Rules
Implemented in `backend/app/services/clinical_assistant.py`, `backend/app/routers/clinical_ai.py`, and `src/components/doctor/DoctorAiAssistantPanel.tsx`.

- **Decision-Support Only:** Clearly labeled as AI-assisted clinical decision support — never autonomously diagnoses patients or publishes prescriptions.
- **Four Strictly Separated Output Buckets:**
  1. `patient_reported`: Verbatim complaint, extracted symptoms, durations, severities, and preserved negations (e.g., `"no fever"`).
  2. `extracted_document_info`: Count/titles of consented patient medical records and attachments with honest `ocr_status` (`not_configured` when `OCR_PROVIDER=none` — zero fabricated lab values).
  3. `ai_interpretation`: Structured clinician summary, urgent red-flag alerts (chest pain, breathing difficulty, neurological emergency, bleeding, high fever), suggested follow-up questions, suggested investigations, and draft care plan.
  4. `missing_or_uncertain_info`: Explicitly highlights unrecorded allergies, DOB/age, weight, medications, missing consent, or missing duration/severity.

## 2. Configured Providers
- **Default (`local_clinical_extractor`):** Deterministic grounded entity extraction + local `all-MiniLM-L6-v2` RAG reference retrieval (requires zero paid API keys; transparently reports that external LLM keys are absent).
- **Optional External LLMs:** Configure `LLM_PROVIDER=openai` (`OPENAI_API_KEY`) or `LLM_PROVIDER=gemini` (`GEMINI_API_KEY`) inside `backend/.env` for LLM-assisted narratives and differential considerations.

## 3. Security & Authorization
- Every call to `POST /api/queries/{query_id}/ai-analyze`, `GET /api/queries/{query_id}/ai-analysis`, and `POST /api/doctor-assistant/chat` checks `require_doctor` role, query ownership (`doctor_id`), and `doctor_can_access_patient_data()` consent gating.
- Cross-doctor access returns `HTTP 403`.
