from __future__ import annotations

import hashlib
import hmac
import secrets
import threading
import time
from dataclasses import dataclass
from typing import Any

import httpx
import jwt
from fastapi import Depends, HTTPException, Query, Request, WebSocket, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from .config import settings
from .db import get_db
from .models import DoctorProfile, PatientProfile, Profile

bearer_scheme = HTTPBearer(auto_error=False)


@dataclass(slots=True)
class AuthenticatedUser:
    """Verified identity + authoritative DB role for the current request."""

    user_id: str
    role: str
    email: str | None
    full_name: str | None
    preferred_language: str
    raw_token: str


class _JwksCache:
    """Thread-safe Supabase JWKS cache with single-flight fetch and stale fallback."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._fetch_lock = threading.Lock()
        self._keys: dict[str, Any] = {}
        self._fetched_at: float = 0.0

    def _lookup_locked(self, kid: str | None) -> Any | None:
        if kid and kid in self._keys:
            return self._keys[kid]
        if not kid and len(self._keys) == 1:
            return next(iter(self._keys.values()))
        return None

    def get_key(self, kid: str | None, force_refresh: bool = False) -> Any:
        now = time.monotonic()
        with self._lock:
            expired = (now - self._fetched_at) > settings.supabase_jwks_cache_ttl_seconds
            if not force_refresh and not expired:
                cached = self._lookup_locked(kid)
                if cached is not None:
                    return cached

        with self._fetch_lock:
            # Re-check after acquiring fetch lock so concurrent requests share one refresh
            now = time.monotonic()
            with self._lock:
                expired = (now - self._fetched_at) > settings.supabase_jwks_cache_ttl_seconds
                if not force_refresh and not expired:
                    cached = self._lookup_locked(kid)
                    if cached is not None:
                        return cached
                stale_key = self._lookup_locked(kid)

            jwks_url = f"{settings.supabase_url.rstrip('/')}/auth/v1/.well-known/jwks.json"
            data: dict[str, Any] | None = None
            last_exc: Exception | None = None
            for _attempt in range(2):
                try:
                    with httpx.Client(timeout=8.0) as client:
                        resp = client.get(jwks_url)
                        resp.raise_for_status()
                        data = resp.json()
                        break
                except Exception as exc:
                    last_exc = exc
                    time.sleep(0.3)

            if data is None:
                # Fall back to previously verified cached key during transient Supabase blips
                if stale_key is not None:
                    return stale_key
                raise HTTPException(
                    status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                    detail=f"Unable to verify authentication keys: {last_exc}",
                ) from last_exc

            parsed: dict[str, Any] = {}
            for jwk_dict in data.get("keys", []):
                key_id = jwk_dict.get("kid")
                py_key = jwt.PyJWK.from_dict(jwk_dict).key
                if key_id:
                    parsed[key_id] = py_key

            with self._lock:
                self._keys = parsed
                self._fetched_at = time.monotonic()
                resolved = self._lookup_locked(kid)
                if resolved is not None:
                    return resolved

        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Signing key not recognized.",
        )


_jwks_cache = _JwksCache()
_role_sync_lock = threading.Lock()
_role_sync_timestamps: dict[str, float] = {}
_ROLE_SYNC_TTL_SECONDS = 15.0


def hash_password(password: str) -> str:
    """Hash a password with per-user random salt using stdlib scrypt."""
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(
        password.encode("utf-8"), salt=salt, n=2**14, r=8, p=1, dklen=32
    )
    return f"scrypt${salt.hex()}${digest.hex()}"


def verify_password(password: str, stored_hash: str) -> bool:
    """Constant-time verification against a scrypt hash produced by hash_password."""
    try:
        scheme, salt_hex, hash_hex = stored_hash.split("$", 2)
        if scheme != "scrypt":
            return False
        salt = bytes.fromhex(salt_hex)
        expected = bytes.fromhex(hash_hex)
        derived = hashlib.scrypt(
            password.encode("utf-8"), salt=salt, n=2**14, r=8, p=1, dklen=len(expected)
        )
        return hmac.compare_digest(derived, expected)
    except Exception:
        return False


def decode_supabase_jwt(token: str) -> dict[str, Any]:
    """Verify JWT signature using test HS256 (when configured), dev doctor HS256 (when enabled), or Supabase JWKS."""
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing bearer authentication token.",
        )

    try:
        header = jwt.get_unverified_header(token)
    except jwt.InvalidTokenError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Malformed authentication token.",
        ) from exc

    alg = header.get("alg", "")
    if alg == "HS256":
        if settings.allow_dev_doctor_auth and settings.dev_auth_jwt_secret:
            try:
                return jwt.decode(
                    token,
                    settings.dev_auth_jwt_secret,
                    algorithms=["HS256"],
                    issuer="med04-dev-auth",
                    options={"verify_aud": False},
                )
            except jwt.PyJWTError:
                pass
        if not settings.jwt_test_secret:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="HS256 tokens are disabled in this environment.",
            )
        try:
            return jwt.decode(
                token,
                settings.jwt_test_secret,
                algorithms=["HS256"],
                options={"verify_aud": False},
            )
        except jwt.PyJWTError as exc:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail=f"Invalid authentication token: {exc}",
            ) from exc

    if alg not in ("ES256", "RS256", "EdDSA"):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=f"Unsupported token algorithm: {alg}",
        )

    kid = header.get("kid")
    signing_key = _jwks_cache.get_key(kid, force_refresh=False)
    try:
        return jwt.decode(
            token,
            signing_key,
            algorithms=[alg],
            audience="authenticated",
        )
    except jwt.InvalidSignatureError:
        signing_key = _jwks_cache.get_key(kid, force_refresh=True)
        try:
            return jwt.decode(
                token,
                signing_key,
                algorithms=[alg],
                audience="authenticated",
            )
        except jwt.PyJWTError as exc:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail=f"Invalid token signature: {exc}",
            ) from exc
    except jwt.PyJWTError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=f"Invalid or expired authentication token: {exc}",
        ) from exc


def _fetch_supabase_profile(user_id: str, raw_token: str) -> dict[str, Any] | None:
    """
    Query Supabase public.profiles using the user's own JWT (respects RLS)
    or service_role key if configured. Never returns an unverified role.
    """
    api_key = settings.supabase_service_role_key or settings.supabase_publishable_key
    bearer = settings.supabase_service_role_key or raw_token
    if not settings.supabase_url or not api_key or not bearer:
        return None
    url = (
        f"{settings.supabase_url.rstrip('/')}/rest/v1/profiles"
        f"?id=eq.{user_id}&select=id,role,full_name,preferred_language"
    )
    try:
        with httpx.Client(timeout=4.0) as client:
            resp = client.get(
                url,
                headers={
                    "apikey": api_key,
                    "Authorization": f"Bearer {bearer}",
                    "Accept": "application/json",
                },
            )
            if resp.status_code != 200:
                return None
            rows = resp.json()
            if isinstance(rows, list) and rows:
                return rows[0]
    except Exception:
        return None
    return None


def _ensure_role_subprofile(db: Session, profile: Profile) -> None:
    if profile.role == "patient":
        existing = db.get(PatientProfile, profile.id)
        if existing is None:
            db.add(PatientProfile(id=profile.id))
    elif profile.role == "doctor":
        existing = db.get(DoctorProfile, profile.id)
        if existing is None:
            db.add(DoctorProfile(id=profile.id))


def resolve_user_from_token(
    token: str,
    db: Session,
) -> AuthenticatedUser:
    claims = decode_supabase_jwt(token)
    user_id = str(claims.get("sub") or "").strip()
    if not user_id:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Token subject is missing.",
        )
    email = claims.get("email")

    profile = db.get(Profile, user_id)
    now_mono = time.monotonic()
    with _role_sync_lock:
        sync_stale = (now_mono - _role_sync_timestamps.get(user_id, 0.0)) > _ROLE_SYNC_TTL_SECONDS

    if claims.get("iss") != "med04-dev-auth" and not settings.jwt_test_secret and (profile is None or sync_stale):
        sb_profile = _fetch_supabase_profile(user_id, token)
        if sb_profile and sb_profile.get("role") in ("patient", "doctor"):
            with _role_sync_lock:
                _role_sync_timestamps[user_id] = now_mono
            if profile is None:
                profile = Profile(
                    id=user_id,
                    role=sb_profile["role"],
                    full_name=sb_profile.get("full_name") or claims.get("user_metadata", {}).get("full_name"),
                    preferred_language=sb_profile.get("preferred_language") or "en",
                    email=email,
                )
                db.add(profile)
                db.flush()
                _ensure_role_subprofile(db, profile)
                db.commit()
                db.refresh(profile)
            elif profile.role != sb_profile["role"]:
                profile.role = sb_profile["role"]
                if sb_profile.get("full_name"):
                    profile.full_name = sb_profile["full_name"]
                _ensure_role_subprofile(db, profile)
                db.commit()
                db.refresh(profile)

    if profile is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="User role profile not found. Complete registration or contact an administrator.",
        )

    if not profile.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Account is deactivated.",
        )

    _ensure_role_subprofile(db, profile)
    if email and profile.email != email:
        profile.email = email
    db.commit()

    return AuthenticatedUser(
        user_id=profile.id,
        role=profile.role,
        email=profile.email or email,
        full_name=profile.full_name,
        preferred_language=profile.preferred_language,
        raw_token=token,
    )


def get_verified_jwt_claims(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
) -> tuple[dict[str, Any], str]:
    """Validate bearer JWT signature and return (claims, raw_token) before profile lookup."""
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return decode_supabase_jwt(credentials.credentials), credentials.credentials


def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> AuthenticatedUser:
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return resolve_user_from_token(credentials.credentials, db)


def require_patient(
    user: AuthenticatedUser = Depends(get_current_user),
) -> AuthenticatedUser:
    if user.role != "patient":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This endpoint requires a verified patient account.",
        )
    return user


def require_doctor(
    user: AuthenticatedUser = Depends(get_current_user),
) -> AuthenticatedUser:
    if user.role != "doctor":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This endpoint requires a verified doctor account.",
        )
    return user


def extract_bearer_from_query_or_header(
    request: Request | None = None,
    token: str | None = Query(default=None),
) -> str | None:
    if token:
        return token
    if request is not None:
        auth_header = request.headers.get("authorization", "")
        if auth_header.lower().startswith("bearer "):
            return auth_header[7:].strip()
    return None


def verify_ws_user(websocket: WebSocket, db: Session) -> AuthenticatedUser:
    token = websocket.query_params.get("token")
    if not token:
        auth_header = websocket.headers.get("authorization", "")
        if auth_header.lower().startswith("bearer "):
            token = auth_header[7:].strip()
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="WebSocket authentication token required.",
        )
    return resolve_user_from_token(token, db)
