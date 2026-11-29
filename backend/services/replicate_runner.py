"""Optional Cloud API runner proxying Demucs separation to Replicate."""

from __future__ import annotations

import base64
import time
import zipfile
from pathlib import Path
from typing import Dict, List

import httpx
import numpy as np
import soundfile as sf

from config import settings
from schemas import DemucsModelVariant, JobStage, StemId, StemOutputInfo
from services.job_store import JobStore
from services.stem_mapper import STEM_LABELS, map_demucs_outputs


def _guess_mime(path: Path) -> str:
    ext = path.suffix.lower()
    if ext == ".wav":
        return "audio/wav"
    if ext == ".flac":
        return "audio/flac"
    return "audio/mpeg"


def run_replicate_job(
    job_id: str,
    input_path: Path,
    model_variant: DemucsModelVariant,
    requested_stems: List[StemId],
    store: JobStore,
) -> None:
    """Run stem separation on Replicate Cloud API and map into Orbitune stems."""
    record = store.get(job_id)
    if not record or record.cancelled:
        return

    token = settings.replicate_api_token.strip()
    if not token:
        store.update(
            job_id,
            status=JobStage.FAILED,
            progress=0,
            message="Cloud API token not configured",
            error="Set REPLICATE_API_TOKEN in backend/.env to use Cloud Replicate mode.",
        )
        return

    headers = {
        "Authorization": f"Bearer {token}",
        "Content-Type": "application/json",
    }

    try:
        store.update(
            job_id,
            status=JobStage.VALIDATING,
            progress=12,
            message="Uploading track to Replicate Cloud Demucs...",
        )

        raw_bytes = input_path.read_bytes()
        data_uri = f"data:{_guess_mime(input_path)};base64,{base64.b64encode(raw_bytes).decode('ascii')}"

        payload = {
            "version": settings.replicate_demucs_version,
            "input": {
                "audio": data_uri,
                "model_name": model_variant.value,
                "output_format": "wav",
            },
        }

        with httpx.Client(timeout=60.0) as client:
            resp = client.post("https://api.replicate.com/v1/predictions", headers=headers, json=payload)
            if resp.status_code >= 400:
                raise RuntimeError(f"Replicate API error ({resp.status_code}): {resp.text}")
            prediction = resp.json()
            poll_url = prediction["urls"]["get"]

            store.update(
                job_id,
                status=JobStage.SEPARATING,
                progress=32,
                message="Cloud GPU orbit active — separating stems...",
            )

            while True:
                if store.get(job_id).cancelled:
                    return
                status_resp = client.get(poll_url, headers=headers)
                status_resp.raise_for_status()
                data = status_resp.json()
                state = data.get("status")
                if state == "succeeded":
                    output = data.get("output") or {}
                    break
                if state in ("failed", "canceled"):
                    raise RuntimeError(data.get("error") or f"Replicate job {state}")
                time.sleep(2.0)

            store.update(
                job_id,
                status=JobStage.RENDERING_STEMS,
                progress=74,
                message="Downloading cloud stems & building Orbitune mixer tracks...",
            )

            raw_stems: Dict[str, np.ndarray] = {}
            sample_rate = 44100
            for stem_key, stem_url in output.items():
                if not stem_url:
                    continue
                audio_resp = client.get(stem_url, timeout=120.0)
                audio_resp.raise_for_status()
                tmp_dl = record.work_dir / f"cloud_{stem_key}.wav"
                tmp_dl.write_bytes(audio_resp.content)
                arr, sr = sf.read(str(tmp_dl), dtype="float32", always_2d=True)
                sample_rate = int(sr)
                raw_stems[stem_key] = arr.T

        if not raw_stems:
            raise RuntimeError("Replicate returned empty stem outputs.")

        output_dir = record.work_dir / "stems"
        output_dir.mkdir(parents=True, exist_ok=True)
        stem_infos: List[StemOutputInfo] = []
        stem_files: Dict[str, Path] = {}

        for stem_id in requested_stems:
            audio_arr, source_mapping = map_demucs_outputs(
                raw_stems=raw_stems,
                sample_rate=sample_rate,
                model_variant=model_variant,
                requested_stem=stem_id,
            )
            out_path = output_dir / f"{stem_id.value}.wav"
            sf.write(str(out_path), audio_arr.T, sample_rate, subtype="PCM_16")
            duration_sec = float(audio_arr.shape[1]) / float(sample_rate)
            stem_files[stem_id.value] = out_path
            stem_infos.append(
                StemOutputInfo(
                    stem_id=stem_id,
                    label=STEM_LABELS[stem_id],
                    source_mapping=source_mapping,
                    download_url=f"/api/jobs/{job_id}/stems/{stem_id.value}",
                    duration_seconds=round(duration_sec, 3),
                    sample_rate=sample_rate,
                    size_bytes=out_path.stat().st_size,
                )
            )

        zip_path = record.work_dir / "orbitune_stems.zip"
        with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            for stem_key, file_path in stem_files.items():
                zf.write(file_path, arcname=f"{Path(record.filename).stem}_{stem_key}.wav")

        store.update(
            job_id,
            status=JobStage.COMPLETED,
            progress=100,
            message="Cloud separation complete",
            stems=stem_infos,
            zip_path=zip_path,
            stem_files=stem_files,
        )
    except Exception as exc:
        store.update(
            job_id,
            status=JobStage.FAILED,
            progress=0,
            message="Cloud separation failed",
            error=str(exc),
        )
