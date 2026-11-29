import { useEffect, useRef } from 'react';
import {
  HID_MAX_INTER_KEY_MS,
  HID_MIN_BARCODE_LENGTH,
  isHidBurstValid,
} from '../services/posScannerLogic';

interface UseHardwareScannerOptions {
  enabled: boolean;
  onScan: (barcode: string) => void;
}

function isEditableElement(el: Element | null): boolean {
  if (!el) return false;
  const tag = el.tagName.toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') {
    return true;
  }
  if (el instanceof HTMLElement && el.isContentEditable) {
    return true;
  }
  return false;
}

/**
 * Listens globally for USB / Bluetooth HID keyboard-wedge barcode scanners.
 * Detects rapid printable keystroke bursts (< 55ms inter-key gap, >= 6 chars) terminated by Enter,
 * while ignoring keystrokes when an editable input/textarea/select/contentEditable element is focused.
 */
export function useHardwareScanner({ enabled, onScan }: UseHardwareScannerOptions): void {
  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;

  useEffect(() => {
    if (!enabled) {
      return;
    }

    let buffer = '';
    let lastKeyTime = 0;

    const resetBuffer = () => {
      buffer = '';
      lastKeyTime = 0;
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }

      if (isEditableElement(document.activeElement)) {
        resetBuffer();
        return;
      }

      const now = performance.now();

      if (event.key === 'Enter') {
        if (
          isHidBurstValid(
            buffer,
            lastKeyTime,
            now,
            HID_MAX_INTER_KEY_MS,
            HID_MIN_BARCODE_LENGTH
          )
        ) {
          event.preventDefault();
          const scannedCode = buffer.trim();
          resetBuffer();
          onScanRef.current(scannedCode);
        } else {
          resetBuffer();
        }
        return;
      }

      // Only collect printable single-character keys
      if (event.key.length === 1) {
        if (lastKeyTime > 0 && now - lastKeyTime > HID_MAX_INTER_KEY_MS) {
          buffer = event.key;
        } else {
          buffer += event.key;
        }
        lastKeyTime = now;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [enabled]);
}
