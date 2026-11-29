import { Check, ChevronDown, Info, Pause, Play, Upload } from 'lucide-react';
import { motion } from 'framer-motion';
import { useEffect, useId, useRef, useState } from 'react';
import {
  ALLOWED_AUDIO_EXTENSIONS,
  MAX_CLIENT_FILE_SIZE_BYTES,
  STEM_CATALOG,
} from '../constants/stems';
import { cssVar, useTheme } from '../theme/ThemeProvider';
import type {
  BackendHealth,
  DemucsModelVariant,
  EngineMode,
  LoadedSourceTrack,
  StemId,
} from '../types/audio';

interface UploadAndStemConfigProps {
  loadedTrack: LoadedSourceTrack | null;
  isDecodingFile: boolean;
  uploadError: string | null;
  selectedStems: StemId[];
  demucsModel: DemucsModelVariant;
  engineMode: EngineMode;
  health: BackendHealth;
  onSelectFile: (file: File) => void;
  onLoadDemoSample: () => void;
  onToggleStem: (stemId: StemId) => void;
  onApplyPreset: (stems: StemId[]) => void;
  onChangeModel: (model: DemucsModelVariant) => void;
  onStartSeparation: () => void;
  onSwitchToDemo: () => void;
  onSwitchToLocalAi: () => void;
}

