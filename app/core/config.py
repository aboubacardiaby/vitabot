"""
VitaBot — Core Configuration
Centralised settings loaded from environment variables with secure defaults.
"""

from pydantic_settings import BaseSettings, SettingsConfigDict
from pydantic import Field
from typing import List
import secrets


class Settings(BaseSettings):
    # ── Application ───────────────────────────────────────────────
    APP_NAME: str = "VitaBot Medical Monitoring API"
    APP_VERSION: str = "1.0.0"
    DEBUG: bool = False
    ENVIRONMENT: str = "production"  # development | staging | production

    # ── Security ──────────────────────────────────────────────────
    SECRET_KEY: str = Field(default_factory=lambda: secrets.token_hex(32))
    ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 30
    REFRESH_TOKEN_EXPIRE_DAYS: int = 7
    DATA_ENCRYPTION_KEY: str = Field(default_factory=lambda: secrets.token_hex(32))

    # ── Database ──────────────────────────────────────────────────
    DATABASE_URL: str = "sqlite+aiosqlite:///./vitabot.db"
    # For production PostgreSQL:
    # DATABASE_URL: str = "postgresql+asyncpg://user:pass@localhost/vitabot"
    DB_POOL_SIZE: int = 10
    DB_MAX_OVERFLOW: int = 20

    # ── CORS ──────────────────────────────────────────────────────
    ALLOWED_ORIGINS: List[str] = ["http://localhost:3000", "http://localhost:8080"]

    # ── Rate Limiting ─────────────────────────────────────────────
    RATE_LIMIT_PER_MINUTE: int = 60

    # ── Audit & Compliance ────────────────────────────────────────
    AUDIT_LOG_RETENTION_DAYS: int = 2555   # 7 years (HIPAA requirement)
    ENABLE_AUDIT_LOGGING: bool = True

    # ── AI Engine ─────────────────────────────────────────────────
    AI_CONFIDENCE_THRESHOLD: float = 0.15   # Min confidence to surface diagnosis
    AI_MODEL_VERSION: str = "vitabot-lstm-v3.4"
    MAX_DIAGNOSES_RETURNED: int = 5
    ANTHROPIC_API_KEY: str = ""             # Set in .env to enable Claude-powered analysis
    OPENAI_API_KEY: str = ""
    AI_MODEL_ENDPOINT: str = ""             # Self-hosted model endpoint URL
    AI_MODEL_API_KEY: str = ""

    # ── M2M / Client Credentials ──────────────────────────────────
    CLIENT_TOKEN_EXPIRE_MINUTES: int = 60
    CLIENT_ID_PREFIX: str = "vitabot"

    # ── Alerts ────────────────────────────────────────────────────
    CRITICAL_ALERT_EMAIL: str = "alerts@hospital.org"
    ALERT_COOLDOWN_SECONDS: int = 300   # 5 min between same-type alerts

    model_config = SettingsConfigDict(env_file=".env", case_sensitive=True)


settings = Settings()
