const STORAGE_KEY = 'tc_hud_sound_enabled';

let audioCtx: AudioContext | null = null;

export function isHudSoundEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function setHudSoundEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, enabled ? 'true' : 'false');
  } catch {
    // Ignore storage write restrictions
  }
}

function getContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!isHudSoundEnabled()) return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!audioCtx) {
    audioCtx = new Ctor();
  }
  if (audioCtx.state === 'suspended') {
    void audioCtx.resume().catch(() => {
      // Ignore autoplay blocks until next gesture
    });
  }
  return audioCtx;
}

function playTone(
  freqStart: number,
  freqEnd: number,
  durationSec: number,
  gainPeak: number,
  type: OscillatorType = 'sine'
): void {
  const ctx = getContext();
  if (!ctx) return;
  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freqStart, now);
  osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), now + durationSec);

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + durationSec + 0.02);
}

export function playHudClick(): void {
  playTone(720, 480, 0.045, 0.028, 'triangle');
}

export function playHudPing(): void {
  playTone(960, 1320, 0.09, 0.022, 'sine');
}

export function playHudBoot(): void {
  playTone(220, 440, 0.22, 0.02, 'sine');
  window.setTimeout(() => {
    playTone(550, 880, 0.16, 0.018, 'triangle');
  }, 110);
}

export function playHudAlert(): void {
  playTone(390, 260, 0.14, 0.026, 'sawtooth');
}
