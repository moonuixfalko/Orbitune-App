import { Download } from 'lucide-react';
import { useEffect, useId, useRef } from 'react';
import { STEM_MAP } from '../constants/stems';
import { cssVar, useTheme } from '../theme/ThemeProvider';
import type { StemId, StemTrackState } from '../types/audio';
import { RangeSlider } from './RangeSlider';

interface StemTrackRowProps {
  track: StemTrackState;
  currentTime: number;
  duration: number;
  anySoloActive: boolean;
  liveLevel: number;
  showSourceMapping?: boolean;
  onSeek: (seconds: number) => void;
  onVolumeChange: (id: StemId, volume: number) => void;
  onToggleMute: (id: StemId) => void;
  onToggleSolo: (id: StemId) => void;
  onDownloadStem: (track: StemTrackState) => void;
}

function gainToDb(gain: number): string {
  if (gain <= 0.001) return '−∞';
  const db = 20 * Math.log10(gain);
  return `${db >= 0 ? '+' : ''}${db.toFixed(1)}`;
}

export function StemTrackRow({
  track,
  currentTime,
  duration,
  anySoloActive,
  liveLevel,
  showSourceMapping = true,
  onSeek,
  onVolumeChange,
  onToggleMute,
  onToggleSolo,
  onDownloadStem,
}: StemTrackRowProps) {
  const sliderId = useId();
  const { mode: themeMode } = useTheme();
  // Channel colours come in a light-ink and a dark-ink variant so the numbers, meters
  // and played waveform stay legible either way.
  const accent =
    themeMode === 'dark'
      ? (STEM_MAP[track.id]?.accentHexDark ?? track.accentHex)
      : track.accentHex;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const channelNumber = (STEM_MAP[track.id]?.orbitRadiusLabel ?? '').replace('CH ', '');

  const isAudible = !track.muted && (!anySoloActive || track.soloed);
  const progressRatio = duration > 0 ? Math.max(0, Math.min(1, currentTime / duration)) : 0;
  const meterPercent = Math.round((isAudible ? liveLevel * track.volume : 0) * 100);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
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

    const peaks = track.peaks;
    const step = width / Math.max(1, peaks.length - 1);
    const midY = height / 2;
    const maxAmp = height * 0.42;

    const traceEnvelope = () => {
      ctx.beginPath();
      ctx.moveTo(0, midY);
      for (let i = 0; i < peaks.length; i++) {
        ctx.lineTo(i * step, midY - Math.max(0.02, peaks[i]) * maxAmp);
      }
      for (let i = peaks.length - 1; i >= 0; i--) {
        ctx.lineTo(i * step, midY + Math.max(0.02, peaks[i]) * maxAmp);
      }
      ctx.closePath();
      ctx.fill();
    };

    ctx.globalAlpha = isAudible ? 1 : 0.45;
    ctx.fillStyle = cssVar('--wave-idle', 'rgba(34, 31, 26, 0.22)');
    traceEnvelope();
    ctx.globalAlpha = 1;

    if (progressRatio > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, Math.min(1, progressRatio) * width, height);
      ctx.clip();
      ctx.fillStyle = isAudible ? accent : cssVar('--wave-idle', 'rgba(34, 31, 26, 0.22)');
      traceEnvelope();
      ctx.restore();
    }

    ctx.fillStyle = cssVar('--wave-playhead', '#221f1a');
    ctx.fillRect(Math.max(0, Math.min(width - 1, progressRatio * width)), 0, 1, height);
    ctx.restore();
  }, [track.peaks, track.accentHex, progressRatio, isAudible, accent, themeMode]);

  const handleWaveformSeek = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (duration <= 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    onSeek(ratio * duration);
  };

  return (
    <article
      className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)_128px_84px] items-center gap-6 border-t border-[var(--line)] py-3"
      style={{ opacity: isAudible ? 1 : 0.55 }}
    >
      <div className="flex min-w-0 items-baseline gap-2.5">
        <span
          aria-hidden="true"
          className="font-num w-4 shrink-0 text-[10px]"
          style={{ color: accent }}
        >
          {channelNumber}
        </span>
        <div className="min-w-0">
          <p className="truncate text-[13px] font-medium text-[var(--ink)]">{track.label}</p>
          {showSourceMapping && (
            <p className="truncate text-[11px] text-[var(--ink-3)]" title={track.sourceMapping}>
              {track.sourceMapping}
            </p>
          )}
        </div>
      </div>

      <canvas
        ref={canvasRef}
        onClick={handleWaveformSeek}
        role="img"
        aria-label={`${track.label} waveform. Click to seek playback.`}
        className="wave h-9 w-full cursor-pointer"
      />

      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <label htmlFor={sliderId} className="visually-hidden">
            {track.label} level
          </label>
          <div className="min-w-0 flex-1">
            <RangeSlider
              id={sliderId}
              min={0}
              max={1.5}
              step={0.01}
              value={track.volume}
              fillColor={accent}
              valueText={`${Math.round(track.volume * 100)} percent (${gainToDb(track.volume)} dB)`}
              onValueChange={(next) => onVolumeChange(track.id, next)}
            />
          </div>
          <button
            type="button"
            onClick={() => onVolumeChange(track.id, 1.0)}
            title="Reset this channel to 0 dB"
            className="font-num w-9 shrink-0 text-right text-[11px] text-[var(--ink-3)] hover:text-[var(--ink)]"
          >
            {gainToDb(track.volume)}
          </button>
        </div>
        <div
          aria-hidden="true"
          className="mt-1.5 h-[2px] w-full bg-black/[0.08]"
          title={`Live level ${meterPercent}%`}
        >
          <div
            className="h-full transition-[width] duration-75"
            style={{ width: `${meterPercent}%`, background: accent }}
          />
        </div>
      </div>

      <div className="flex items-center justify-end gap-1.5">
        <button
          type="button"
          onClick={() => onToggleMute(track.id)}
          aria-pressed={track.muted}
          aria-label={`Mute ${track.label}`}
          title={`Mute ${track.label}`}
          className="transport-btn h-6 w-6 text-[10px] font-bold"
          style={
            track.muted
              ? { background: 'var(--danger)', borderColor: 'var(--danger)', color: 'var(--raise)' }
              : undefined
          }
        >
          M
        </button>
        <button
          type="button"
          onClick={() => onToggleSolo(track.id)}
          aria-pressed={track.soloed}
          aria-label={`Solo ${track.label}`}
          title={`Solo ${track.label}`}
          className="transport-btn h-6 w-6 text-[10px] font-bold"
          style={
            track.soloed
              ? {
                  background: 'var(--accent)',
                  borderColor: 'var(--accent)',
                  color: 'var(--accent-ink)',
                }
              : undefined
          }
        >
          S
        </button>
        <button
          type="button"
          onClick={() => onDownloadStem(track)}
          aria-label={`Download ${track.label} as WAV`}
          title={`Download ${track.label} as WAV`}
          className="btn btn-ghost btn-icon h-6 w-6"
        >
          <Download className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
    </article>
  );
}
