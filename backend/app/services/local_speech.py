from __future__ import annotations

import io
import math
import os
import threading
import time
import wave
from typing import Any

os.environ.setdefault("USE_TF", "0")
os.environ.setdefault("TRANSFORMERS_NO_TF", "1")

import numpy as np
import torch
from huggingface_hub import snapshot_download
from scipy.io import wavfile
from scipy.signal import resample_poly
from transformers import WhisperForConditionalGeneration, WhisperProcessor

from ..config import settings

WHISPER_LANG_MAP: dict[str, str] = {
    "en": "english",
    "hi": "hindi",
    "mr": "marathi",
    "ta": "tamil",
    "te": "telugu",
    "bn": "bengali",
    "gu": "gujarati",
    "kn": "kannada",
    "ml": "malayalam",
    "pa": "punjabi",
    "ur": "urdu",
}


def _decode_wav_to_16khz_mono(audio_bytes: bytes) -> tuple[np.ndarray, int]:
    """Decode PCM WAV bytes to normalized float32 mono waveform at 16,000 Hz."""
    if len(audio_bytes) < 44:
        raise ValueError("Audio payload too small to be a valid WAV recording.")

    try:
        sr, data = wavfile.read(io.BytesIO(audio_bytes))
    except Exception:
        with wave.open(io.BytesIO(audio_bytes), "rb") as wf:
            sr = wf.getframerate()
            channels = wf.getnchannels()
            sampwidth = wf.getsampwidth()
            raw = wf.readframes(wf.getnframes())
        if sampwidth == 2:
            arr = np.frombuffer(raw, dtype="<i2")
        elif sampwidth == 4:
            arr = np.frombuffer(raw, dtype="<i4")
        elif sampwidth == 1:
            arr = np.frombuffer(raw, dtype=np.uint8).astype(np.int16) - 128
            arr = (arr * 256).astype(np.int16)
        else:
            raise ValueError(f"Unsupported WAV sample width: {sampwidth} bytes")
        if channels > 1:
            arr = arr.reshape(-1, channels)
        data = arr

    audio = data.astype(np.float32)
    if audio.ndim > 1:
        audio = audio.mean(axis=1)

    if np.issubdtype(data.dtype, np.integer):
        max_abs = float(np.iinfo(data.dtype).max)
        if max_abs > 0:
            audio = audio / max_abs

    if audio.size == 0:
        raise ValueError("Audio recording contains 0 samples.")

    if int(sr) != 16000:
        g = math.gcd(int(sr), 16000)
        audio = resample_poly(audio, 16000 // g, int(sr) // g).astype(np.float32)
    return audio, int(sr)


class LocalWhisperService:
    """Thread-safe lazy singleton for offline doctor speech transcription via openai/whisper-tiny."""

    def __init__(self) -> None:
        self._load_lock = threading.Lock()
        self._infer_lock = threading.Lock()
        self._processor: WhisperProcessor | None = None
        self._model: WhisperForConditionalGeneration | None = None
        self._param_count: int | None = None
        self._load_time_ms: float | None = None
        self._load_error: str | None = None

    def ensure_loaded(self) -> bool:
        if self._processor is not None and self._model is not None:
            return True
        with self._load_lock:
            if self._processor is not None and self._model is not None:
                return True
            t0 = time.perf_counter()
            model_id = settings.whisper_model_id
            try:
                try:
                    local_dir = snapshot_download(
                        model_id,
                        allow_patterns=["*.safetensors", "*.json", "*.txt"],
                        local_files_only=True,
                    )
                except Exception:
                    local_dir = snapshot_download(
                        model_id,
                        allow_patterns=["*.safetensors", "*.json", "*.txt"],
                    )
                proc = WhisperProcessor.from_pretrained(local_dir)
                mdl = WhisperForConditionalGeneration.from_pretrained(local_dir)
                mdl.eval()
                self._processor = proc
                self._model = mdl
                self._param_count = int(sum(p.numel() for p in mdl.parameters()))
                self._load_time_ms = (time.perf_counter() - t0) * 1000.0
                self._load_error = None
                return True
            except Exception as exc:
                self._load_error = f"Failed to load {model_id}: {exc}"
                return False

    def status_summary(self) -> dict[str, Any]:
        return {
            "model_id": settings.whisper_model_id,
            "loaded": self._model is not None and self._processor is not None,
            "param_count": self._param_count,
            "load_time_ms": round(self._load_time_ms, 1) if self._load_time_ms is not None else None,
            "error": self._load_error,
        }

    def transcribe(self, audio_bytes: bytes, filename: str, *, language: str = "en") -> dict[str, Any]:
        if not audio_bytes:
            return {
                "status": "invalid_audio",
                "text": None,
                "language": language,
                "provider": settings.whisper_model_id,
                "error": "Empty audio file provided.",
            }
        try:
            audio, orig_sr = _decode_wav_to_16khz_mono(audio_bytes)
        except Exception as exc:
            return {
                "status": "unsupported_format",
                "text": None,
                "language": language,
                "provider": settings.whisper_model_id,
                "error": (
                    f"Offline Whisper expects 16kHz/PCM WAV audio (received {filename or 'audio'}): {exc}. "
                    "Use the in-app mic recorder or upload a .wav file."
                ),
            }

        if not self.ensure_loaded():
            return {
                "status": "provider_unavailable",
                "text": None,
                "language": language,
                "provider": settings.whisper_model_id,
                "error": self._load_error or "Local Whisper model could not be loaded.",
            }

        lang_code = (language or "en").lower().split("-")[0]
        whisper_lang = WHISPER_LANG_MAP.get(lang_code, "english")
        t0 = time.perf_counter()
        try:
            with self._infer_lock:
                assert self._processor is not None and self._model is not None
                feats = self._processor(audio, sampling_rate=16000, return_tensors="pt").input_features
                with torch.no_grad():
                    gen_ids = self._model.generate(feats, task="transcribe", language=whisper_lang)
                decoded = self._processor.batch_decode(gen_ids, skip_special_tokens=True)[0].strip()

            return {
                "status": "transcribed",
                "text": decoded,
                "language": lang_code,
                "provider": settings.whisper_model_id,
                "original_sample_rate": orig_sr,
                "duration_seconds": round(float(audio.shape[0]) / 16000.0, 2),
                "inference_ms": round((time.perf_counter() - t0) * 1000.0, 1),
                "error": None,
            }
        except Exception as exc:
            return {
                "status": "error",
                "text": None,
                "language": lang_code,
                "provider": settings.whisper_model_id,
                "error": f"Whisper transcription failed: {exc}",
            }


local_whisper_service = LocalWhisperService()
