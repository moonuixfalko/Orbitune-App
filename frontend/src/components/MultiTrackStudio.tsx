import JSZip from 'jszip';
import { motion } from 'framer-motion';
import { Archive, ArrowLeft, Info, Pause, Play, Repeat, Square, Volume2 } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { encodeAudioBufferToWav } from '../audio/wavEncoder';
import type { EngineSnapshot } from '../audio/multiTrackEngine';
import type { StemId, StemTrackState } from '../types/audio';
import { cssVar, useTheme } from '../theme/ThemeProvider';
import { RangeSlider } from './RangeSlider';
import { StemTrackRow } from './StemTrackRow';

interface MultiTrackStudioProps {
  trackName: string;
  tracks: StemTrackState[];
  snapshot: EngineSnapshot;
  zipDownloadUrl: string | null;
  onTogglePlay: () => void;
  onStop: () => void;
  onSeek: (seconds: number) => void;
  onToggleLoop: () => void;
  onMasterVolumeChange: (vol: number) => void;
  onStemVolumeChange: (id: StemId, vol: number) => void;
  onToggleMute: (id: StemId) => void;
  onToggleSolo: (id: StemId) => void;
  onResetAllMix: () => void;
  onBackToConfigure: () => void;
}

function formatTimecode(sec: number): string {
  const safe = Math.max(0, sec);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const tenths = Math.floor((safe % 1) * 10);
  return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}.${tenths}`;
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function MultiTrackStudio({
  trackName,
  tracks,
  snapshot,
  zipDownloadUrl,
  onTogglePlay,
  onStop,
  onSeek,
  onToggleLoop,
  onMasterVolumeChange,
  onStemVolumeChange,
  onToggleMute,
  onToggleSolo,
  onResetAllMix,
  onBackToConfigure,
}: MultiTrackStudioProps) {
  const { mode: themeMode } = useTheme();
  const masterVolId = useId();
  const overviewRef = useRef<HTMLCanvasElement>(null);
  const [isZipping, setIsZipping] = useState(false);

  const anySoloActive = tracks.some((t) => t.soloed);
  const mappingVaries = new Set(tracks.map((t) => t.sourceMapping)).size > 1;
  const baseName = trackName.replace(/\.[^.]+$/, '');
  const progressRatio =
    snapshot.duration > 0 ? Math.max(0, Math.min(1, snapshot.currentTime / snapshot.duration)) : 0;

  // The transport traces the mix as it currently sounds, so the bar shows the
  // real material instead of a decorative shape.
  const mixPeaks = useMemo(() => {
    const count = tracks[0]?.peaks.length ?? 0;
    if (count === 0) return new Float32Array(0);
    const sum = new Float32Array(count);
    for (const track of tracks) {
      if (track.muted || (anySoloActive && !track.soloed)) continue;
      for (let i = 0; i < count; i++) {
        sum[i] += (track.peaks[i] ?? 0) * track.volume;
      }
    }
    let peak = 0;
    for (let i = 0; i < count; i++) peak = Math.max(peak, sum[i]);
    if (peak > 0) {
      for (let i = 0; i < count; i++) sum[i] = sum[i] / peak;
    }
    return sum;
  }, [tracks, anySoloActive]);

  useEffect(() => {
    const canvas = overviewRef.current;
    if (!canvas || mixPeaks.length === 0) return;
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

    const step = width / Math.max(1, mixPeaks.length - 1);
    const midY = height / 2;
    const maxAmp = height * 0.42;

    const traceEnvelope = () => {
      ctx.beginPath();
      ctx.moveTo(0, midY);
      for (let i = 0; i < mixPeaks.length; i++) {
        ctx.lineTo(i * step, midY - Math.max(0.02, mixPeaks[i]) * maxAmp);
      }
      for (let i = mixPeaks.length - 1; i >= 0; i--) {
        ctx.lineTo(i * step, midY + Math.max(0.02, mixPeaks[i]) * maxAmp);
      }
      ctx.closePath();
      ctx.fill();
    };

    ctx.fillStyle = cssVar('--wave-idle', 'rgba(34, 31, 26, 0.22)');
    traceEnvelope();

    if (progressRatio > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, Math.min(1, progressRatio) * width, height);
      ctx.clip();
      ctx.fillStyle = cssVar('--accent', '#8a4f0e');
      traceEnvelope();
      ctx.restore();
    }

    ctx.fillStyle = cssVar('--wave-playhead', '#221f1a');
    ctx.fillRect(Math.max(0, Math.min(width - 1, progressRatio * width)), 0, 1, height);
    ctx.restore();
  }, [mixPeaks, progressRatio, themeMode]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON') {
        return;
      }
      e.preventDefault();
      onTogglePlay();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onTogglePlay]);

  const handleOverviewSeek = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (snapshot.duration <= 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    onSeek(ratio * snapshot.duration);
  };

  const handleOverviewKey = (e: React.KeyboardEvent<HTMLCanvasElement>) => {
    const stepSeconds = e.shiftKey ? 5 : 1;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      const next = snapshot.currentTime + (e.key === 'ArrowLeft' ? -stepSeconds : stepSeconds);
      onSeek(Math.max(0, Math.min(snapshot.duration, next)));
    }
  };

  const handleDownloadStem = (track: StemTrackState) => {
    if (track.downloadUrl) {
      const a = document.createElement('a');
      a.href = track.downloadUrl;
      a.download = `${baseName}_${track.id}.wav`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      return;
    }
    triggerBlobDownload(encodeAudioBufferToWav(track.buffer), `${baseName}_${track.id}.wav`);
  };

  const handleExportZip = async () => {
    if (zipDownloadUrl) {
      const a = document.createElement('a');
      a.href = zipDownloadUrl;
      a.download = `${baseName}_orbitune_stems.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      return;
    }

    setIsZipping(true);
    try {
      const zip = new JSZip();
      for (const track of tracks) {
        zip.file(`${baseName}_${track.id}.wav`, encodeAudioBufferToWav(track.buffer));
      }
      const archive = await zip.generateAsync({ type: 'blob' });
      triggerBlobDownload(archive, `${baseName}_orbitune_stems.zip`);
    } finally {
      setIsZipping(false);
    }
  };

  const hasAutoMutedInstrumental =
    tracks.some((t) => t.id === 'instrumental' && t.muted) &&
    tracks.some((t) => ['drums', 'bass', 'synth_pads', 'piano_keys', 'guitar_other'].includes(t.id));

  return (
    <motion.section
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
      className="mx-auto w-full max-w-[1120px] px-10 pb-36 pt-10"
      aria-labelledby="mixer-title"
    >
      <button
        type="button"
        onClick={onBackToConfigure}
        className="btn btn-ghost h-6 px-0 text-[11px] underline decoration-[var(--line-2)] underline-offset-4"
      >
        <ArrowLeft className="h-3 w-3" aria-hidden="true" />
        <span>New session</span>
      </button>

      <div className="mt-3 flex items-end justify-between gap-8">
        <div className="min-w-0">
          <h1
            id="mixer-title"
            className="font-display truncate text-[30px] leading-tight text-[var(--ink)]"
          >
            {baseName}
          </h1>
          <p className="mt-1.5 text-[11px] text-[var(--ink-3)]">
            {tracks.length} channels · {formatTimecode(snapshot.duration)} ·{' '}
            <kbd className="kbd">Space</kbd> plays and pauses
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-4">
          <button
            type="button"
            onClick={onResetAllMix}
            className="btn btn-ghost h-6 px-0 text-[11px] underline decoration-[var(--line-2)] underline-offset-4"
          >
            Reset mix
          </button>
          <button
            type="button"
            onClick={handleExportZip}
            disabled={isZipping}
            className="btn btn-primary"
          >
            <Archive className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{isZipping ? 'Packing…' : 'Export all stems'}</span>
          </button>
        </div>
      </div>

      {hasAutoMutedInstrumental && (
        <p className="mt-6 flex items-start gap-2 text-[11px] leading-relaxed text-[var(--ink-3)]">
          <Info className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
          <span>
            <strong className="font-medium text-[var(--ink-2)]">Instrumental</strong> starts muted
            because the individual backing channels are loaded too, which would double the level.
            Press M to audition it.
          </span>
        </p>
      )}

      <div className="mt-10">
        <div
          aria-hidden="true"
          className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)_128px_84px] items-center gap-6 border-b border-[var(--line)] pb-2 text-[10px] text-[var(--ink-3)]"
        >
          <span>Channel</span>
          <span>Waveform</span>
          <span>Level, dB</span>
          <span className="text-right">M / S</span>
        </div>

        {tracks.map((track) => (
          <StemTrackRow
            key={track.id}
            track={track}
            currentTime={snapshot.currentTime}
            duration={snapshot.duration}
            anySoloActive={anySoloActive}
            liveLevel={snapshot.stemLevels[track.id] ?? 0}
            showSourceMapping={mappingVaries}
            onSeek={onSeek}
            onVolumeChange={onStemVolumeChange}
            onToggleMute={onToggleMute}
            onToggleSolo={onToggleSolo}
            onDownloadStem={handleDownloadStem}
          />
        ))}
      </div>

      <p className="mt-4 text-[11px] text-[var(--ink-3)]">
        Export writes {tracks.length} WAV files · 16-bit PCM ·{' '}
        {(tracks[0].buffer.sampleRate / 1000).toFixed(1)} kHz · same length as the source
      </p>

      <div className="actionbar">
        <div className="mx-auto flex max-w-[1120px] items-center gap-4 px-10 py-3">
          <button
            type="button"
            onClick={onTogglePlay}
            aria-label={snapshot.isPlaying ? 'Pause all stems' : 'Play all stems'}
            className="transport-btn transport-play shrink-0"
          >
            {snapshot.isPlaying ? (
              <Pause className="h-4 w-4 fill-current" aria-hidden="true" />
            ) : (
              <Play className="ml-0.5 h-4 w-4 fill-current" aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            onClick={onStop}
            aria-label="Stop and return to the start"
            className="transport-btn h-8 w-8 shrink-0"
          >
            <Square className="h-2.5 w-2.5 fill-current" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={onToggleLoop}
            aria-pressed={snapshot.loop}
            aria-label="Loop playback"
            className="transport-btn h-8 w-8 shrink-0"
          >
            <Repeat className="h-3.5 w-3.5" aria-hidden="true" />
          </button>

          <div className="flex min-w-0 flex-1 items-center gap-3">
            <span className="font-num w-[54px] shrink-0 text-[12px] text-[var(--accent)]">
              {formatTimecode(snapshot.currentTime)}
            </span>
            <canvas
              ref={overviewRef}
              onClick={handleOverviewSeek}
              onKeyDown={handleOverviewKey}
              role="slider"
              tabIndex={0}
              aria-label="Playback position in the mix"
              aria-valuemin={0}
              aria-valuemax={Math.round(snapshot.duration * 10) / 10}
              aria-valuenow={Math.round(snapshot.currentTime * 10) / 10}
              aria-valuetext={`${formatTimecode(snapshot.currentTime)} of ${formatTimecode(snapshot.duration)}`}
              className="wave h-9 min-w-0 flex-1 cursor-pointer"
            />
            <span className="font-num w-[54px] shrink-0 text-right text-[12px] text-[var(--ink-3)]">
              {formatTimecode(snapshot.duration)}
            </span>
          </div>

          <div className="flex w-[176px] shrink-0 items-center gap-2 border-l border-[var(--line)] pl-4">
            <Volume2 className="h-3.5 w-3.5 shrink-0 text-[var(--ink-3)]" aria-hidden="true" />
            <label htmlFor={masterVolId} className="visually-hidden">
              Master output level
            </label>
            <RangeSlider
              id={masterVolId}
              min={0}
              max={1.25}
              step={0.01}
              value={snapshot.masterVolume}
              valueText={`${Math.round(snapshot.masterVolume * 100)}%`}
              onValueChange={onMasterVolumeChange}
            />
            <span className="font-num w-8 shrink-0 text-right text-[11px] text-[var(--ink-2)]">
              {Math.round(snapshot.masterVolume * 100)}%
            </span>
          </div>
        </div>
      </div>
    </motion.section>
  );
}
