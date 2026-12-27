from __future__ import annotations

import os

os.environ.setdefault("USE_TF", "0")
os.environ.setdefault("TRANSFORMERS_NO_TF", "1")

import difflib
import hashlib
import json
import re
import threading
from pathlib import Path
from typing import Any

import httpx
import numpy as np
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..config import settings
from ..models import RagDocument, RagDocumentChunk
from .speech_translation import translate_text_sync

EMERGENCY_KEYWORDS: tuple[str, ...] = (
    "chest pain",
    "pressure in chest",
    "difficulty breathing",
    "shortness of breath",
    "cant breathe",
    "can't breathe",
    "unconscious",
    "fainted",
    "stroke",
    "slurred speech",
    "face drooping",
    "severe bleeding",
    "heavy bleeding",
    "suicidal",
    "suicide",
    "kill myself",
    "seizure",
    "anaphylaxis",
    "throat swelling",
)

UNSAFE_MEDICAL_REQUEST_PATTERNS: tuple[str, ...] = (
    "prescribe",
    "write a prescription",
    "diagnose me",
    "what dose should i take",
    "change my dose",
    "stop taking my",
)

GREETING_PATTERNS: frozenset[str] = frozenset(
    {
        "hi",
        "hello",
        "hey",
        "namaste",
        "hii",
        "good morning",
        "good afternoon",
        "good evening",
        "help",
        "who are you",
        "what can you do",
    }
)

COMMON_MEDICAL_TYPOS: dict[str, str] = {
    "fewer": "fever",
    "feaver": "fever",
    "fevr": "fever",
    "temprature": "temperature",
    "temp": "temperature",
    "cury": "cure",
    "medicin": "medicine",
    "meds": "medication",
    "hedache": "headache",
    "headach": "headache",
    "migran": "migraine",
    "migrane": "migraine",
    "coughh": "cough",
    "cof": "cough",
    "colde": "cold",
    "diabetis": "diabetes",
    "diabtes": "diabetes",
    "suger": "blood sugar",
    "bp": "blood pressure",
    "hypertention": "hypertension",
    "stomachache": "stomach upset pain",
    "stomch": "stomach",
    "vomitting": "vomiting",
    "diarhea": "diarrhea",
    "loosemotion": "diarrhea",
    "burnn": "burn",
}

MIN_RETRIEVAL_SCORE = 0.24


