"""Local Demucs neural stem separation runner using Demucs + torchaudio/soundfile."""

from __future__ import annotations

import os
import shutil
import zipfile
from pathlib import Path
from typing import Dict, List

import numpy as np
import soundfile as sf

from config import settings
from schemas import DemucsModelVariant, JobStage, StemId, StemOutputInfo
from services.job_store import JobStore
from services.stem_mapper import STEM_LABELS, map_demucs_outputs


def _ensure_ffmpeg_on_path() -> str:
    """Demucs 4.1 decodes through ffmpeg for every format, so make sure one exists.

    A system install wins. Otherwise the ffmpeg binary shipped by the
    ``imageio-ffmpeg`` wheel is copied into ``backend/.bin`` and put on PATH, so the
    app works on a machine where ffmpeg was never installed.
    """
    found = shutil.which("ffmpeg")
    if found:
        return found

    try:
        import imageio_ffmpeg
    except ImportError:
        return ""

    source = Path(imageio_ffmpeg.get_ffmpeg_exe())
    bin_dir = Path(__file__).resolve().parent.parent / ".bin"
    bin_dir.mkdir(parents=True, exist_ok=True)
    target = bin_dir / ("ffmpeg.exe" if os.name == "nt" else "ffmpeg")
    try:
        if not target.exists() or target.stat().st_size != source.stat().st_size:
            shutil.copy2(source, target)
        target.chmod(0o755)
    except OSError:
        return ""

    os.environ["PATH"] = f"{bin_dir}{os.pathsep}{os.environ.get('PATH', '')}"
    return str(target)


FFMPEG_PATH = _ensure_ffmpeg_on_path()


def detect_demucs_capabilities() -> Dict[str, object]:
    """Check whether torch + demucs are installed and pick best compute device."""
    try:
        import torch  # noqa: F401
        import demucs.pretrained  # noqa: F401

        if settings.demucs_device != "auto":
            device = settings.demucs_device
        elif torch.cuda.is_available():
            device = "cuda"
        elif hasattr(torch.backends, "mps") and torch.backends.mps.is_available():
            device = "mps"
        else:
            device = "cpu"
        return {"available": True, "device": device}
    except Exception:
        return {"available": False, "device": "unavailable"}


_SOUNDFILE_SUFFIXES = {".wav", ".flac", ".ogg", ".mp3", ".opus", ".aiff", ".aif"}


def _linear_resample(wav, orig_sr: int, target_sr: int):
    import torch

    if orig_sr == target_sr or wav.shape[1] == 0:
        return wav
    new_len = max(1, int(round(wav.shape[1] * target_sr / orig_sr)))
    idx = torch.linspace(0, wav.shape[1] - 1, new_len)
    lo = torch.floor(idx).long()
    hi = torch.clamp(lo + 1, max=wav.shape[1] - 1)
    frac = idx - lo
    return wav[:, lo] * (1 - frac) + wav[:, hi] * frac


def _load_with_soundfile(input_path: Path, target_sr: int):
    import torch

    data, sr = sf.read(str(input_path), dtype="float32", always_2d=True)
    if data.shape[1] == 1:
        data = np.repeat(data, 2, axis=1)
    elif data.shape[1] > 2:
        data = data[:, :2]
    wav = torch.from_numpy(np.ascontiguousarray(data.T))
    return _linear_resample(wav, sr, target_sr)


