from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

BASE_DIR = Path(__file__).resolve().parent.parent
ENV_FILE = BASE_DIR / ".env"


class Settings(BaseSettings):
    DEBUG: bool = True
    FRONTEND_URL: str = "http://localhost:5173"

    MONGODB_URI: str = "mongodb://localhost:27017"
    DB_NAME: str = "lyribotix"

    JWT_SECRET: str = ""
    JWT_ALGORITHM: str = "HS256"
    JWT_EXPIRE_MINUTES: int = 1440
    SESSION_IDLE_MINUTES: int = 30

    # Comma-separated emails that get admin access automatically.
    ADMIN_EMAILS: str = "lyribotix.team@gmail.com"

    GEMINI_API_KEY: str = ""
    GEMINI_MODEL: str = "gemini-flash-latest"
    GEMINI_TIMEOUT: int = 15

    # Music Streaming Configuration (JioSaavn)
    SAAVN_API_BASE: str = "https://www.jiosaavn.com/api.php"
    SAAVN_TIMEOUT: int = 12

    # Multi-source music providers. Keys stay on the server only.
    AUDIUS_API_KEY: str = ""
    JAMENDO_CLIENT_ID: str = ""
    YOUTUBE_API_KEY: str = ""
    YOUTUBE_DAILY_SEARCH_QUOTA: int = 100
    YOUTUBE_CACHE_DAYS: int = 30
    PROVIDER_TIMEOUT: float = 4.0

    RATE_LIMIT_CHAT: int = 30
    RATE_LIMIT_LOGIN: int = 10
    RATE_LIMIT_GLOBAL: int = 120

    # Public app URL used in invite and password-reset links.
    PUBLIC_APP_URL: str = "https://lyri-botix.vercel.app"

    # Optional SMTP delivery for invites and password resets.
    SMTP_HOST: str = ""
    SMTP_PORT: int = 587
    SMTP_USER: str = ""
    SMTP_PASSWORD: str = ""
    SMTP_FROM: str = ""
    SMTP_USE_TLS: bool = True

    model_config = SettingsConfigDict(
        env_file=str(ENV_FILE),
        env_file_encoding="utf-8",
        extra="ignore",
    )


@lru_cache
def get_settings() -> Settings:
    return Settings()