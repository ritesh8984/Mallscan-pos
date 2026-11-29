const SOUND_PREF_KEY = 'mallscan_pos_v1_sound_enabled';

let audioContext: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  try {
    if (typeof window === 'undefined') {
      return null;
    }
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) {
      return null;
    }
    if (!audioContext) {
      audioContext = new AudioCtx();
    }
    if (audioContext.state === 'suspended') {
      void audioContext.resume().catch(() => {
        // Ignore browser autoplay restrictions when triggered outside user gesture
      });
    }
    return audioContext;
  } catch {
    return null;
  }
}

export function isSoundEnabled(): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return true;
    }
    const stored = window.localStorage.getItem(SOUND_PREF_KEY);
    if (stored === null) {
      return true;
    }
    return stored === 'true';
  } catch {
    return true;
  }
}

export function setSoundEnabled(enabled: boolean): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(SOUND_PREF_KEY, String(enabled));
    }
  } catch {
    // Gracefully ignore storage write errors
  }
}

function scheduleTone(
  ctx: AudioContext,
  frequencyHz: number,
  startOffsetSec: number,
  durationSec: number,
  gainPeak: number,
  type: OscillatorType
): void {
  const now = ctx.currentTime + startOffsetSec;
  const oscillator = ctx.createOscillator();
  const gainNode = ctx.createGain();

  oscillator.type = type;
  oscillator.frequency.setValueAtTime(frequencyHz, now);

  gainNode.gain.setValueAtTime(0.0001, now);
  gainNode.gain.exponentialRampToValueAtTime(gainPeak, now + 0.008);
  gainNode.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

  oscillator.connect(gainNode);
  gainNode.connect(ctx.destination);

  oscillator.start(now);
  oscillator.stop(now + durationSec + 0.01);
}

/**
 * Crisp high-pitched supermarket scanner beep (~1800 Hz, 90ms).
 */
export function playScanSuccessBeep(): void {
  if (!isSoundEnabled()) {
    return;
  }
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    scheduleTone(ctx, 1820, 0, 0.09, 0.16, 'sine');
  } catch {
    // Never break scanning on audio errors
  }
}

/**
 * Soft low double-tone (~320 Hz) for unknown barcodes or scan errors.
 */
export function playScanErrorBeep(): void {
  if (!isSoundEnabled()) {
    return;
  }
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    scheduleTone(ctx, 320, 0, 0.1, 0.14, 'triangle');
    scheduleTone(ctx, 270, 0.13, 0.12, 0.14, 'triangle');
  } catch {
    // Never break scanning on audio errors
  }
}