def _load_with_ffmpeg_cli(input_path: Path, target_sr: int):
    """Decode through ffmpeg itself: no ffprobe, no TorchCodec."""
    import subprocess

    import torch

    if not FFMPEG_PATH:
        raise RuntimeError("no ffmpeg binary available (pip install imageio-ffmpeg)")
    cmd = [
        FFMPEG_PATH,
        "-nostdin",
        "-v",
        "error",
        "-i",
        str(input_path),
        "-map",
        "0:a:0",
        "-f",
        "f32le",
        "-acodec",
        "pcm_f32le",
        "-ac",
        "2",
        "-ar",
        str(target_sr),
        "pipe:1",
    ]
    proc = subprocess.run(cmd, capture_output=True)
    if proc.returncode != 0 or not proc.stdout:
        detail = proc.stderr.decode("utf-8", "ignore").strip()[:300]
        raise RuntimeError(detail or "ffmpeg returned no audio")
    samples = np.frombuffer(proc.stdout, dtype=np.float32)
    usable = (samples.size // 2) * 2
    samples = samples[:usable].reshape(-1, 2).T
    return torch.from_numpy(np.ascontiguousarray(samples))


def _load_audio_for_demucs(input_path: Path, target_sr: int) -> "torch.Tensor":
    """Decode any supported file to a (2, samples) tensor at target_sr.

    Demucs 4.1's own reader shells out to ffprobe *and* ffmpeg, and torchaudio
    2.9+ dropped ``torchaudio.load`` in favour of TorchCodec. Neither can be
    relied on, so decoding happens here: soundfile for the formats it reads
    natively, ffmpeg for everything else.
    """
    suffix = input_path.suffix.lower()
    errors: List[str] = []

    if suffix in _SOUNDFILE_SUFFIXES:
        try:
            return _load_with_soundfile(input_path, target_sr)
        except Exception as exc:
            errors.append(f"soundfile: {exc}")

    try:
        return _load_with_ffmpeg_cli(input_path, target_sr)
    except Exception as exc:
        errors.append(f"ffmpeg: {exc}")

    if suffix not in _SOUNDFILE_SUFFIXES:
        try:
            return _load_with_soundfile(input_path, target_sr)
        except Exception as exc:
            errors.append(f"soundfile: {exc}")

    raise RuntimeError(f"Could not decode {input_path.name}. " + " | ".join(errors))


def run_local_demucs_job(
    job_id: str,
    input_path: Path,
    model_variant: DemucsModelVariant,
    requested_stems: List[StemId],
    store: JobStore,
) -> None:
    """Execute Demucs separation synchronously inside a worker thread."""
    record = store.get(job_id)
    if not record or record.cancelled:
        return

    try:
        import torch
        from demucs.apply import apply_model
        from demucs.pretrained import get_model
    except ImportError as exc:
        store.update(
            job_id,
            status=JobStage.FAILED,
            progress=0,
            message="Demucs dependencies are not installed on this server",
            error=f"Missing Python packages (torch/torchaudio/demucs): {exc}",
        )
        return

    try:
        store.update(
            job_id,
            status=JobStage.VALIDATING,
            progress=10,
            message=f"Loading {model_variant.value} neural separation model...",
        )

        caps = detect_demucs_capabilities()
        device = str(caps["device"])
        model = get_model(model_variant.value)
        model.to(device)
        model.eval()

        if store.get(job_id).cancelled:
            return

        store.update(
            job_id,
            status=JobStage.SEPARATING,
            progress=28,
            message=f"Decoding & separating audio on {device.upper()} ({model_variant.value})...",
        )

        wav = _load_audio_for_demucs(input_path, model.samplerate)
        ref = wav.mean(0)
        wav_norm = (wav - ref.mean()) / (ref.std() + 1e-8)

        with torch.no_grad():
            sources = apply_model(
                model,
                wav_norm[None],
                device=device,
                shifts=1,
                split=True,
                overlap=0.25,
                progress=False,
            )[0]

        sources = sources * (ref.std() + 1e-8) + ref.mean()

        if store.get(job_id).cancelled:
            return

        store.update(
            job_id,
            status=JobStage.RENDERING_STEMS,
            progress=76,
            message="Mapping & encoding requested stems to 24-bit/float WAV...",
        )

        raw_stems: Dict[str, np.ndarray] = {}
        for idx, source_name in enumerate(model.sources):
            raw_stems[source_name] = sources[idx].detach().cpu().numpy().astype(np.float32)

        output_dir = record.work_dir / "stems"
        output_dir.mkdir(parents=True, exist_ok=True)

        stem_infos: List[StemOutputInfo] = []
        stem_files: Dict[str, Path] = {}
        total_stems = max(1, len(requested_stems))

        for idx, stem_id in enumerate(requested_stems):
            if store.get(job_id).cancelled:
                return

            audio_arr, source_mapping = map_demucs_outputs(
                raw_stems=raw_stems,
                sample_rate=model.samplerate,
                model_variant=model_variant,
                requested_stem=stem_id,
            )

            out_path = output_dir / f"{stem_id.value}.wav"
            # soundfile expects (samples, channels)
            sf.write(str(out_path), audio_arr.T, model.samplerate, subtype="PCM_16")

            duration_sec = float(audio_arr.shape[1]) / float(model.samplerate)
            size_bytes = out_path.stat().st_size

            stem_files[stem_id.value] = out_path
            stem_infos.append(
                StemOutputInfo(
                    stem_id=stem_id,
                    label=STEM_LABELS[stem_id],
                    source_mapping=source_mapping,
                    download_url=f"/api/jobs/{job_id}/stems/{stem_id.value}",
                    duration_seconds=round(duration_sec, 3),
                    sample_rate=int(model.samplerate),
                    size_bytes=size_bytes,
                )
            )
            step_progress = 76 + int(((idx + 1) / total_stems) * 18)
            store.update(job_id, progress=step_progress)

        zip_path = record.work_dir / "orbitune_stems.zip"
        with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            for stem_key, file_path in stem_files.items():
                zf.write(file_path, arcname=f"{Path(record.filename).stem}_{stem_key}.wav")

        store.update(
            job_id,
            status=JobStage.COMPLETED,
            progress=100,
            message="Orbital stem separation complete",
            stems=stem_infos,
            zip_path=zip_path,
            stem_files=stem_files,
        )
    except Exception as exc:
        store.update(
            job_id,
            status=JobStage.FAILED,
            progress=0,
            message="Separation failed during neural processing",
            error=str(exc),
        )
