"""Orbitune FastAPI Application — Stem Separation API."""

from __future__ import annotations

import asyncio
import json
import uuid
from contextlib import asynccontextmanager, suppress
from pathlib import Path
from typing import List

from fastapi import BackgroundTasks, FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse

from config import settings
from schemas import (
    DemucsModelVariant,
    HealthResponse,
    SeparationBackendMode,
    SeparationJobResponse,
    StemId,
)
from services.demucs_runner import detect_demucs_capabilities, run_local_demucs_job
from services.job_store import JobStore
from services.replicate_runner import run_replicate_job
from services.stem_mapper import MODEL_MAPPING_DESCRIPTIONS

ALLOWED_EXTENSIONS = {".mp3", ".wav", ".flac", ".m4a", ".ogg", ".aac"}
job_store = JobStore(base_temp_dir=settings.temp_dir, ttl_seconds=settings.job_ttl_seconds)


async def _periodic_cleanup_loop() -> None:
    while True:
        await asyncio.sleep(300)
        job_store.cleanup_expired()


@asynccontextmanager
async def lifespan(_: FastAPI):
    cleanup_task = asyncio.create_task(_periodic_cleanup_loop())
    try:
        yield
    finally:
        cleanup_task.cancel()
        with suppress(asyncio.CancelledError):
            await cleanup_task
        job_store.cleanup_all()


app = FastAPI(
    title="Orbitune Audio Stem Separation API",
    version="1.0.0",
    description="FastAPI + Demucs stem separation service for Orbitune.",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def _parse_requested_stems(raw_stems: str) -> List[StemId]:
    try:
        parsed = json.loads(raw_stems)
        if not isinstance(parsed, list) or not parsed:
            raise ValueError("At least one stem must be selected.")
        stems = [StemId(item) for item in parsed]
        # Preserve unique order
        return list(dict.fromkeys(stems))
    except Exception as exc:
        raise HTTPException(status_code=422, detail=f"Invalid stems payload: {exc}") from exc


@app.get("/api/health", response_model=HealthResponse)
async def health() -> HealthResponse:
    caps = detect_demucs_capabilities()
    return HealthResponse(
        status="ok",
        demucs_available=bool(caps["available"]),
        torch_device=str(caps["device"]),
        replicate_configured=bool(settings.replicate_api_token.strip()),
        supported_formats=sorted(ALLOWED_EXTENSIONS),
        max_file_size_mb=settings.max_file_size_mb,
        model_stem_mappings=MODEL_MAPPING_DESCRIPTIONS,
    )


@app.post("/api/separate", response_model=SeparationJobResponse, status_code=202)
async def create_separation_job(
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    stems: str = Form(...),
    model: DemucsModelVariant = Form(DemucsModelVariant.HTDEMUCS_6S),
    backend_mode: SeparationBackendMode = Form(SeparationBackendMode.LOCAL_DEMUCS),
) -> SeparationJobResponse:
    if not file.filename:
        raise HTTPException(status_code=400, detail="Uploaded file must have a filename.")

    ext = Path(file.filename).suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=415,
            detail=f"Unsupported audio format '{ext}'. Allowed formats: .mp3, .wav, .flac.",
        )

    requested_stems = _parse_requested_stems(stems)
    job_id = uuid.uuid4().hex[:12]
    record = job_store.create(
        job_id=job_id,
        filename=Path(file.filename).name,
        model=model,
        backend_mode=backend_mode,
        requested_stems=requested_stems,
    )

    input_path = record.work_dir / f"input{ext}"
    total_written = 0
    try:
        with input_path.open("wb") as out:
            while chunk := await file.read(1024 * 1024):
                total_written += len(chunk)
                if total_written > settings.max_file_size_bytes:
                    raise HTTPException(
                        status_code=413,
                        detail=f"File exceeds {settings.max_file_size_mb} MB limit.",
                    )
                out.write(chunk)
    except HTTPException:
        job_store.cancel(job_id)
        raise
    except Exception as exc:
        job_store.cancel(job_id)
        raise HTTPException(status_code=500, detail=f"Failed to store upload: {exc}") from exc

    if total_written == 0:
        job_store.cancel(job_id)
        raise HTTPException(status_code=400, detail="Uploaded audio file is empty.")

    if backend_mode == SeparationBackendMode.CLOUD_REPLICATE:
        background_tasks.add_task(
            run_replicate_job,
            job_id,
            input_path,
            model,
            requested_stems,
            job_store,
        )
    else:
        background_tasks.add_task(
            run_local_demucs_job,
            job_id,
            input_path,
            model,
            requested_stems,
            job_store,
        )

    return record.to_response()


@app.get("/api/jobs/{job_id}", response_model=SeparationJobResponse)
async def get_job_status(job_id: str) -> SeparationJobResponse:
    record = job_store.get(job_id)
    if not record:
        raise HTTPException(status_code=404, detail="Separation job not found or expired.")
    return record.to_response()


@app.post("/api/jobs/{job_id}/cancel", response_model=SeparationJobResponse)
async def cancel_job(job_id: str) -> SeparationJobResponse:
    if not job_store.cancel(job_id):
        raise HTTPException(status_code=404, detail="Separation job not found.")
    record = job_store.get(job_id)
    assert record is not None
    return record.to_response()


@app.get("/api/jobs/{job_id}/stems/{stem_id}")
async def download_stem(job_id: str, stem_id: StemId) -> FileResponse:
    record = job_store.get(job_id)
    if not record:
        raise HTTPException(status_code=404, detail="Separation job not found or expired.")
    stem_path = record.stem_files.get(stem_id.value)
    if not stem_path or not stem_path.exists():
        raise HTTPException(status_code=404, detail=f"Stem '{stem_id.value}' is not available.")

    download_name = f"{Path(record.filename).stem}_{stem_id.value}.wav"
    return FileResponse(
        path=stem_path,
        media_type="audio/wav",
        filename=download_name,
    )


@app.get("/api/jobs/{job_id}/download-zip")
async def download_zip(job_id: str) -> FileResponse:
    record = job_store.get(job_id)
    if not record or not record.zip_path or not record.zip_path.exists():
        raise HTTPException(status_code=404, detail="Stem ZIP archive not ready or expired.")

    download_name = f"{Path(record.filename).stem}_orbitune_stems.zip"
    return FileResponse(
        path=record.zip_path,
        media_type="application/zip",
        filename=download_name,
    )
