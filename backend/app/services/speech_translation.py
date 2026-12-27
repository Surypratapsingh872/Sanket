from __future__ import annotations

from typing import Any

import httpx

from ..config import settings

SUPPORTED_LANGUAGES: dict[str, str] = {
    "en": "English",
    "hi": "Hindi",
    "mr": "Marathi",
    "ta": "Tamil",
    "te": "Telugu",
    "bn": "Bengali",
    "gu": "Gujarati",
    "kn": "Kannada",
    "ml": "Malayalam",
    "pa": "Punjabi",
    "ur": "Urdu",
}

EDGE_TTS_VOICES: dict[str, str] = {
    "en": "en-IN-NeerjaNeural",
    "hi": "hi-IN-SwaraNeural",
    "mr": "mr-IN-AarohiNeural",
    "ta": "ta-IN-PallaviNeural",
    "te": "te-IN-ShrutiNeural",
    "bn": "bn-IN-TanishaaNeural",
    "gu": "gu-IN-DhwaniNeural",
    "kn": "kn-IN-SapnaNeural",
    "ml": "ml-IN-SobhanaNeural",
    "pa": "pa-IN-OjasNeural",
    "ur": "ur-PK-UzmaNeural",
}


def detect_script_language(text: str) -> str:
    """Lightweight Unicode script identification without fabricating accuracy."""
    for ch in text:
        code = ord(ch)
        if 0x0900 <= code <= 0x097F:
            return "hi"  # Devanagari (Hindi / Marathi share script)
        if 0x0B80 <= code <= 0x0BFF:
            return "ta"
        if 0x0C00 <= code <= 0x0C7F:
            return "te"
        if 0x0980 <= code <= 0x09FF:
            return "bn"
        if 0x0A80 <= code <= 0x0AFF:
            return "gu"
        if 0x0C80 <= code <= 0x0CFF:
            return "kn"
        if 0x0D00 <= code <= 0x0D7F:
            return "ml"
        if 0x0A00 <= code <= 0x0A7F:
            return "pa"
        if 0x0600 <= code <= 0x06FF:
            return "ur"
    return "en"


def translate_text_sync(
    text: str,
    *,
    source_language: str = "auto",
    target_language: str = "hi",
) -> dict[str, Any]:
    cleaned = text.strip()
    if not cleaned:
        return {
            "status": "error",
            "original_text": text,
            "translated_text": None,
            "source_language": source_language,
            "target_language": target_language,
            "provider": settings.translation_provider,
            "error": "Empty text cannot be translated.",
        }

    src = source_language.lower().strip()
    if src == "auto":
        src = detect_script_language(cleaned)
    tgt = target_language.lower().strip()

    if src == tgt:
        return {
            "status": "identity",
            "original_text": cleaned,
            "translated_text": cleaned,
            "source_language": src,
            "target_language": tgt,
            "provider": "identity",
            "error": None,
        }

    provider = settings.translation_provider.lower().strip()
    if provider == "none":
        return {
            "status": "unavailable",
            "original_text": cleaned,
            "translated_text": None,
            "source_language": src,
            "target_language": tgt,
            "provider": "none",
            "error": "Translation provider is disabled (TRANSLATION_PROVIDER=none).",
        }

    if provider == "libretranslate":
        if not settings.libretranslate_url:
            return {
                "status": "unavailable",
                "original_text": cleaned,
                "translated_text": None,
                "source_language": src,
                "target_language": tgt,
                "provider": provider,
                "error": "LIBRETRANSLATE_URL is not configured.",
            }
        try:
            with httpx.Client(timeout=10.0) as client:
                resp = client.post(
                    f"{settings.libretranslate_url.rstrip('/')}/translate",
                    json={"q": cleaned, "source": src, "target": tgt, "format": "text"},
                )
                resp.raise_for_status()
                data = resp.json()
            return {
                "status": "translated",
                "original_text": cleaned,
                "translated_text": str(data["translatedText"]),
                "source_language": src,
                "target_language": tgt,
                "provider": "libretranslate",
                "error": None,
            }
        except Exception as exc:
            return {
                "status": "unavailable",
                "original_text": cleaned,
                "translated_text": None,
                "source_language": src,
                "target_language": tgt,
                "provider": "libretranslate",
                "error": f"LibreTranslate request failed: {exc}",
            }

    if provider == "openai":
        if not settings.openai_api_key:
            return {
                "status": "unavailable",
                "original_text": cleaned,
                "translated_text": None,
                "source_language": src,
                "target_language": tgt,
                "provider": "openai",
                "error": "OPENAI_API_KEY is not configured.",
            }
        try:
            lang_name = SUPPORTED_LANGUAGES.get(tgt, tgt)
            with httpx.Client(timeout=15.0) as client:
                resp = client.post(
                    "https://api.openai.com/v1/chat/completions",
                    headers={"Authorization": f"Bearer {settings.openai_api_key}"},
                    json={
                        "model": "gpt-4o-mini",
                        "temperature": 0.0,
                        "messages": [
                            {
                                "role": "system",
                                "content": f"Translate clinical communication accurately into {lang_name}. Preserve negations, dosages, frequencies, durations, and uncertainty. Return only the translation.",
                            },
                            {"role": "user", "content": cleaned},
                        ],
                    },
                )
                resp.raise_for_status()
                translated = resp.json()["choices"][0]["message"]["content"].strip()
            return {
                "status": "translated",
                "original_text": cleaned,
                "translated_text": translated,
                "source_language": src,
                "target_language": tgt,
                "provider": "openai",
                "error": None,
            }
        except Exception as exc:
            return {
                "status": "unavailable",
                "original_text": cleaned,
                "translated_text": None,
                "source_language": src,
                "target_language": tgt,
                "provider": "openai",
                "error": f"OpenAI translation failed: {exc}",
            }

    # Default: deep_translator GoogleTranslator with MyMemory fallback on rate-limit
    try:
        from deep_translator import GoogleTranslator

        translated = GoogleTranslator(source=src, target=tgt).translate(cleaned)
        if not translated:
            raise ValueError("Empty translation returned")
        return {
            "status": "translated",
            "original_text": cleaned,
            "translated_text": str(translated),
            "source_language": src,
            "target_language": tgt,
            "provider": "deep_translator",
            "error": None,
        }
    except Exception as first_exc:
        try:
            from deep_translator import MyMemoryTranslator

            mm_locales = {
                "en": "en-IN",
                "hi": "hi-IN",
                "mr": "mr-IN",
                "ta": "ta-IN",
                "te": "te-IN",
                "bn": "bn-IN",
                "gu": "gu-IN",
                "kn": "kn-IN",
                "ml": "ml-IN",
                "pa": "pa-IN",
                "ur": "ur-PK",
            }
            mm_src = mm_locales.get(src, src)
            mm_tgt = mm_locales.get(tgt, tgt)
            mm_translated = MyMemoryTranslator(source=mm_src, target=mm_tgt).translate(cleaned)
            if not mm_translated:
                raise ValueError("Empty MyMemory translation returned")
            return {
                "status": "translated",
                "original_text": cleaned,
                "translated_text": str(mm_translated),
                "source_language": src,
                "target_language": tgt,
                "provider": "mymemory",
                "error": None,
            }
        except Exception as second_exc:
            return {
                "status": "unavailable",
                "original_text": cleaned,
                "translated_text": None,
                "source_language": src,
                "target_language": tgt,
                "provider": "deep_translator",
                "error": f"Translation service unavailable ({first_exc}; fallback: {second_exc})",
            }