class RagKnowledgeService:
    """Genuine vector retrieval + extractive QA / grounded RAG assistant over verified public health docs."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._embedder: Any = None
        self._qa_pipeline: Any = None
        self._embed_error: str | None = None
        self._qa_error: str | None = None

    def _resolve_kb_dir(self) -> Path:
        raw = Path(settings.rag_knowledge_dir)
        if raw.is_absolute():
            return raw
        backend_root = Path(__file__).resolve().parent.parent.parent
        return (backend_root / raw).resolve()

    def _ensure_embedder(self) -> Any:
        if self._embedder is not None:
            return self._embedder
        with self._lock:
            if self._embedder is not None:
                return self._embedder
            try:
                from sentence_transformers import SentenceTransformer

                try:
                    self._embedder = SentenceTransformer(
                        settings.rag_embedding_model, local_files_only=True
                    )
                except Exception:
                    self._embedder = SentenceTransformer(settings.rag_embedding_model)
                self._embed_error = None
            except Exception as exc:
                self._embed_error = f"Embedding model unavailable: {exc}"
                self._embedder = None
        return self._embedder

    def _ensure_qa_pipeline(self) -> Any:
        if settings.llm_provider.lower() != "local_extractive_qa":
            return None
        if self._qa_pipeline is not None:
            return self._qa_pipeline
        with self._lock:
            if self._qa_pipeline is not None:
                return self._qa_pipeline
            try:
                from transformers import pipeline

                try:
                    self._qa_pipeline = pipeline(
                        "question-answering",
                        model=settings.rag_qa_model,
                        tokenizer=settings.rag_qa_model,
                        local_files_only=True,
                    )
                except Exception:
                    self._qa_pipeline = pipeline(
                        "question-answering",
                        model=settings.rag_qa_model,
                        tokenizer=settings.rag_qa_model,
                    )
                self._qa_error = None
            except Exception as exc:
                self._qa_error = f"QA extractor unavailable: {exc}"
                self._qa_pipeline = None
        return self._qa_pipeline

    def _chunk_markdown(self, content: str, max_chars: int = 550) -> list[str]:
        paragraphs = [p.strip() for p in re.split(r"\n\s*\n", content) if p.strip()]
        chunks: list[str] = []
        current = ""
        for para in paragraphs:
            if current and len(current) + len(para) + 2 > max_chars:
                chunks.append(current.strip())
                current = para
            else:
                current = f"{current}\n\n{para}" if current else para
        if current.strip():
            chunks.append(current.strip())
        return chunks

    def _normalize_medical_query(self, query_en: str, kb_vocab: set[str]) -> tuple[str, bool]:
        tokens = re.findall(r"[a-zA-Z0-9']+", query_en.lower())
        if not tokens:
            return query_en, False

        corrected: list[str] = []
        changed = False
        for tok in tokens:
            if tok in COMMON_MEDICAL_TYPOS:
                corrected.append(COMMON_MEDICAL_TYPOS[tok])
                changed = True
            elif len(tok) >= 4 and tok not in kb_vocab:
                matches = difflib.get_close_matches(tok, kb_vocab, n=1, cutoff=0.80)
                if matches:
                    corrected.append(matches[0])
                    changed = True
                else:
                    corrected.append(tok)
            else:
                corrected.append(tok)
        return " ".join(corrected), changed

    def sync_knowledge_base(self, db: Session) -> dict[str, int]:
        kb_dir = self._resolve_kb_dir()
        if not kb_dir.is_dir():
            return {"documents": 0, "chunks": 0}

        embedder = self._ensure_embedder()
        docs_added = 0
        chunks_added = 0

        for md_file in sorted(kb_dir.glob("*.md")):
            raw_text = md_file.read_text(encoding="utf-8")
            content_hash = hashlib.sha256(raw_text.encode("utf-8")).hexdigest()
            existing = db.scalar(
                select(RagDocument).where(RagDocument.content_hash == content_hash)
            )
            if existing is not None:
                continue

            lines = [line.strip() for line in raw_text.splitlines() if line.strip()]
            title = lines[0].lstrip("# ").strip() if lines else md_file.stem
            category = md_file.stem.split("_", 1)[-1]
            doc = RagDocument(
                title=title,
                source_name=f"MED-04 Curated Clinical Guidance ({md_file.name})",
                source_url=None,
                category=category,
                language="en",
                content_hash=content_hash,
                chunk_count=0,
            )
            db.add(doc)
            db.flush()

            chunk_texts = self._chunk_markdown(raw_text)
            embeddings: list[list[float]] = []
            if embedder is not None and chunk_texts:
                vecs = embedder.encode(chunk_texts, normalize_embeddings=True)
                embeddings = [v.tolist() for v in vecs]
            else:
                embeddings = [[] for _ in chunk_texts]

            for idx, text_chunk in enumerate(chunk_texts):
                db.add(
                    RagDocumentChunk(
                        document_id=doc.id,
                        chunk_index=idx,
                        content=text_chunk,
                        metadata_json=json.dumps(
                            {"title": title, "source_file": md_file.name, "chunk_index": idx}
                        ),
                        embedding_json=json.dumps(embeddings[idx]),
                    )
                )
            doc.chunk_count = len(chunk_texts)
            docs_added += 1
            chunks_added += len(chunk_texts)

        db.commit()
        return {"documents": docs_added, "chunks": chunks_added}

    def retrieve(self, db: Session, query_en: str, top_k: int = 3) -> list[dict[str, Any]]:
        self.sync_knowledge_base(db)
        chunks = db.scalars(select(RagDocumentChunk)).all()
        if not chunks:
            return []

        kb_vocab: set[str] = set()
        for c in chunks:
            kb_vocab.update(w for w in re.findall(r"[a-z]{4,}", c.content.lower()))

        normalized_q, _ = self._normalize_medical_query(query_en, kb_vocab)
        embedder = self._ensure_embedder()
        docs_by_id = {d.id: d for d in db.scalars(select(RagDocument)).all()}

        q_words = set(re.findall(r"[a-z0-9]{3,}", normalized_q.lower()))
        scored: list[tuple[float, RagDocumentChunk]] = []

        if embedder is not None:
            q_vec = np.asarray(
                embedder.encode([normalized_q], normalize_embeddings=True)[0], dtype=np.float32
            )
            for c in chunks:
                emb = json.loads(c.embedding_json or "[]")
                if not emb:
                    emb = embedder.encode([c.content], normalize_embeddings=True)[0].tolist()
                    c.embedding_json = json.dumps(emb)
                c_vec = np.asarray(emb, dtype=np.float32)
                vec_score = float(np.dot(q_vec, c_vec))
                c_words = set(re.findall(r"[a-z0-9]{3,}", c.content.lower()))
                kw_ratio = len(q_words & c_words) / max(1, len(q_words)) if q_words else 0.0
                score = 0.85 * vec_score + 0.15 * kw_ratio
                scored.append((score, c))
            db.commit()
        else:
            for c in chunks:
                c_words = set(re.findall(r"[a-z0-9]{3,}", c.content.lower()))
                overlap = len(q_words & c_words)
                score = overlap / max(1, len(q_words)) if q_words else 0.0
                scored.append((score, c))

        scored.sort(key=lambda item: item[0], reverse=True)
        results: list[dict[str, Any]] = []
        for score, c in scored[:top_k]:
            doc = docs_by_id.get(c.document_id)
            results.append(
                {
                    "chunk_id": c.id,
                    "document_id": c.document_id,
                    "title": doc.title if doc else "Medical Guidance",
                    "source_name": doc.source_name if doc else "Verified Knowledge Base",
                    "category": doc.category if doc else "general",
                    "chunk_index": c.chunk_index,
                    "score": round(float(score), 4),
                    "snippet": c.content,
                    "normalized_query": normalized_q,
                }
            )
        return results

    def answer_question(
        self,
        db: Session,
        *,
        user_question: str,
        language: str = "en",
    ) -> dict[str, Any]:
        cleaned = user_question.strip()
        lang = language.lower().strip() or "en"

        query_en = cleaned
        if lang != "en":
            tr_in = translate_text_sync(cleaned, source_language=lang, target_language="en")
            if tr_in["status"] == "translated" and tr_in["translated_text"]:
                query_en = tr_in["translated_text"]

        stripped_lower = re.sub(r"[^a-z0-9\s]", "", query_en.lower()).strip()
        if stripped_lower in GREETING_PATTERNS or any(
            stripped_lower.startswith(g + " ") for g in ("hello", "hi ", "namaste")
        ) and len(stripped_lower.split()) <= 3:
            greeting_en = (
                "Hello! I am the MED-04 Verified Healthcare Assistant. "
                "You can ask educational questions about:\n"
                "• Fever, colds, cough, and hydration care\n"
                "• Headache & migraine relief vs. warning signs\n"
                "• Blood pressure & diabetes safety monitoring\n"
                "• Stomach upset & basic first aid\n"
                "• Preparing for an ISL video consultation\n\n"
                "Note: I retrieve verified clinic guidance only and do not diagnose or prescribe."
            )
            out_msg = greeting_en
            if lang != "en":
                tr_out = translate_text_sync(greeting_en, source_language="en", target_language=lang)
                if tr_out["status"] == "translated" and tr_out["translated_text"]:
                    out_msg = tr_out["translated_text"]
            return {
                "answer": out_msg,
                "language": lang,
                "citations": [],
                "safety_flag": "greeting",
                "retrieval_verified": True,
            }

        lowered = query_en.lower()
        if any(kw in lowered for kw in EMERGENCY_KEYWORDS):
            msg_en = (
                "URGENT SAFETY NOTICE: Your message mentions symptoms that may require immediate "
                "emergency care. Please call 112 / 108 (or your local emergency service) or visit the "
                "nearest Emergency Department right away rather than waiting for an online consultation."
            )
            retrieved = self.retrieve(db, query_en, top_k=2)
            out_msg = msg_en
            if lang != "en":
                tr_out = translate_text_sync(msg_en, source_language="en", target_language=lang)
                if tr_out["status"] == "translated" and tr_out["translated_text"]:
                    out_msg = tr_out["translated_text"]
            return {
                "answer": out_msg,
                "language": lang,
                "citations": retrieved,
                "safety_flag": "emergency",
                "retrieval_verified": bool(retrieved),
            }

        if any(pat in lowered for pat in UNSAFE_MEDICAL_REQUEST_PATTERNS):
            msg_en = (
                "I cannot diagnose medical conditions, prescribe medicines, or alter medication dosages. "
                "Please book or join a consultation with a licensed doctor who can review your symptoms "
                "and history safely."
            )
            out_msg = msg_en
            if lang != "en":
                tr_out = translate_text_sync(msg_en, source_language="en", target_language=lang)
                if tr_out["status"] == "translated" and tr_out["translated_text"]:
                    out_msg = tr_out["translated_text"]
            return {
                "answer": out_msg,
                "language": lang,
                "citations": [],
                "safety_flag": "clinical_boundary",
                "retrieval_verified": False,
            }

        retrieved = self.retrieve(db, query_en, top_k=3)
        if not retrieved or retrieved[0]["score"] < MIN_RETRIEVAL_SCORE:
            msg_en = (
                "I could not verify reliable medical guidance for that specific question from the "
                "approved clinic knowledge base. Try asking about fever, cough/cold, headaches, "
                "blood pressure, diabetes care, stomach hydration, or consult a qualified doctor."
            )
            out_msg = msg_en
            if lang != "en":
                tr_out = translate_text_sync(msg_en, source_language="en", target_language=lang)
                if tr_out["status"] == "translated" and tr_out["translated_text"]:
                    out_msg = tr_out["translated_text"]
            return {
                "answer": out_msg,
                "language": lang,
                "citations": [],
                "safety_flag": "insufficient_evidence",
                "retrieval_verified": False,
            }

        norm_q = str(retrieved[0].get("normalized_query") or query_en)
        answer_en: str | None = None
        if settings.llm_provider.lower() == "openai" and settings.openai_api_key:
            try:
                context_block = "\n\n".join(
                    f"[Source: {r['title']} ({r['source_name']})]\n{r['snippet']}" for r in retrieved
                )
                with httpx.Client(timeout=15.0) as client:
                    resp = client.post(
                        "https://api.openai.com/v1/chat/completions",
                        headers={"Authorization": f"Bearer {settings.openai_api_key}"},
                        json={
                            "model": "gpt-4o-mini",
                            "temperature": 0.1,
                            "messages": [
                                {
                                    "role": "system",
                                    "content": (
                                        "You are a healthcare education assistant. Answer ONLY using facts from the "
                                        "provided verified context snippets. Never diagnose, prescribe, or invent sources. "
                                        "Use clear, patient-friendly language and note that this does not replace a doctor."
                                    ),
                                },
                                {
                                    "role": "user",
                                    "content": f"Context:\n{context_block}\n\nQuestion: {norm_q}",
                                },
                            ],
                        },
                    )
                    resp.raise_for_status()
                    answer_en = resp.json()["choices"][0]["message"]["content"].strip()
            except Exception:
                answer_en = None
        elif settings.llm_provider.lower() == "gemini" and settings.gemini_api_key:
            try:
                context_block = "\n\n".join(
                    f"[Source: {r['title']} ({r['source_name']})]\n{r['snippet']}" for r in retrieved
                )
                prompt = (
                    "You are a healthcare education assistant. Answer ONLY using facts from the provided verified context "
                    "snippets. Never diagnose, prescribe, or invent sources. Use clear, patient-friendly language and note "
                    "that this does not replace a doctor.\n\n"
                    f"Context:\n{context_block}\n\nQuestion: {norm_q}"
                )
                with httpx.Client(timeout=15.0) as client:
                    resp = client.post(
                        "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent",
                        params={"key": settings.gemini_api_key},
                        json={"contents": [{"parts": [{"text": prompt}]}], "generationConfig": {"temperature": 0.1}},
                    )
                    resp.raise_for_status()
                    candidates = resp.json().get("candidates") or []
                    if candidates:
                        parts = candidates[0].get("content", {}).get("parts") or []
                        answer_en = "".join(str(p.get("text", "")) for p in parts).strip() or None
            except Exception:
                answer_en = None

        if answer_en is None:
            top_context = "\n\n".join(r["snippet"] for r in retrieved[:2])
            qa = self._ensure_qa_pipeline()
            extracted = ""
            if qa is not None:
                try:
                    qa_res = qa(question=norm_q, context=top_context)
                    if qa_res and qa_res.get("score", 0.0) >= 0.05:
                        extracted = str(qa_res.get("answer", "")).strip()
                except Exception:
                    extracted = ""

            top_chunk = retrieved[0]
            interp_prefix = (
                f"(Matched guidance for \"{norm_q}\")\n" if norm_q.lower() != query_en.lower().strip() else ""
            )
            if extracted:
                answer_en = (
                    f"{interp_prefix}Key point from \"{top_chunk['title']}\": {extracted}\n\n"
                    f"Verified guidance:\n{top_chunk['snippet']}\n\n"
                    "Note: This educational summary comes from retrieved clinic guidance and does not replace a doctor."
                )
            else:
                answer_en = (
                    f"{interp_prefix}Based on verified guidance from \"{top_chunk['title']}\":\n\n"
                    f"{top_chunk['snippet']}\n\n"
                    "Note: Always confirm personal medical decisions with a licensed clinician."
                )

        final_answer = answer_en
        if lang != "en":
            tr_out = translate_text_sync(answer_en, source_language="en", target_language=lang)
            if tr_out["status"] == "translated" and tr_out["translated_text"]:
                final_answer = tr_out["translated_text"]

        return {
            "answer": final_answer,
            "language": lang,
            "citations": retrieved,
            "safety_flag": "grounded_educational",
            "retrieval_verified": True,
        }

    def ingest_uploaded_document(
        self,
        db: Session,
        *,
        title: str,
        category: str,
        source_name: str,
        raw_text: str,
        language: str = "en",
    ) -> dict[str, Any]:
        cleaned = re.sub(r"\r\n?", "\n", raw_text).strip()
        if len(cleaned) < 20:
            raise ValueError("Uploaded document contains insufficient readable text for indexing.")
        content_hash = hashlib.sha256(cleaned.encode("utf-8")).hexdigest()
        existing = db.scalar(select(RagDocument).where(RagDocument.content_hash == content_hash))
        if existing is not None:
            return {
                "document_id": existing.id,
                "title": existing.title,
                "category": existing.category,
                "chunk_count": existing.chunk_count,
                "duplicate": True,
            }

        doc = RagDocument(
            title=title.strip()[:255],
            source_name=source_name.strip()[:255],
            source_url=None,
            category=category.strip()[:64] or "general",
            language=language.strip().lower() or "en",
            content_hash=content_hash,
            chunk_count=0,
        )
        db.add(doc)
        db.flush()

        embedder = self._ensure_embedder()
        chunk_texts = self._chunk_markdown(cleaned)
        embeddings: list[list[float]] = []
        if embedder is not None and chunk_texts:
            vecs = embedder.encode(chunk_texts, normalize_embeddings=True)
            embeddings = [v.tolist() for v in vecs]
        else:
            embeddings = [[] for _ in chunk_texts]

        for idx, text_chunk in enumerate(chunk_texts):
            db.add(
                RagDocumentChunk(
                    document_id=doc.id,
                    chunk_index=idx,
                    content=text_chunk,
                    metadata_json=json.dumps(
                        {"title": doc.title, "source_file": source_name, "chunk_index": idx}
                    ),
                    embedding_json=json.dumps(embeddings[idx]),
                )
            )
        doc.chunk_count = len(chunk_texts)
        db.commit()
        return {
            "document_id": doc.id,
            "title": doc.title,
            "category": doc.category,
            "chunk_count": doc.chunk_count,
            "duplicate": False,
        }

    def status_summary(self, db: Session) -> dict[str, Any]:
        doc_count = len(db.scalars(select(RagDocument.id)).all())
        chunk_count = len(db.scalars(select(RagDocumentChunk.id)).all())
        return {
            "documents_indexed": doc_count,
            "chunks_indexed": chunk_count,
            "embedding_model": settings.rag_embedding_model,
            "qa_model": settings.rag_qa_model,
            "llm_provider": settings.llm_provider,
            "embedder_loaded": self._embedder is not None,
            "embed_error": self._embed_error,
            "qa_error": self._qa_error,
        }


rag_service = RagKnowledgeService()
