/**
 * Synthesizes an alert chime using the native Web Audio API (zero audio file dependencies)
 */
export function playApprovalChime(): void {
  try {
    const webkitAudioContext = (
      window as Window & typeof globalThis & { webkitAudioContext?: typeof window.AudioContext }
    ).webkitAudioContext;
    const AudioContextClass = window.AudioContext || webkitAudioContext;
    if (!AudioContextClass) return;

    const ctx = new AudioContextClass();

    // Two-tone rising chime (A5 -> D6)
    const now = ctx.currentTime;

    const osc1 = ctx.createOscillator();
    const gain1 = ctx.createGain();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(880, now); // A5
    gain1.gain.setValueAtTime(0.15, now);
    gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
    osc1.connect(gain1);
    gain1.connect(ctx.destination);
    osc1.start(now);
    osc1.stop(now + 0.25);

    const osc2 = ctx.createOscillator();
    const gain2 = ctx.createGain();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(1174.66, now + 0.12); // D6
    gain2.gain.setValueAtTime(0.2, now + 0.12);
    gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
    osc2.connect(gain2);
    gain2.connect(ctx.destination);
    osc2.start(now + 0.12);
    osc2.stop(now + 0.45);
  } catch (err) {
    console.warn('Could not play approval chime:', err);
  }
}
