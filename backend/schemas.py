"""Pydantic API contracts for Orbitune stem separation."""

from __future__ import annotations

from datetime import datetime
from enum import Enum
from typing import Dict, List, Optional

from pydantic import BaseModel, Field


class StemId(str, Enum):
    VOCALS = "vocals"
    INSTRUMENTAL = "instrumental"
    DRUMS = "drums"
    BASS = "bass"
    SYNTH_PADS = "synth_pads"
    PIANO_KEYS = "piano_keys"
    GUITAR_OTHER = "guitar_other"


class SeparationBackendMode(str, Enum):
    LOCAL_DEMUCS = "local_demucs"
    CLOUD_REPLICATE = "cloud_replicate"


class DemucsModelVariant(str, Enum):
    HTDEMUCS_6S = "htdemucs_6s"
    HTDEMUCS = "htdemucs"


class JobStage(str, Enum):
    QUEUED = "queued"
    VALIDATING = "validating"
    SEPARATING = "separating"
    RENDERING_STEMS = "rendering_stems"
    COMPLETED = "completed"
    FAILED = "failed"
    CANCELLED = "cancelled"


class StemOutputInfo(BaseModel):
    stem_id: StemId
    label: str
    source_mapping: str
    download_url: str
    duration_seconds: float
    sample_rate: int
    size_bytes: int


class SeparationJobResponse(BaseModel):
    job_id: str
    status: JobStage
    progress: int = Field(ge=0, le=100)
    message: str
    filename: str
    model: DemucsModelVariant
    backend_mode: SeparationBackendMode
    requested_stems: List[StemId]
    stems: List[StemOutputInfo] = Field(default_factory=list)
    zip_download_url: Optional[str] = None
    error: Optional[str] = None
    created_at: datetime
    updated_at: datetime


class HealthResponse(BaseModel):
    service: str = "Orbitune Audio Separation API"
    status: str
    demucs_available: bool
    torch_device: str
    replicate_configured: bool
    supported_formats: List[str]
    max_file_size_mb: int
    model_stem_mappings: Dict[str, Dict[str, str]]
