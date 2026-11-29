import { extractWaveformPeaks } from '../audio/wavEncoder';
import { STEM_MAP } from '../constants/stems';
import type {
  ApiSeparationJob,
  BackendHealth,
  DemucsModelVariant,
  ProcessingProgress,
  StemId,
  StemTrackState,
} from '../types/audio';

const API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, '') ?? '';

export function resolveApiUrl(path: string): string {
  if (path.startsWith('http://') || path.startsWith('https://')) return path;
  return `${API_BASE}${path}`;
}

export async function checkBackendHealth(signal?: AbortSignal): Promise<BackendHealth> {
  try {
    const resp = await fetch(resolveApiUrl('/api/health'), { signal });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }
    const data = await resp.json();
    return {
      available: true,
      demucsAvailable: Boolean(data.demucs_available),
      torchDevice: String(data.torch_device || 'cpu'),
      maxFileSizeMb: Number(data.max_file_size_mb || 150),
      checkedAt: Date.now(),
    };
  } catch {
    return {
      available: false,
      demucsAvailable: false,
      torchDevice: 'offline',
      maxFileSizeMb: 150,
      checkedAt: Date.now(),
    };
  }
}

export interface RemoteSeparationResult {
  stems: StemTrackState[];
  zipDownloadUrl: string | null;
}

export async function runBackendSeparation(params: {
  file: File;
  selectedStems: StemId[];
  model: DemucsModelVariant;
  onProgress: (progress: ProcessingProgress) => void;
  signal: AbortSignal;
}): Promise<RemoteSeparationResult> {
  const { file, selectedStems, model, onProgress, signal } = params;

  onProgress({
    progress: 6,
    stageLabel: 'Sending to Local AI Engine',
    detail: `Transferring ${file.name} (${(file.size / (1024 * 1024)).toFixed(1)} MB) to 127.0.0.1...`,
  });

  const formData = new FormData();
  formData.append('file', file);
  formData.append('stems', JSON.stringify(selectedStems));
  formData.append('model', model);
  formData.append('backend_mode', 'local_demucs');

  const createResp = await fetch(resolveApiUrl('/api/separate'), {
    method: 'POST',
    body: formData,
    signal,
  });

  if (!createResp.ok) {
    // The Vite proxy answers 5xx when the Python service is down, so report the
    // cause the user can act on instead of the proxy status.
    let detail =
      createResp.status >= 500
        ? 'The local API at 127.0.0.1:8000 did not answer. Start backend/main.py, then try again.'
        : `Server rejected upload (HTTP ${createResp.status})`;
    try {
      const errBody = await createResp.json();
      if (errBody?.detail) detail = String(errBody.detail);
    } catch {
      // ignore non-JSON body
    }
    throw new Error(detail);
  }

  let job: ApiSeparationJob = await createResp.json();

  const abortHandler = () => {
    void fetch(resolveApiUrl(`/api/jobs/${job.job_id}/cancel`), { method: 'POST' }).catch(() => {});
  };
  signal.addEventListener('abort', abortHandler, { once: true });

  try {
    while (job.status !== 'completed') {
      if (signal.aborted) {
        throw new DOMException('Separation cancelled by user', 'AbortError');
      }
      if (job.status === 'failed') {
        throw new Error(job.error || job.message || 'Backend separation failed.');
      }
      if (job.status === 'cancelled') {
        throw new DOMException('Separation cancelled', 'AbortError');
      }

      onProgress({
        progress: Math.max(10, Math.min(94, job.progress)),
        stageLabel:
          job.status === 'validating'
            ? 'Loading Neural Weights'
            : job.status === 'separating'
              ? `Separating (${model})`
              : job.status === 'rendering_stems'
                ? 'Rendering Stems'
                : 'Queued Locally',
        detail: job.message,
      });

      await new Promise((resolve) => setTimeout(resolve, 900));
      const pollResp = await fetch(resolveApiUrl(`/api/jobs/${job.job_id}`), { signal });
      if (!pollResp.ok) {
        throw new Error(`Lost connection while polling job ${job.job_id}`);
      }
      job = await pollResp.json();
    }

    onProgress({
      progress: 96,
      stageLabel: 'Hydrating Studio Mixer',
      detail: `Decoding ${job.stems.length} separated WAV stems into Web Audio buffers...`,
    });

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const decodeCtx = new AudioCtx();
    const hasIndividualBacking = selectedStems.some((s) =>
      ['drums', 'bass', 'synth_pads', 'piano_keys', 'guitar_other'].includes(s)
    );

    try {
      const tracks: StemTrackState[] = await Promise.all(
        job.stems.map(async (item) => {
          const audioResp = await fetch(resolveApiUrl(item.download_url), { signal });
          if (!audioResp.ok) {
            throw new Error(`Failed to download stem ${item.label}`);
          }
          const arrBuf = await audioResp.arrayBuffer();
          const buffer = await decodeCtx.decodeAudioData(arrBuf);
          const meta = STEM_MAP[item.stem_id];
          return {
            id: item.stem_id,
            label: item.label,
            accentHex: meta.accentHex,
            sourceMapping: item.source_mapping,
            buffer,
            peaks: extractWaveformPeaks(buffer),
            volume: 1.0,
            muted: item.stem_id === 'instrumental' && hasIndividualBacking,
            soloed: false,
            downloadUrl: resolveApiUrl(item.download_url),
            sizeBytes: item.size_bytes,
          };
        })
      );

      onProgress({
        progress: 100,
        stageLabel: 'Separation Complete',
        detail: `${tracks.length} studio stems ready`,
      });

      return {
        stems: tracks,
        zipDownloadUrl: job.zip_download_url ? resolveApiUrl(job.zip_download_url) : null,
      };
    } finally {
      await decodeCtx.close();
    }
  } finally {
    signal.removeEventListener('abort', abortHandler);
  }
}
