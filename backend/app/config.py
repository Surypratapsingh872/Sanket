from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Runtime settings for the MED-04 telehealth, WebRTC, and ISLiM backend."""

    host: str = "0.0.0.0"
    port: int = 8000
    allowed_origins: str = (
        "http://localhost:5173,http://127.0.0.1:5173,"
        "http://localhost:4173,http://127.0.0.1:4173"
    )
    allow_origin_regex: str = (
        r"^https?://(localhost|127\.0\.0\.1|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|"
        r"192\.168\.\d{1,3}\.\d{1,3}|"
        r"172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|"
        r"[a-z0-9-]+\.trycloudflare\.com|"
        r"[a-z0-9-]+\.ngrok-free\.app)(:\d+)?$"
    )
    # MediaPipe streaming settings
    min_detection_confidence: float = 0.35
    min_tracking_confidence: float = 0.35
    min_handedness_confidence: float = 0.60
    assume_unmirrored_input: bool = True
    enable_hands_fallback: bool = True
    model_complexity: int = 0
    refine_face_landmarks: bool = False
    hands_fallback_model_complexity: int = 0
    smart_hands_fallback: bool = True
    hands_fallback_no_pose_interval: int = 5
    prewarm_session_pool_size: int = 1
    max_frame_bytes: int = 2_000_000
    require_ws_auth_on_landmarks: bool = False

    # Database
    database_url: str = "sqlite:///./data/med04.db"
    auto_create_tables: bool = True

    # Supabase Auth (JWKS ES256/RS256 + optional profile lookup)
    supabase_url: str = "https://lzuxaabhnydgxebuulik.supabase.co"
    supabase_publishable_key: str = ""
    supabase_service_role_key: str = ""
    supabase_jwks_cache_ttl_seconds: int = 300
    jwt_test_secret: str = ""
    allow_dev_doctor_auth: bool = False
    dev_auth_jwt_secret: str = ""
    require_doctor_verification: bool = True
    demo_instant_consultation: bool = False
    admin_api_key: str = ""
    doctor_presence_ttl_seconds: int = 90

    # Pretrained ISLiM & complementary iSign model settings
    isl_model_provider: str = "islim"  # islim | isign | dual
    islim_checkpoint_path: str = ""
    islim_t5_config_path: str = ""
    t5_model_name: str = "t5-small"
    islim_preload_on_startup: bool = False
    isign_model_id: str = "manavdhamecha77/iSign-t5-pose-to-text"
    isign_variant: str = "t5-small-motion"
    isign_model_dir: str = ""
    isl_window_frames: int = 32
    isl_min_frames_for_inference: int = 16
    isl_stride_frames: int = 12
    isl_max_sequence_frames: int = 128
    isl_min_avg_logprob: float = -3.5

    # Multilingual STT / Translation / TTS / Sign Avatar
    stt_provider: str = "local_whisper"
    whisper_model_id: str = "openai/whisper-tiny"
    translation_provider: str = "deep_translator"
    libretranslate_url: str = ""
    nllb_model_id: str = "facebook/nllb-200-distilled-600M"
    llm_provider: str = "local_extractive_qa"
    openai_api_key: str = ""
    gemini_api_key: str = ""
    sign_assets_dir: str = "./data/sign_assets"

    # RAG & OCR settings
    rag_embedding_model: str = "sentence-transformers/all-MiniLM-L6-v2"
    rag_qa_model: str = "deepset/roberta-base-squad2"
    rag_knowledge_dir: str = "./data/knowledge_base"
    rag_preload_on_startup: bool = True
    ocr_provider: str = "none"

    # WebRTC STUN / TURN (supports both STUN_URLS/TURN_URLS and WEBRTC_STUN_URLS/WEBRTC_TURN_URL)
    stun_urls: str = "stun:stun.l.google.com:19302,stun:stun1.l.google.com:19302"
    turn_urls: str = ""
    turn_username: str = ""
    turn_credential: str = ""
    webrtc_stun_urls: str = ""
    webrtc_turn_url: str = ""
    webrtc_turn_username: str = ""
    webrtc_turn_credential: str = ""

    # Secure private media & QR tokens
    media_storage_dir: str = "./data/private_media"
    max_upload_bytes: int = 25_000_000
    qr_token_ttl_minutes: int = 15

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    @property
    def cors_origins(self) -> list[str]:
        return [
            origin.strip()
            for origin in self.allowed_origins.split(",")
            if origin.strip()
        ]

    @property
    def stun_url_list(self) -> list[str]:
        raw = self.webrtc_stun_urls or self.stun_urls
        return [u.strip() for u in raw.split(",") if u.strip()]

    @property
    def turn_url_list(self) -> list[str]:
        raw = self.webrtc_turn_url or self.turn_urls
        return [u.strip() for u in raw.split(",") if u.strip()]

    @property
    def effective_turn_username(self) -> str:
        return (self.webrtc_turn_username or self.turn_username).strip()

    @property
    def effective_turn_credential(self) -> str:
        return (self.webrtc_turn_credential or self.turn_credential).strip()

    def resolve_islim_checkpoint(self) -> Path | None:
        candidates: list[Path] = []
        if self.islim_checkpoint_path:
            candidates.append(Path(self.islim_checkpoint_path))
        backend_root = Path(__file__).resolve().parent.parent
        candidates.extend(
            [
                backend_root / "models" / "ISLiM_full_posestitch_pre_processed.pt",
                backend_root.parent / "models" / "ISLiM_full_posestitch_pre_processed.pt",
                Path.home() / "Downloads" / "ISLiM_full_posestitch_pre_processed.pt",
            ]
        )
        for path in candidates:
            if path.is_file():
                return path
        return None

    def resolve_t5_config(self) -> Path | None:
        candidates: list[Path] = []
        if self.islim_t5_config_path:
            candidates.append(Path(self.islim_t5_config_path))
        backend_root = Path(__file__).resolve().parent.parent
        candidates.extend(
            [
                backend_root / "models" / "t5_config.json",
                backend_root.parent / "models" / "t5_config.json",
                Path.home() / "Downloads" / "t5_config.json",
            ]
        )
        for path in candidates:
            if path.is_file():
                return path
        return None


settings = Settings()
