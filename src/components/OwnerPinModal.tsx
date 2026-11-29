import { useCallback, useEffect, useRef, useState } from 'react';
import { Delete, Lock, ShieldCheck, X } from 'lucide-react';
import { verifyPin } from '../services/pinAuthService';
import { playScanErrorBeep, playScanSuccessBeep } from '../services/soundFeedback';

interface OwnerPinModalProps {
  open: boolean;
  storedHash: string;
  title?: string;
  subtitle?: string;
  onSuccess: () => void;
  onCancel: () => void;
}

const KEYPAD_ROWS: readonly (readonly string[])[] = [
  ['1', '2', '3'],
  ['4', '5', '6'],
  ['7', '8', '9'],
];

export function OwnerPinModal({
  open,
  storedHash,
  title = 'Enter 4-Digit Owner PIN',
  subtitle = 'Verify Owner PIN to unlock protected shop controls.',
  onSuccess,
  onCancel,
}: OwnerPinModalProps) {
  const [digits, setDigits] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [verifying, setVerifying] = useState<boolean>(false);
  const verifyingRef = useRef<boolean>(false);

  useEffect(() => {
    if (open) {
      setDigits('');
      setError(null);
      setVerifying(false);
      verifyingRef.current = false;
    }
  }, [open]);

  const submitPin = useCallback(
    async (candidate: string) => {
      if (verifyingRef.current) return;
      verifyingRef.current = true;
      setVerifying(true);
      try {
        const matched = await verifyPin(candidate, storedHash);
        if (matched) {
          playScanSuccessBeep();
          setDigits('');
          setError(null);
          onSuccess();
        } else {
          playScanErrorBeep();
          setError('Incorrect 4-digit Owner PIN. Please try again.');
          setDigits('');
        }
      } catch {
        playScanErrorBeep();
        setError('Unable to verify PIN right now. Please try again.');
        setDigits('');
      } finally {
        verifyingRef.current = false;
        setVerifying(false);
      }
    },
    [onSuccess, storedHash]
  );

  const appendDigit = useCallback(
    (digit: string) => {
      if (verifyingRef.current) return;
      setError(null);
      setDigits((prev) => {
        if (prev.length >= 4) return prev;
        const next = prev + digit;
        if (next.length === 4) {
          void submitPin(next);
        }
        return next;
      });
    },
    [submitPin]
  );

  const handleBackspace = useCallback(() => {
    if (verifyingRef.current) return;
    setError(null);
    setDigits((prev) => prev.slice(0, -1));
  }, []);

  const handleClear = useCallback(() => {
    if (verifyingRef.current) return;
    setError(null);
    setDigits('');
  }, []);

  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onCancel();
        return;
      }
      if (event.key === 'Backspace') {
        event.preventDefault();
        handleBackspace();
        return;
      }
      if (/^[0-9]$/.test(event.key)) {
        event.preventDefault();
        appendDigit(event.key);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [appendDigit, handleBackspace, onCancel, open]);

  if (!open) {
    return null;
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="owner-pin-modal-title"
      data-testid="owner-pin-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4"
    >
      <div className="w-full max-w-sm overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
              <Lock aria-hidden="true" className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h2
                id="owner-pin-modal-title"
                className="text-base font-bold text-slate-900"
              >
                {title}
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Cancel PIN entry"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
          >
            <X aria-hidden="true" className="h-4 w-4" />
          </button>
        </div>

        {/* PIN Dots Indicator */}
        <div className="px-6 pt-6 pb-4">
          <div
            aria-label={`${digits.length} of 4 PIN digits entered`}
            className="flex items-center justify-center gap-4"
          >
            {[0, 1, 2, 3].map((index) => {
              const filled = index < digits.length;
              return (
                <span
                  key={index}
                  className={`flex h-12 w-12 items-center justify-center rounded-xl border-2 transition-colors ${
                    error
                      ? 'border-rose-400 bg-rose-50'
                      : filled
                        ? 'border-indigo-600 bg-indigo-50'
                        : 'border-slate-200 bg-slate-50'
                  }`}
                >
                  <span
                    className={`h-3 w-3 rounded-full transition-transform ${
                      filled ? 'scale-100 bg-indigo-600' : 'scale-0 bg-transparent'
                    }`}
                  />
                </span>
              );
            })}
          </div>

          <div className="mt-3 min-h-[20px] text-center">
            {error ? (
              <p role="alert" data-testid="owner-pin-error" className="text-xs font-semibold text-rose-600">
                {error}
              </p>
            ) : verifying ? (
              <p className="text-xs font-medium text-indigo-600">Verifying PIN...</p>
            ) : (
              <p className="text-xs text-slate-500">
                Tap digits below or type on your keyboard
              </p>
            )}
          </div>

          {/* 3x4 Touch Keypad */}
          <div className="mt-4 grid grid-cols-3 gap-2.5">
            {KEYPAD_ROWS.map((row) =>
              row.map((num) => (
                <button
                  key={num}
                  type="button"
                  disabled={verifying}
                  onClick={() => appendDigit(num)}
                  data-testid={`pin-key-${num}`}
                  className="flex h-13 items-center justify-center rounded-xl border border-slate-200 bg-white font-mono text-xl font-bold text-slate-900 tabular-nums transition-colors hover:bg-slate-50 active:bg-indigo-50 disabled:opacity-50"
                >
                  {num}
                </button>
              ))
            )}

            <button
              type="button"
              disabled={verifying || digits.length === 0}
              onClick={handleClear}
              aria-label="Clear PIN"
              className="flex h-13 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-40"
            >
              Clear
            </button>

            <button
              type="button"
              disabled={verifying}
              onClick={() => appendDigit('0')}
              data-testid="pin-key-0"
              className="flex h-13 items-center justify-center rounded-xl border border-slate-200 bg-white font-mono text-xl font-bold text-slate-900 tabular-nums transition-colors hover:bg-slate-50 active:bg-indigo-50 disabled:opacity-50"
            >
              0
            </button>

            <button
              type="button"
              disabled={verifying || digits.length === 0}
              onClick={handleBackspace}
              aria-label="Backspace PIN digit"
              className="flex h-13 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-40"
            >
              <Delete aria-hidden="true" className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-5 py-3">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-500">
            <ShieldCheck aria-hidden="true" className="h-3.5 w-3.5 text-emerald-600" />
            <span>Auto-locks after 15m idle</span>
          </span>
          <button
            type="button"
            onClick={onCancel}
            className="inline-flex h-9 items-center rounded-lg px-3 text-xs font-semibold text-slate-600 hover:bg-slate-200/70 hover:text-slate-900"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
