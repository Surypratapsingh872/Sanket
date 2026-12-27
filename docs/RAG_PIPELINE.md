# MED-04 RAG Healthcare Guidance Pipeline

## Pipeline Stages (`backend/app/services/rag_service.py`)
1. **Curated Knowledge Base Ingestion**: Verified public health markdown guides under `backend/data/knowledge_base/` (`01_emergency_red_flags.md` .. `05_medication_and_telehealth_prep.md`) are hashed, chunked (`~550` chars), embedded with `sentence-transformers/all-MiniLM-L6-v2`, and stored in `rag_documents` + `rag_document_chunks`. Private patient records are never ingested.
2. **Query Normalization & Translation**: Non-English patient queries are translated to English via `speech_translation.translate_text_sync` when configured so vector similarity operates against English clinical chunks.
3. **Medical Safety Pre-Screening**:
   - **Emergency Red-Flag Triage**: Keywords indicating chest pain, severe dyspnea, stroke signs, unconsciousness, seizures, severe bleeding, or anaphylaxis return immediate `safety_flag="emergency"` instructions (Call 112 / 108 or visit ER).
   - **Clinical Boundary Enforcement**: Diagnostic, prescription, or dosage-modification requests return `safety_flag="clinical_boundary"`, instructing the patient to consult a licensed clinician.
4. **Vector Similarity Retrieval & Grounding**: Cosine similarity over normalized `all-MiniLM-L6-v2` embeddings retrieves top chunks. If the top score is below `MIN_RETRIEVAL_SCORE` (`0.30`), `retrieval_verified` is marked `false` and the assistant explicitly states it cannot verify the answer instead of hallucinating references.
5. **Grounded Synthesis**: Uses local extractive QA (`deepset/roberta-base-squad2`) or optional configured `OPENAI_API_KEY` (`LLM_PROVIDER=openai`) strictly bounded to retrieved chunks, returning full source metadata (`title`, `source_name`, `score`, `snippet`).
