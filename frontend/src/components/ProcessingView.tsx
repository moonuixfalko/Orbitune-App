import { motion } from 'framer-motion';
import { STEM_MAP } from '../constants/stems';
import type { ProcessingProgress, StemId } from '../types/audio';

interface ProcessingViewProps {
  trackName: string;
  progress: ProcessingProgress;
  stemIds: StemId[];
  onCancel: () => void;
}

export function ProcessingView({ trackName, progress, stemIds, onCancel }: ProcessingViewProps) {
  const percent = Math.max(0, Math.min(100, Math.round(progress.progress)));

  return (
    <motion.section
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
      className="mx-auto w-full max-w-[620px] px-10 py-24"
      aria-labelledby="processing-title"
    >
      <p className="text-[11px] text-[var(--ink-3)]">Separating</p>
      <h1
        id="processing-title"
        className="mt-2 truncate text-[24px] font-semibold text-[var(--ink)]"
      >
        {trackName}
      </h1>

      <div className="mt-12 flex items-end justify-between gap-8">
        <div className="min-w-0">
          <p className="text-[13px] text-[var(--ink)]">{progress.stageLabel}</p>
          <p className="mt-1 text-[12px] text-[var(--ink-3)]">{progress.detail}</p>
        </div>
        <p className="font-num shrink-0 text-[30px] leading-none text-[var(--ink)]">
          {percent}
          <span className="ml-0.5 text-[13px] text-[var(--ink-3)]">%</span>
        </p>
      </div>

      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-label="Separation progress"
        className="mt-4 h-[2px] w-full overflow-hidden bg-black/[0.08]"
      >
        <div
          className="h-full bg-[var(--accent)] transition-[width] duration-200"
          style={{ width: `${percent}%` }}
        />
      </div>

      <div className="mt-10 flex flex-wrap items-center gap-2">
        {stemIds.map((id) => {
          const stem = STEM_MAP[id];
          return (
            <span key={id} className="chip">
              <span
                aria-hidden="true"
                className="h-1.5 w-1.5 rounded-full"
                style={{ background: stem.accentHex }}
              />
              {stem.label}
            </span>
          );
        })}
      </div>

      <button
        type="button"
        onClick={onCancel}
        className="btn btn-ghost mt-12 h-8 px-0 text-[11px] underline decoration-[var(--line-2)] underline-offset-4"
      >
        Cancel separation
      </button>
    </motion.section>
  );
}
