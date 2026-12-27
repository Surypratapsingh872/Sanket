from __future__ import annotations

import asyncio
import json
import re
import zlib
from typing import Any

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from sqlalchemy import asc, desc, select
from sqlalchemy.orm import Session

from ..auth import AuthenticatedUser, get_current_user
from ..config import settings
from ..db import get_db
from ..models import ChatbotConversation, ChatbotMessage, utc_now
from ..schemas_api import RagChatRequest
from ..services.rag_service import rag_service

router = APIRouter(prefix="/api/rag", tags=["rag-assistant"])


@router.get("/status")
def rag_status(
    _user: AuthenticatedUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    if rag_service.status_summary(db)["documents_indexed"] == 0:
        rag_service.sync_knowledge_base(db)
    return rag_service.status_summary(db)


@router.post("/sync")
def sync_rag_documents(
    _user: AuthenticatedUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, int]:
    return rag_service.sync_knowledge_base(db)


@router.get("/documents")
def list_rag_documents(
    _user: AuthenticatedUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    from ..models import RagDocument

    rag_service.sync_knowledge_base(db)
    docs = db.scalars(select(RagDocument).order_by(desc(RagDocument.created_at))).all()
    return [
        {
            "id": d.id,
            "title": d.title,
            "source_name": d.source_name,
            "category": d.category,
            "language": d.language,
            "chunk_count": d.chunk_count,
            "created_at": d.created_at.isoformat(),
        }
        for d in docs
    ]


def _extract_pdf_text(raw_bytes: bytes) -> str:
    """Extract readable text from PDF via pypdf if available, else compressed/literal streams."""
    try:
        import io
        import pypdf  # type: ignore[import-not-found]

        reader = pypdf.PdfReader(io.BytesIO(raw_bytes))
        return "\n\n".join(page.extract_text() or "" for page in reader.pages).strip()
    except ImportError:
        pass

    chunks: list[str] = []
    # Scan uncompressed literal text or zlib-compressed streams for readable Tj/TJ strings
    stream_blobs = [raw_bytes]
    for m in re.finditer(rb"stream\r?\n(.*?)\r?\nendstream", raw_bytes, flags=re.S):
        try:
            stream_blobs.append(zlib.decompress(m.group(1)))
        except Exception:
            stream_blobs.append(m.group(1))
    for blob in stream_blobs:
        for text_match in re.finditer(rb"\(([^\(\)\\]{3,})\)", blob):
            decoded = text_match.group(1).decode("latin-1", errors="ignore")
            if sum(ch.isalpha() or ch.isspace() for ch in decoded) >= len(decoded) * 0.6:
                chunks.append(decoded)
    return " ".join(chunks).strip()


@router.post("/documents", status_code=201)
async def upload_rag_document(
    title: str = Form(..., min_length=2, max_length=200),
    category: str = Form(default="clinical_guide", max_length=64),
    language: str = Form(default="en", max_length=16),
    file: UploadFile = File(...),
    user: AuthenticatedUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    raw_bytes = await file.read(settings.max_upload_bytes + 1)
    if len(raw_bytes) == 0 or len(raw_bytes) > settings.max_upload_bytes:
        raise HTTPException(status_code=400, detail="Uploaded document size is invalid.")

    fname = (file.filename or "reference.txt").lower()
    raw_mime = (file.content_type or "").split(";")[0].strip().lower()
    if raw_mime == "application/pdf" or fname.endswith(".pdf"):
        text = await asyncio.to_thread(_extract_pdf_text, raw_bytes)
        if len(text) < 20:
            raise HTTPException(
                status_code=400,
                detail="Could not extract readable text from this PDF. Upload a searchable PDF, Markdown (.md), or text (.txt) document.",
            )
    elif raw_mime in ("text/plain", "text/markdown", "application/octet-stream", "") or fname.endswith((".md", ".txt")):
        text = raw_bytes.decode("utf-8", errors="ignore")
    else:
        raise HTTPException(status_code=400, detail="Unsupported document type. Upload .md, .txt, or text-based .pdf.")

    try:
        return await asyncio.to_thread(
            rag_service.ingest_uploaded_document,
            db,
            title=title,
            category=category,
            source_name=f"Clinician/User Upload ({file.filename or 'doc'}, {user.role})",
            raw_text=text,
            language=language,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/conversations")
def list_conversations(
    user: AuthenticatedUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    convs = db.scalars(
        select(ChatbotConversation)
        .where(
            ChatbotConversation.user_id == user.user_id,
            ChatbotConversation.deleted_at.is_(None),
        )
        .order_by(desc(ChatbotConversation.updated_at))
    ).all()
    return [
        {
            "id": c.id,
            "title": c.title,
            "language": c.language,
            "created_at": c.created_at.isoformat(),
            "updated_at": c.updated_at.isoformat(),
        }
        for c in convs
    ]


@router.get("/conversations/{conversation_id}/messages")
def get_conversation_messages(
    conversation_id: str,
    user: AuthenticatedUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    conv = db.get(ChatbotConversation, conversation_id)
    if conv is None or conv.deleted_at is not None or conv.user_id != user.user_id:
        raise HTTPException(status_code=404, detail="Conversation not found.")
    msgs = db.scalars(
        select(ChatbotMessage)
        .where(ChatbotMessage.conversation_id == conv.id)
        .order_by(asc(ChatbotMessage.created_at))
    ).all()
    return [
        {
            "id": m.id,
            "role": m.role,
            "content": m.content,
            "language": m.language,
            "citations": json.loads(m.citations_json or "[]"),
            "safety_flag": m.safety_flag,
            "retrieval_verified": m.retrieval_verified,
            "created_at": m.created_at.isoformat(),
        }
        for m in msgs
    ]


@router.delete("/conversations/{conversation_id}")
def clear_conversation(
    conversation_id: str,
    user: AuthenticatedUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, bool]:
    conv = db.get(ChatbotConversation, conversation_id)
    if conv is None or conv.user_id != user.user_id:
        raise HTTPException(status_code=404, detail="Conversation not found.")
    conv.deleted_at = utc_now()
    db.commit()
    return {"cleared": True}


@router.post("/chat")
async def rag_chat(
    payload: RagChatRequest,
    user: AuthenticatedUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    if payload.conversation_id:
        conv = db.get(ChatbotConversation, payload.conversation_id)
        if conv is None or conv.deleted_at is not None or conv.user_id != user.user_id:
            raise HTTPException(status_code=404, detail="Conversation not found.")
    else:
        conv = ChatbotConversation(
            user_id=user.user_id,
            language=payload.language.lower().strip() or "en",
            title=payload.message.strip()[:80] or "Health Assistant",
        )
        db.add(conv)
        db.flush()

    user_msg = ChatbotMessage(
        conversation_id=conv.id,
        role="user",
        content=payload.message.strip(),
        language=payload.language.lower().strip() or "en",
        citations_json="[]",
        retrieval_verified=False,
    )
    db.add(user_msg)
    db.flush()

    def _run_rag() -> dict[str, Any]:
        return rag_service.answer_question(
            db, user_question=payload.message, language=payload.language
        )

    rag_res = await asyncio.to_thread(_run_rag)

    assistant_msg = ChatbotMessage(
        conversation_id=conv.id,
        role="assistant",
        content=rag_res["answer"],
        language=rag_res["language"],
        citations_json=json.dumps(rag_res["citations"], separators=(",", ":")),
        safety_flag=rag_res["safety_flag"],
        retrieval_verified=bool(rag_res["retrieval_verified"]),
    )
    db.add(assistant_msg)
    conv.updated_at = utc_now()
    db.commit()
    db.refresh(assistant_msg)

    return {
        "conversation_id": conv.id,
        "message_id": assistant_msg.id,
        "answer": rag_res["answer"],
        "language": rag_res["language"],
        "citations": rag_res["citations"],
        "safety_flag": rag_res["safety_flag"],
        "retrieval_verified": rag_res["retrieval_verified"],
        "created_at": assistant_msg.created_at.isoformat(),
    }
