/**
 * Operator surfaces' new-order chime — pure WebAudio, no asset to load.
 *
 * Browsers refuse audio before a user gesture, so the context is created
 * lazily and resumed on interaction. OwnerLayout already primes an
 * AudioContext on first interaction (window.__cafeboost_audio_ctx); reuse
 * it when present so KDS and the owner board stay independent of mount
 * order.
 */

type AudioCtx = AudioContext;

let ownCtx: AudioCtx | null = null;

function getCtx(): AudioCtx | null {
  const shared = (window as unknown as { __cafeboost_audio_ctx?: AudioCtx }).__cafeboost_audio_ctx;
  if (shared) return shared;
  if (!ownCtx) {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    ownCtx = new Ctor();
  }
  return ownCtx;
}

/** Call from any user-gesture handler to satisfy autoplay policies. */
export function primeAudio() {
  const ctx = getCtx();
  if (ctx && ctx.state === "suspended") void ctx.resume();
}

function tone(ctx: AudioCtx, freq: number, startAt: number, duration: number, gain = 0.08) {
  const osc = ctx.createOscillator();
  const amp = ctx.createGain();
  osc.type = "sine";
  osc.frequency.value = freq;
  amp.gain.setValueAtTime(0, ctx.currentTime + startAt);
  amp.gain.linearRampToValueAtTime(gain, ctx.currentTime + startAt + 0.02);
  amp.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + startAt + duration);
  osc.connect(amp).connect(ctx.destination);
  osc.start(ctx.currentTime + startAt);
  osc.stop(ctx.currentTime + startAt + duration + 0.05);
}

/** Bright two-tone "new order" ding. Safe to call before any gesture — it
 *  just stays silent until the browser allows audio. */
export function playNewOrderChime() {
  try {
    const ctx = getCtx();
    if (!ctx || ctx.state !== "running") return;
    tone(ctx, 880, 0, 0.18);
    tone(ctx, 1174.7, 0.16, 0.28);
  } catch {
    // Audio must never break the board.
  }
}

/** Lower, softer blip for order-ready transitions. */
export function playReadyBlip() {
  try {
    const ctx = getCtx();
    if (!ctx || ctx.state !== "running") return;
    tone(ctx, 660, 0, 0.22, 0.06);
  } catch {
    // Audio must never break the board.
  }
}
