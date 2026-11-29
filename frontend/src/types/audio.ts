export type StemId =
  | 'vocals'
  | 'instrumental'
  | 'drums'
  | 'bass'
  | 'synth_pads'
  | 'piano_keys'
  | 'guitar_other';

export type EngineMode = 'demo_dsp' | 'local_demucs';

export type DemucsModelVariant = 'htdemucs_6s' | 'htdemucs';

export type AppViewState = 'configure' | 'processing' | 'studio';

export interface StemMetadata {
  id: StemId;
  label: string;
  shortDesc: string;
  accentHex: string;
  accentHexDark?: string;
  orbitRadiusLabel: string;
  htdemucs6sMapping: string;
  htdemucs4sMapping: string;
  dspSummary: string;
}

export interface LoadedSourceTrack {
  file: File;
  name: string;
  sizeBytes: number;
  durationSeconds: number;
  sampleRate: number;
  channels: number;
  isDemoSample: boolean;
  previewPeaks: Float32Array;
  preRenderedStems?: Partial<Record<StemId, AudioBuffer>>;
  masterBuffer: AudioBuffer;
}

export interface StemTrackState {
  id: StemId;
  label: string;
  accentHex: string;
  sourceMapping: string;
  buffer: AudioBuffer;
  peaks: Float32Array;
  volume: number;
  muted: boolean;
  soloed: boolean;
  downloadUrl?: string;
  sizeBytes?: number;
}

export interface ProcessingProgress {
  progress: number;
  stageLabel: string;
  detail: string;
}

export interface BackendHealth {
  available: boolean;
  demucsAvailable: boolean;
  torchDevice: string;
  maxFileSizeMb: number;
  checkedAt: number;
}

export interface ApiStemOutput {
  stem_id: StemId;
  label: string;
  source_mapping: string;
  download_url: string;
  duration_seconds: number;
  sample_rate: number;
  size_bytes: number;
}

export interface ApiSeparationJob {
  job_id: string;
  status:
    | 'queued'
    | 'validating'
    | 'separating'
    | 'rendering_stems'
    | 'completed'
    | 'failed'
    | 'cancelled';
  progress: number;
  message: string;
  filename: string;
  model: DemucsModelVariant;
  backend_mode: 'local_demucs';
  requested_stems: StemId[];
  stems: ApiStemOutput[];
  zip_download_url: string | null;
  error: string | null;
}
