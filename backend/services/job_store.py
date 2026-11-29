"""In-memory job store and TTL temp directory cleanup for Orbitune."""

from __future__ import annotations

import shutil
import threading
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Dict, List, Optional

from schemas import DemucsModelVariant, JobStage, SeparationBackendMode, SeparationJobResponse, StemId, StemOutputInfo


class JobRecord:
    """Mutable job state protected by JobStore lock."""

    def __init__(
        self,
        job_id: str,
        filename: str,
        work_dir: Path,
        model: DemucsModelVariant,
        backend_mode: SeparationBackendMode,
        requested_stems: List[StemId],
    ) -> None:
        now = datetime.now(timezone.utc)
        self.job_id = job_id
        self.filename = filename
        self.work_dir = work_dir
        self.model = model
        self.backend_mode = backend_mode
        self.requested_stems = requested_stems
        self.status = JobStage.QUEUED
        self.progress = 0
        self.message = "Queued for orbital processing"
        self.stems: List[StemOutputInfo] = []
        self.zip_path: Optional[Path] = None
        self.stem_files: Dict[str, Path] = {}
        self.error: Optional[str] = None
        self.cancelled = False
        self.created_at = now
        self.updated_at = now

    def to_response(self) -> SeparationJobResponse:
        zip_url = f"/api/jobs/{self.job_id}/download-zip" if self.zip_path and self.zip_path.exists() else None
        return SeparationJobResponse(
            job_id=self.job_id,
            status=self.status,
            progress=self.progress,
            message=self.message,
            filename=self.filename,
            model=self.model,
            backend_mode=self.backend_mode,
            requested_stems=self.requested_stems,
            stems=self.stems,
            zip_download_url=zip_url,
            error=self.error,
            created_at=self.created_at,
            updated_at=self.updated_at,
        )


class JobStore:
    """Thread-safe registry for separation jobs and temp artifact lifecycle."""

    def __init__(self, base_temp_dir: Path, ttl_seconds: int = 3600) -> None:
        self.base_temp_dir = base_temp_dir
        self.ttl_seconds = ttl_seconds
        self._lock = threading.RLock()
        self._jobs: Dict[str, JobRecord] = {}
        self.base_temp_dir.mkdir(parents=True, exist_ok=True)

    def create(
        self,
        job_id: str,
        filename: str,
        model: DemucsModelVariant,
        backend_mode: SeparationBackendMode,
        requested_stems: List[StemId],
    ) -> JobRecord:
        work_dir = self.base_temp_dir / job_id
        work_dir.mkdir(parents=True, exist_ok=True)
        record = JobRecord(
            job_id=job_id,
            filename=filename,
            work_dir=work_dir,
            model=model,
            backend_mode=backend_mode,
            requested_stems=requested_stems,
        )
        with self._lock:
            self._jobs[job_id] = record
        return record

    def get(self, job_id: str) -> Optional[JobRecord]:
        with self._lock:
            return self._jobs.get(job_id)

    def update(
        self,
        job_id: str,
        *,
        status: Optional[JobStage] = None,
        progress: Optional[int] = None,
        message: Optional[str] = None,
        error: Optional[str] = None,
        stems: Optional[List[StemOutputInfo]] = None,
        zip_path: Optional[Path] = None,
        stem_files: Optional[Dict[str, Path]] = None,
    ) -> None:
        with self._lock:
            record = self._jobs.get(job_id)
            if not record:
                return
            if status is not None:
                record.status = status
            if progress is not None:
                record.progress = max(0, min(100, progress))
            if message is not None:
                record.message = message
            if error is not None:
                record.error = error
            if stems is not None:
                record.stems = stems
            if zip_path is not None:
                record.zip_path = zip_path
            if stem_files is not None:
                record.stem_files = stem_files
            record.updated_at = datetime.now(timezone.utc)

    def cancel(self, job_id: str) -> bool:
        with self._lock:
            record = self._jobs.get(job_id)
            if not record:
                return False
            record.cancelled = True
            record.status = JobStage.CANCELLED
            record.message = "Job cancelled by user"
            record.updated_at = datetime.now(timezone.utc)
            return True

    def cleanup_expired(self) -> int:
        cutoff = datetime.now(timezone.utc) - timedelta(seconds=self.ttl_seconds)
        removed = 0
        with self._lock:
            expired_ids = [
                jid for jid, rec in self._jobs.items() if rec.updated_at < cutoff
            ]
            for jid in expired_ids:
                rec = self._jobs.pop(jid)
                if rec.work_dir.exists():
                    shutil.rmtree(rec.work_dir, ignore_errors=True)
                removed += 1
        return removed

    def cleanup_all(self) -> None:
        with self._lock:
            for rec in self._jobs.values():
                if rec.work_dir.exists():
                    shutil.rmtree(rec.work_dir, ignore_errors=True)
            self._jobs.clear()
