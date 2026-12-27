from __future__ import annotations

import pytest

from app.config import settings


@pytest.fixture(autouse=True)
def _strict_verification_default_for_tests(monkeypatch):
    """
    Ensure unit/integration tests run with strict doctor verification enabled by default
    even if developer `backend/.env` has REQUIRE_DOCTOR_VERIFICATION=false for local testing.
    """
    monkeypatch.setattr(settings, "require_doctor_verification", True)