async def synthesize_tts_mp3(text: str, language: str = "en") -> tuple[bytes | None, str, str | None]:
    lang = language.lower().strip()
    voice = EDGE_TTS_VOICES.get(lang, EDGE_TTS_VOICES["en"])
    try:
        import edge_tts

        communicate = edge_tts.Communicate(text=text.strip(), voice=voice)
        chunks: list[bytes] = []
        async for chunk in communicate.stream():
            if chunk.get("type") == "audio":
                chunks.append(chunk["data"])
        audio = b"".join(chunks)
        if not audio:
            return None, voice, "TTS generated empty audio."
        return audio, voice, None
    except Exception as exc:
        return None, voice, f"TTS unavailable: {exc}"


def transcribe_audio_sync(audio_bytes: bytes, filename: str, language: str = "en") -> dict[str, Any]:
    provider = settings.stt_provider.lower().strip()
    if provider in ("local_whisper", "whisper_local") or (
        provider == "openai_whisper" and not settings.openai_api_key
    ):
        from .local_speech import local_whisper_service

        return local_whisper_service.transcribe(audio_bytes, filename, language=language)
    if provider == "openai_whisper" and settings.openai_api_key:
        try:
            with httpx.Client(timeout=30.0) as client:
                resp = client.post(
                    "https://api.openai.com/v1/audio/transcriptions",
                    headers={"Authorization": f"Bearer {settings.openai_api_key}"},
                    files={"file": (filename, audio_bytes)},
                    data={"model": "whisper-1", "language": language},
                )
                resp.raise_for_status()
                text = resp.json().get("text", "").strip()
            return {
                "status": "transcribed",
                "transcript": text,
                "language": language,
                "provider": "openai_whisper",
                "realtime_supported": False,
                "error": None,
            }
        except Exception as exc:
            return {
                "status": "unavailable",
                "transcript": None,
                "language": language,
                "provider": "openai_whisper",
                "realtime_supported": False,
                "error": f"Whisper STT failed: {exc}",
            }

    return {
        "status": "unavailable",
        "transcript": None,
        "language": language,
        "provider": provider,
        "realtime_supported": provider == "browser_webspeech",
        "error": (
            "Server-side batch/cloud STT is not configured (set STT_PROVIDER=openai_whisper and OPENAI_API_KEY). "
            "Use live browser Web Speech API microphone mode or edit transcript manually."
        ),
    }
