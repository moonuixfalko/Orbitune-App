import { X } from 'lucide-react';
import { useEffect, useId, useRef } from 'react';
import { STEM_CATALOG } from '../constants/stems';

interface EngineGuideDialogProps {
  open: boolean;
  onClose: () => void;
}

export function EngineGuideDialog({ open, onClose }: EngineGuideDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClose={onClose}
      className="orbitune-dialog m-auto w-[min(92vw,56rem)]"
    >
      <div className="flex items-start justify-between gap-6 border-b border-[var(--line)] px-8 py-5">
        <div>
          <h2 id={titleId} className="font-display text-[19px] text-[var(--ink)]">
            How the engines differ
          </h2>
          <p className="mt-1 text-[12px] text-[var(--ink-3)]">
            Both run offline on this machine. Nothing is sent anywhere.
          </p>
        </div>
        <button type="button" onClick={onClose} aria-label="Close" className="btn btn-icon -mt-1">
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <div className="max-h-[70vh] overflow-y-auto px-8 py-6 text-[12px] leading-relaxed text-[var(--ink-2)]">
        <dl className="grid grid-cols-2 gap-10">
          <div>
            <dt className="text-[12px] font-semibold text-[var(--ink)]">Browser DSP</dt>
            <dd className="mt-1.5">
              Filters the stereo field inside this tab with{' '}
              <code className="font-num text-[11px] text-[var(--ink)]">OfflineAudioContext</code>.
              Nothing to install; works with any supported file. Approximate by nature, because
              the channels are read from the stereo image.
            </dd>
          </div>
          <div>
            <dt className="text-[12px] font-semibold text-[var(--ink)]">Local AI</dt>
            <dd className="mt-1.5">
              Runs the Demucs model on your CPU or GPU through the FastAPI backend on{' '}
              <code className="font-num text-[11px] text-[var(--ink)]">127.0.0.1:8000</code>.
              Better separation, but Python, PyTorch and Demucs have to be installed.
            </dd>
          </div>
        </dl>

        <table className="mt-8 w-full border-collapse text-left text-[11px]">
          <caption className="border-b border-[var(--line-2)] pb-2 text-left text-[11px] font-medium text-[var(--ink)]">
            Demucs output to Orbitune channel
          </caption>
          <thead className="text-[var(--ink-3)]">
            <tr>
              <th scope="col" className="py-2 font-normal">
                Channel
              </th>
              <th scope="col" className="py-2 font-normal">
                htdemucs_6s
              </th>
              <th scope="col" className="py-2 font-normal">
                htdemucs (4-stem)
              </th>
            </tr>
          </thead>
          <tbody>
            {STEM_CATALOG.map((stem) => (
              <tr key={stem.id} className="border-t border-[var(--line)]">
                <th scope="row" className="py-2 pr-4 text-left font-medium text-[var(--ink)]">
                  <span className="flex items-center gap-2">
                    <span
                      aria-hidden="true"
                      className="h-1.5 w-1.5 rounded-full"
                      style={{ background: stem.accentHex }}
                    />
                    {stem.label}
                  </span>
                </th>
                <td className="py-2 pr-4">{stem.htdemucs6sMapping}</td>
                <td className="py-2">{stem.htdemucs4sMapping}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </dialog>
  );
}
