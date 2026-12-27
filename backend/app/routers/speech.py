from __future__ import annotations

import asyncio
from typing import Any

from fastapi import APIRouter, Depends, File, Form, HTTPException, Response, UploadFile

from ..auth import AuthenticatedUser, get_current_user
from ..config import settings
from ..schemas_api import AvatarLookupRequest, TranslateRequest, TtsRequest
from ..services.avatar_service import avatar_registry_status, lookup_avatar_signing
from ..services.speech_translation import (
    SUPPORTED_LANGUAGES,
    detect_script_language,
    synthesize_tts_mp3,
    transcribe_audio_sync,
    translate_text_sync,
)

router = APIRouter(prefix="/api", tags=["speech-translation-avatar"])


@router.get("/speech/capabilities")
def speech_capabilities(
    _user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, Any]:
    return {
        "supported_languages": SUPPORTED_LANGUAGES,
        "stt_provider": settings.stt_provider,
        "translation_provider": settings.translation_provider,
        "tts_provider": "edge_tts",
        "avatar_registry": avatar_registry_status(),
    }


@router.post("/speech/translate")
async def translate_clinical_text(
    payload: TranslateRequest,
    _user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, Any]:
    return await asyncio.to_thread(
        translate_text_sync,
        payload.text,
        source_language=payload.source_language,
        target_language=payload.target_language,
    )


@router.post("/speech/detect-language")
def detect_language_endpoint(
    payload: TranslateRequest,
    _user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, str]:
    lang = detect_script_language(payload.text)
    return {"language": lang, "language_name": SUPPORTED_LANGUAGES.get(lang, lang)}


@router.post("/speech/tts")
async def text_to_speech_audio(
    payload: TtsRequest,
    _user: AuthenticatedUser = Depends(get_current_user),
) -> Response:
    audio, voice, err = await synthesize_tts_mp3(payload.text, payload.language)
    if audio is None:
        raise HTTPException(
            status_code=503,
            detail=err or "Text-to-speech synthesis failed.",
        )
    return Response(
        content=audio,
        media_type="audio/mpeg",
        headers={"X-TTS-Voice": voice},
    )


@router.post("/speech/transcribe")
async def transcribe_speech_audio(
    file: UploadFile = File(...),
    language: str = Form("en"),
    _user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, Any]:
    raw = await file.read(settings.max_upload_bytes + 1)
    if len(raw) > settings.max_upload_bytes:
        raise HTTPException(status_code=413, detail="Audio file exceeds upload size limit.")
    return await asyncio.to_thread(
        transcribe_audio_sync,
        raw,
        file.filename or "audio.webm",
        language,
    )


@router.get("/avatar/status")
def get_avatar_status(
    _user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, Any]:
    return avatar_registry_status()


@router.post("/avatar/lookup")
def lookup_avatar_phrase(
    payload: AvatarLookupRequest,
    _user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, Any]:
    return lookup_avatar_signing(payload.text, payload.language)