const PRESETS: Array<{ label: string; stems: StemId[] }> = [
  { label: 'Karaoke', stems: ['vocals', 'instrumental'] },
  {
    label: 'Six',
    stems: ['vocals', 'drums', 'bass', 'synth_pads', 'piano_keys', 'guitar_other'],
  },
  { label: 'Seven', stems: STEM_CATALOG.map((stem) => stem.id) },
];

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDuration(sec: number): string {
  const safe = Math.max(0, sec);
  const minutes = Math.floor(safe / 60);
  const seconds = Math.floor(safe % 60);
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

export function UploadAndStemConfig({
  loadedTrack,
  isDecodingFile,
  uploadError,
  selectedStems,
  demucsModel,
  engineMode,
  health,
  onSelectFile,
  onLoadDemoSample,
  onToggleStem,
  onApplyPreset,
  onChangeModel,
  onStartSeparation,
  onSwitchToDemo,
  onSwitchToLocalAi,
}: UploadAndStemConfigProps) {
  const fileInputId = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const previewCtxRef = useRef<AudioContext | null>(null);
  const previewSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const previewRafRef = useRef<number | null>(null);
  const previewStartTimeRef = useRef<number>(0);

  const { mode: themeMode } = useTheme();

  const [isDragging, setIsDragging] = useState(false);
  const [showMappingDetails, setShowMappingDetails] = useState(false);
  const [isPreviewPlaying, setIsPreviewPlaying] = useState(false);
  const [previewTime, setPreviewTime] = useState(0);

  const stopPreview = () => {
    if (previewSourceRef.current) {
      try {
        previewSourceRef.current.stop();
      } catch {
        /* already stopped */
      }
      previewSourceRef.current.disconnect();
      previewSourceRef.current = null;
    }
    if (previewRafRef.current !== null) {
      cancelAnimationFrame(previewRafRef.current);
      previewRafRef.current = null;
    }
    setIsPreviewPlaying(false);
    setPreviewTime(0);
  };

  useEffect(() => {
    stopPreview();
    return () => {
      stopPreview();
      if (previewCtxRef.current) {
        void previewCtxRef.current.close();
        previewCtxRef.current = null;
      }
    };
  }, [loadedTrack]);

  useEffect(() => {
    const canvas = previewCanvasRef.current;
    if (!canvas || !loadedTrack) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (width === 0 || height === 0) return;

    if (canvas.width !== Math.floor(width * dpr) || canvas.height !== Math.floor(height * dpr)) {
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, width, height);

    const peaks = loadedTrack.previewPeaks;
    const step = width / Math.max(1, peaks.length - 1);
    const midY = height / 2;
    const maxAmp = height * 0.42;
    const ratioDone =
      loadedTrack.durationSeconds > 0 ? previewTime / loadedTrack.durationSeconds : 0;

    // One continuous mirrored envelope reads as audio; thin separate bars read as debris.
    const traceEnvelope = () => {
      ctx.beginPath();
      ctx.moveTo(0, midY);
      for (let i = 0; i < peaks.length; i++) {
        ctx.lineTo(i * step, midY - Math.max(0.015, peaks[i]) * maxAmp);
      }
      for (let i = peaks.length - 1; i >= 0; i--) {
        ctx.lineTo(i * step, midY + Math.max(0.015, peaks[i]) * maxAmp);
      }
      ctx.closePath();
      ctx.fill();
    };

    ctx.fillStyle = cssVar('--wave-idle', 'rgba(34, 31, 26, 0.26)');
    traceEnvelope();

    if (ratioDone > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, Math.min(1, ratioDone) * width, height);
      ctx.clip();
      ctx.fillStyle = cssVar('--accent', '#8a4f0e');
      traceEnvelope();
      ctx.restore();
    }

    ctx.restore();
  }, [loadedTrack, previewTime, isPreviewPlaying, themeMode]);

  const toggleSourcePreview = async () => {
    if (!loadedTrack) return;
    if (isPreviewPlaying) {
      stopPreview();
      return;
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!previewCtxRef.current) previewCtxRef.current = new AudioCtx();
    const ctx = previewCtxRef.current;
    if (ctx.state === 'suspended') await ctx.resume();

    const source = ctx.createBufferSource();
    source.buffer = loadedTrack.masterBuffer;
    source.connect(ctx.destination);
    previewStartTimeRef.current = ctx.currentTime;
    source.start(0);
    source.onended = () => stopPreview();
    previewSourceRef.current = source;
    setIsPreviewPlaying(true);

    const tick = () => {
      if (!previewSourceRef.current || !previewCtxRef.current) return;
      const elapsed = previewCtxRef.current.currentTime - previewStartTimeRef.current;
      setPreviewTime(Math.min(loadedTrack.durationSeconds, elapsed));
      previewRafRef.current = requestAnimationFrame(tick);
    };
    previewRafRef.current = requestAnimationFrame(tick);
  };

  const handleFiles = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    onSelectFile(files[0]);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const isAiReady = health.available && health.demucsAvailable;
  const needsBackendWarning = engineMode === 'local_demucs' && !isAiReady;
  const localAiBlocked = needsBackendWarning;

  const canLaunch =
    Boolean(loadedTrack) && selectedStems.length > 0 && !isDecodingFile && !localAiBlocked;
  const engineLabel =
    engineMode === 'demo_dsp' ? 'Browser DSP' : `Local AI · ${demucsModel}`;

  const launchHint = localAiBlocked
    ? 'Local AI is unavailable until the Python API runs on port 8000'
    : !loadedTrack
      ? 'Load a file to start'
      : selectedStems.length === 0
        ? 'Pick at least one channel'
        : 'Nothing leaves this machine';

  return (
    <motion.section
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
      className="mx-auto w-full max-w-[1120px] px-10 pb-32 pt-12"
      aria-labelledby="setup-title"
    >
      <div className="flex items-start justify-between gap-12">
        <div>
          <h1
            id="setup-title"
            className="font-display max-w-[24ch] text-[38px] leading-[1.08] text-[var(--ink)]"
          >
            Split a track into seven channels.
          </h1>
          <p className="mt-3 max-w-[46ch] text-[13px] leading-relaxed text-[var(--ink-2)]">
            Drop an audio file and choose the channels to pull out. Decoding and separation happen
            in this window; nothing is uploaded.
          </p>
        </div>

        <button type="button" onClick={onLoadDemoSample} disabled={isDecodingFile} className="btn shrink-0">
          <Play className="h-3 w-3 fill-current" aria-hidden="true" />
          <span>Load the 16 s sample</span>
        </button>
      </div>

      <div className="mt-12 grid grid-cols-[minmax(0,404px)_minmax(0,1fr)] gap-16">
        {/* ── Source ─────────────────────────────────────────────────────── */}
        <div
          className="min-w-0"
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            handleFiles(e.dataTransfer.files);
          }}
        >
          <p className="text-[11px] text-[var(--ink-3)]">Source</p>

          <input
            ref={fileInputRef}
            id={fileInputId}
            type="file"
            accept=".mp3,.wav,.flac,.m4a,.ogg,.aac,audio/*"
            onChange={(e) => handleFiles(e.target.files)}
            className="visually-hidden"
          />

          {loadedTrack ? (
            <div className="mt-2">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={toggleSourcePreview}
                  aria-label={isPreviewPlaying ? 'Pause source preview' : 'Play source preview'}
                  className="transport-btn h-7 w-7 shrink-0"
                >
                  {isPreviewPlaying ? (
                    <Pause className="h-3 w-3 fill-current" aria-hidden="true" />
                  ) : (
                    <Play className="ml-0.5 h-3 w-3 fill-current" aria-hidden="true" />
                  )}
                </button>
                <p
                  className="min-w-0 flex-1 truncate text-[13px] font-medium text-[var(--ink)]"
                  title={loadedTrack.name}
                >
                  {loadedTrack.name}
                </p>
                <span className="font-num shrink-0 text-[11px] text-[var(--ink-3)]">
                  {formatDuration(isPreviewPlaying ? previewTime : loadedTrack.durationSeconds)}
                </span>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="btn btn-ghost h-7 shrink-0 px-0 text-[11px] underline decoration-[var(--line-2)] underline-offset-4"
                >
                  Replace file
                </button>
              </div>

              <canvas
                ref={previewCanvasRef}
                role="img"
                aria-label="Source waveform preview"
                className="wave-strip mt-3"
              />

              <p className="font-num mt-1 border-t border-[var(--line)] pt-2 text-[10.5px] text-[var(--ink-3)]">
                {(loadedTrack.sampleRate / 1000).toFixed(1)} kHz
                <span aria-hidden="true"> · </span>
                {loadedTrack.channels === 1 ? 'Mono' : 'Stereo'}
                <span aria-hidden="true"> · </span>
                {formatBytes(loadedTrack.sizeBytes)}
              </p>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={isDecodingFile}
              className={`drop-strip mt-2 ${isDragging ? 'is-dragging' : ''}`}
            >
              <span className="drop-icon" aria-hidden="true">
                <Upload className="h-3.5 w-3.5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[12.5px] font-medium text-[var(--ink)]">
                  {isDecodingFile ? 'Reading audio…' : 'Drop an audio file'}
                </span>
                <span
                  className="font-num mt-0.5 block truncate text-[10.5px] text-[var(--ink-3)]"
                  title={`${ALLOWED_AUDIO_EXTENSIONS.join(' ')} · up to ${Math.round(
                    MAX_CLIENT_FILE_SIZE_BYTES / (1024 * 1024)
                  )} MB`}
                >
                  {ALLOWED_AUDIO_EXTENSIONS.map((ext) => ext.replace('.', '')).join(', ')} ·{' '}
                  {Math.round(MAX_CLIENT_FILE_SIZE_BYTES / (1024 * 1024))} MB
                </span>
              </span>
              <span className="drop-cta">Browse</span>
            </button>
          )}

          {uploadError && (
            <p role="alert" className="mt-4 text-[12px] text-[var(--danger)]">
              {uploadError}
            </p>
          )}

          <dl className="mt-8 border-t border-[var(--line)] pt-3">
            {[
              { label: 'Engine', value: engineLabel },
              {
                label: 'Output',
                value: `${selectedStems.length} WAV file${selectedStems.length === 1 ? '' : 's'}`,
              },
              { label: 'Destination', value: 'This device' },
            ].map(({ label, value }) => (
              <div key={label} className="flex items-baseline justify-between gap-3 py-1">
                <dt className="text-[11px] text-[var(--ink-3)]">{label}</dt>
                <dd className="truncate text-[12px] text-[var(--ink-2)]">{value}</dd>
              </div>
            ))}
          </dl>
        </div>

        {/* ── Channels ───────────────────────────────────────────────────── */}
        <div className="min-w-0">
          {needsBackendWarning && (
            <div role="alert" className="mb-6 border-b border-[var(--line)] pb-4">
              <p className="text-[12px] leading-relaxed text-[var(--ink)]">
                {!health.available
                  ? 'Local AI needs the Python API on 127.0.0.1:8000, and it is not running.'
                  : 'The API is running, but Demucs or PyTorch is not installed yet.'}
              </p>
              <p className="mt-1 text-[11px] leading-relaxed text-[var(--ink-3)]">
                In <code className="font-num text-[10.5px]">backend/</code> run{' '}
                <code className="font-num text-[10.5px]">pip install -r requirements.txt</code>{' '}
                then <code className="font-num text-[10.5px]">uvicorn main:app --port 8000</code>.
              </p>
              <button
                type="button"
                onClick={onSwitchToDemo}
                className="btn btn-ghost mt-1 h-6 px-0 text-[11px] underline decoration-[var(--line-2)] underline-offset-4"
              >
                Use Browser DSP instead
              </button>
            </div>
          )}

          <div className="flex items-baseline justify-between gap-6">
            <p className="text-[11px] text-[var(--ink-3)]">
              Channels · {selectedStems.length} of {STEM_CATALOG.length}
            </p>
            <div className="switch">
              {PRESETS.map(({ label, stems }) => {
                const active =
                  stems.length === selectedStems.length &&
                  stems.every((id) => selectedStems.includes(id));
                return (
                  <button
                    key={label}
                    type="button"
                    onClick={() => onApplyPreset(stems)}
                    aria-pressed={active}
                    className="switch-item"
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="mt-3 border-b border-[var(--line)]">
            {STEM_CATALOG.map((stem) => {
              const selected = selectedStems.includes(stem.id);
              const mapping =
                engineMode === 'demo_dsp'
                  ? stem.dspSummary
                  : demucsModel === 'htdemucs_6s'
                    ? stem.htdemucs6sMapping
                    : stem.htdemucs4sMapping;

              return (
                <button
                  key={stem.id}
                  type="button"
                  onClick={() => onToggleStem(stem.id)}
                  aria-pressed={selected}
                  className="ch"
                >
                  <span className="ch-check" aria-hidden="true">
                    <Check className="h-2.5 w-2.5 stroke-[3]" />
                  </span>
                  <span className="min-w-0">
                    <span className="flex items-baseline gap-2.5">
                      <span className="ch-name">{stem.label}</span>
                      <span className="font-num text-[10px] text-[var(--ink-3)]">
                        {stem.orbitRadiusLabel}
                      </span>
                    </span>
                    <span className="ch-desc mt-0.5 block">{stem.shortDesc}</span>
                    <span className="ch-map mt-0.5 block truncate" title={mapping}>
                      {mapping}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>

          {selectedStems.length === 0 && (
            <p role="alert" className="mt-3 text-[12px] text-[var(--danger)]">
              Select at least one channel.
            </p>
          )}

          {engineMode === 'local_demucs' ? (
            <div className="mt-6">
              <div className="flex items-baseline justify-between gap-6">
                <p className="text-[11px] text-[var(--ink-3)]">Model</p>
                <div className="switch">
                  {(['htdemucs_6s', 'htdemucs'] as const).map((model) => (
                    <button
                      key={model}
                      type="button"
                      onClick={() => onChangeModel(model)}
                      aria-pressed={demucsModel === model}
                      className="switch-item"
                    >
                      {model === 'htdemucs_6s' ? 'six-stem' : 'four-stem'}
                    </button>
                  ))}
                </div>
              </div>
              <p className="mt-1.5 text-[11px] leading-relaxed text-[var(--ink-3)]">
                {demucsModel === 'htdemucs_6s'
                  ? 'Separates vocals, drums, bass, piano, guitar and other directly.'
                  : 'Separates four sources; piano, synth and guitar are split from other by frequency.'}
              </p>
              <button
                type="button"
                onClick={() => setShowMappingDetails((prev) => !prev)}
                aria-expanded={showMappingDetails}
                className="btn btn-ghost mt-2 h-6 px-0 text-[11px] underline decoration-[var(--line-2)] underline-offset-4"
              >
                <Info className="h-3 w-3" aria-hidden="true" />
                <span>How the model maps to seven channels</span>
                <ChevronDown
                  className="h-3 w-3 transition-transform"
                  style={{ transform: showMappingDetails ? 'rotate(180deg)' : undefined }}
                  aria-hidden="true"
                />
              </button>

              {showMappingDetails && (
                <div className="mt-3 space-y-2 border-t border-[var(--line)] pt-3 text-[11px] leading-relaxed text-[var(--ink-2)]">
                  <p>
                    <strong className="text-[var(--ink)]">htdemucs_6s</strong> outputs vocals,
                    drums, bass, piano, guitar and other. Other becomes Synth / Pads, and the
                    non-vocal stems are summed into Instrumental.
                  </p>
                  <p>
                    <strong className="text-[var(--ink)]">htdemucs</strong> outputs vocals, drums,
                    bass and other. Piano / Keys, Synth / Pads and Guitar / Other come out of other
                    through complementary cosine-tapered crossovers.
                  </p>
                </div>
              )}
            </div>
          ) : isAiReady ? (
            <div className="mt-6">
              <p className="text-[11px] leading-relaxed text-[var(--ink-3)]">
                Local AI is running and separates sources properly. Browser DSP only filters the
                stereo field, so overlapping instruments still bleed into each other.
              </p>
              <button
                type="button"
                onClick={onSwitchToLocalAi}
                className="btn btn-ghost mt-1 h-6 px-0 text-[11px] underline decoration-[var(--line-2)] underline-offset-4"
              >
                Switch to Local AI
              </button>
            </div>
          ) : (
            <p className="mt-6 text-[11px] leading-relaxed text-[var(--ink-3)]">
              Browser DSP filters the stereo field inside this tab. Vocals are suppressed in every
              instrument stem, but two sources sharing the same frequencies and position will still
              overlap. Start the Python API for neural separation.
            </p>
          )}

        </div>
      </div>

      <div className="actionbar">
        <div className="mx-auto flex max-w-[1120px] items-center justify-between gap-6 px-10 py-3">
          <p className="text-[12px] text-[var(--ink-3)]">
            <span className="text-[var(--ink-2)]">{engineLabel}</span>
            <span aria-hidden="true"> · </span>
            {selectedStems.length} channel{selectedStems.length === 1 ? '' : 's'}
            <span aria-hidden="true"> · </span>
            {launchHint}
          </p>
          <button
            type="button"
            disabled={!canLaunch}
            onClick={onStartSeparation}
            className="btn btn-primary btn-lg"
          >
            Separate stems
          </button>
        </div>
      </div>
    </motion.section>
  );
}
