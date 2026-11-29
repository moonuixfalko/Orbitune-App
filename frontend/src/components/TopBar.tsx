import { Cpu, HardDrive, Moon, Sun } from 'lucide-react';
import { useTheme } from '../theme/ThemeProvider';
import type { BackendHealth, EngineMode } from '../types/audio';

interface TopBarProps {
  mode: EngineMode;
  onModeChange: (mode: EngineMode) => void;
  health: BackendHealth;
  onOpenGuide: () => void;
}

const ENGINE_OPTIONS: Array<{
  id: EngineMode;
  label: string;
  hint: string;
  Icon: typeof Cpu;
}> = [
  {
    id: 'demo_dsp',
    label: 'Browser DSP',
    hint: 'Spectral separation inside this tab; no server needed',
    Icon: HardDrive,
  },
  {
    id: 'local_demucs',
    label: 'Local AI',
    hint: 'Python FastAPI + Demucs on 127.0.0.1:8000',
    Icon: Cpu,
  },
];

export function TopBar({ mode, onModeChange, health, onOpenGuide }: TopBarProps) {
  const { mode: themeMode, toggle: toggleTheme } = useTheme();
  const isAiReady = health.available && health.demucsAvailable;
  const isApiUp = health.available;

  const statusText = isAiReady
    ? `Neural · ${health.torchDevice}`
    : isApiUp
      ? 'API up · Demucs missing'
      : 'Runs locally';
  const statusColor = isAiReady ? '#2f7d4f' : isApiUp ? 'var(--accent)' : 'var(--ink-3)';

  return (
    <header className="sticky top-0 z-40 border-b border-[var(--line)] bg-[var(--bg)]">
      <div className="mx-auto flex h-16 max-w-[1120px] items-center px-10">
        <div className="flex items-center gap-2.5">
          <svg aria-hidden="true" viewBox="0 0 24 24" className="h-[20px] w-[20px]" fill="none">
            <circle cx="12" cy="12" r="9" stroke="var(--accent)" strokeOpacity="0.55" />
            <circle cx="12" cy="12" r="3.5" stroke="var(--accent)" />
            <circle cx="21" cy="12" r="2" fill="var(--accent)" />
          </svg>
          <span className="text-[15px] font-semibold tracking-[-0.01em]">Orbitune</span>
        </div>

        <div className="ml-auto flex items-center gap-8">
          <fieldset className="switch">
            <legend className="visually-hidden">Separation engine</legend>
            {ENGINE_OPTIONS.map(({ id, label, hint, Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => onModeChange(id)}
                aria-pressed={mode === id}
                title={hint}
                className="switch-item flex items-center gap-1.5"
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{label}</span>
              </button>
            ))}
          </fieldset>

          <p className="flex items-center gap-2 text-[11px] text-[var(--ink-3)]" aria-live="polite">
            <span
              aria-hidden="true"
              className="h-1 w-1 rounded-full"
              style={{ background: statusColor }}
            />
            {statusText}
          </p>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label={themeMode === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            title={themeMode === 'dark' ? 'Light mode' : 'Dark mode'}
            aria-pressed={themeMode === 'dark'}
            className="transport-btn h-8 w-8"
          >
            {themeMode === 'dark' ? (
              <Sun className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Moon className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            onClick={onOpenGuide}
            className="btn btn-ghost h-8 px-0 text-[12px] underline decoration-[var(--line-2)] underline-offset-4 hover:decoration-[var(--ink-2)]"
          >
            How it works
          </button>
        </div>
      </div>
    </header>
  );
}
