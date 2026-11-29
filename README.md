# Orbitune

A local stem-separation studio: drop in a track, pick the channels you want, and get
vocals, drums, bass, guitar, piano, synth and a vocal-free instrumental back as separate
WAV files — playable in a built-in mixer that never uploads your audio anywhere.

## Screenshots

| Light | Dark |
|---|---|
| ![Orbitune in light mode](frontend/public/orbitune-light.png) | ![Orbitune in dark mode](frontend/public/orbitune-dark.png) |

The interface ships with a warm light theme and a matching dark theme; the toggle sits in
the top bar and the choice is remembered between sessions.

## Two engines

| | Browser DSP | Local AI |
|---|---|---|
| Runs in | This browser tab (Web Audio) | Python API on `127.0.0.1:8000` |
| Method | Mid/Side matrix + band filtering | Demucs neural model (PyTorch) |
| Separation quality | Approximate; instruments share one residual | Real source separation |
| Needs the backend | No — works fully offline | Yes |
| Speed | A few seconds | Minutes on CPU |

The app checks `/api/health` and selects **Local AI** automatically when the API is
running with Demucs available. Otherwise it stays on **Browser DSP**.

## Channels

Up to seven: Vocals, Instrumental, Drums, Bass, Synth / Pads, Piano / Keys, Guitar / Other.

- `htdemucs_6s` (default) returns vocals, drums, bass, piano, guitar and "other" natively;
  Synth / Pads maps to `other`, and Instrumental is the phase-locked sum of every non-vocal
  stem.
- `htdemucs` returns vocals, drums, bass and "other"; piano, synth and guitar are derived
  from `other` with complementary spectral bands.

## Requirements

- **Node.js 20+** (developed on 24.x) and npm.
- **Python 3.11–3.13** for Local AI (developed on 3.13).
- ~2 GB disk for Torch + Demucs, plus model weights (~50 MB for `htdemucs_6s`).
- No ffmpeg install needed: `imageio-ffmpeg` ships a binary that the backend copies into
  `backend/.bin/`.
- Windows launcher included; macOS/Linux follow the manual steps below.

## Quick start (Windows)

```bat
start-orbitune.bat
```

The launcher installs frontend dependencies if missing, starts the separation API when
`backend\.venv` exists, waits for Vite to answer, then opens
<http://127.0.0.1:5173>.

## Manual setup

### Backend (Local AI)

```bash
cd backend
python -m venv .venv
# Windows: .venv\Scripts\activate        macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
uvicorn main:app --host 127.0.0.1 --port 8000
```

Model weights are downloaded from the Hugging Face hub the first time a model is used
(`adefossez/HTDemucs-6s`), then cached in `~/.cache/huggingface`. After that, separation is
fully offline.

### Frontend

```bash
cd frontend
npm install
npm run dev      # http://127.0.0.1:5173, API proxied to 127.0.0.1:8000
npm run build    # type-check + production build into dist/
```

## API

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/health` | Service status, Demucs availability, torch device |
| `POST` | `/api/separate` | Upload audio (`file`, `stems`, `model`, `backend_mode`) → `202` job |
| `GET` | `/api/jobs/{job_id}` | Job status, progress and stem list |
| `POST` | `/api/jobs/{job_id}/cancel` | Cancel a running job |
| `GET` | `/api/jobs/{job_id}/stems/{stem_id}` | Download one stem as 16-bit WAV |
| `GET` | `/api/jobs/{job_id}/download-zip` | Download all requested stems as a ZIP |

Accepted input: `.mp3`, `.wav`, `.flac`, `.m4a`, `.ogg`, `.aac` up to 150 MB.
Jobs and their temporary files are removed one hour after creation.

## Configuration

Backend settings are read from environment variables or `backend/.env`:

| Variable | Default | Meaning |
|---|---|---|
| `ORBITUNE_PORT` | `8000` | API port |
| `ORBITUNE_HOST` | `0.0.0.0` | API bind address (use `127.0.0.1` for loopback only) |
| `ORBITUNE_CORS_ORIGINS` | `http://localhost:5173,http://127.0.0.1:5173` | Allowed origins |
| `ORBITUNE_MAX_FILE_SIZE_MB` | `150` | Upload limit |
| `ORBITUNE_JOB_TTL_SECONDS` | `3600` | Temp artifact lifetime |
| `ORBITUNE_TEMP_DIR` | `./tmp_orbitune_jobs` | Job workspace |
| `ORBITUNE_DEFAULT_DEMUCS_MODEL` | `htdemucs_6s` | Default model |
| `ORBITUNE_DEMUCS_DEVICE` | `auto` | `auto`, `cpu`, `cuda` or `mps` |

## Project layout

```
backend/            FastAPI service
  main.py           HTTP routes, background job dispatch
  config.py         Environment settings
  services/         Demucs runner, stem mapping, job store
frontend/           React + Vite UI
  src/audio/        Web Audio engine, DSP fallback, WAV encoder
  src/components/   Setup, processing and mixer views
  src/theme/        Light/dark theme provider
start-orbitune.bat  Windows launcher
```

## Notes and limits

- Local AI is CPU-bound by default: expect roughly 2× the track duration per separation on
  CPU, much faster with CUDA or Apple MPS.
- `htdemucs_6s` is strongest on vocals, drums and bass; piano and guitar are the least
  reliable of its six outputs because they rely on additional training data.
- Browser DSP cannot separate two sources that share both frequency range and stereo
  position — it is a fast preview, not a substitute for the neural model.
- Audio stays on this machine: uploads live in the job temp directory and are deleted with
  the job. Nothing is sent to a cloud service.
