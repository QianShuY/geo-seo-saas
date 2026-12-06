from pydantic_settings import BaseSettings, SettingsConfigDict
from pathlib import Path


class Settings(BaseSettings):
    APP_NAME: str = "星枢 GEO · SEO+GEO 智能增长平台"
    APP_ENV: str = "development"
    SECRET_KEY: str = "xingshu-geo-seo-saas-dev-secret-key-2026"
    ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 60 * 24 * 7  # 7 days

    DATABASE_URL: str = "sqlite+aiosqlite:///./data/geoseo.db"
    FRONTEND_URL: str = "http://localhost:3000"
    ENABLE_DEMO_FALLBACK: bool = True

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )


settings = Settings()

# Ensure local data directory exists when using sqlite
if settings.DATABASE_URL.startswith("sqlite"):
    Path("data").mkdir(parents=True, exist_ok=True)
