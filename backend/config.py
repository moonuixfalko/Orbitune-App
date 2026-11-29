"""Configuration settings for the Orbitune FastAPI backend."""

from __future__ import annotations

from pathlib import Path
from typing import List

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Typed application settings loaded from environment variables or .env."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    env: str = Field(default="development", alias="ORBITUNE_ENV")
    host: str = Field(default="0.0.0.0", alias="ORBITUNE_HOST")
    port: int = Field(default=8000, alias="ORBITUNE_PORT")
    cors_origins_raw: str = Field(
        default="http://localhost:5173,http://127.0.0.1:5173",
        alias="ORBITUNE_CORS_ORIGINS",
    )
    max_file_size_mb: int = Field(default=150, alias="ORBITUNE_MAX_FILE_SIZE_MB")
    job_ttl_seconds: int = Field(default=3600, alias="ORBITUNE_JOB_TTL_SECONDS")
    temp_dir: Path = Field(default=Path("./tmp_orbitune_jobs"), alias="ORBITUNE_TEMP_DIR")

    default_demucs_model: str = Field(
        default="htdemucs_6s",
        alias="ORBITUNE_DEFAULT_DEMUCS_MODEL",
    )
    demucs_device: str = Field(default="auto", alias="ORBITUNE_DEMUCS_DEVICE")

    replicate_api_token: str = Field(default="", alias="REPLICATE_API_TOKEN")
    replicate_demucs_version: str = Field(
        default="25a173108cff36ef9f80f854c162d01df9e6528be17579d48115852157fb874e",
        alias="REPLICATE_DEMUCS_VERSION",
    )

    @property
    def cors_origins(self) -> List[str]:
        return [origin.strip() for origin in self.cors_origins_raw.split(",") if origin.strip()]

    @property
    def max_file_size_bytes(self) -> int:
        return self.max_file_size_mb * 1024 * 1024


settings = Settings()
