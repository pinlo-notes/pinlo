/**
 * The four reminder voices for the web build — the same recipe as the
 * desktop's `platform/src/sound/synth.rs`, line for line, so a reminder
 * sounds the same in a browser tab as from the tray. `voices.test.ts` pins
 * the same fingerprints the Rust test does.
 *
 * Played through Web Audio: one phrase rendered into an `AudioBuffer` and
 * looped while an alarm rings, or played once for the Alert popover's ▶.
 * A browser only lets a page make sound after someone has interacted with
 * it, so an alarm in a tab nobody has clicked since it loaded stays silent
 * — the card still turns tan.
 */

export type VoiceName = "chime" | "bell" | "soft_rise" | "birdsong";

export const VOICES: VoiceName[] = ["chime", "bell", "soft_rise", "birdsong"];

export const SAMPLE_RATE = 22_050;
const PEAK = 0.7;

const PHRASE_SECONDS: Record<VoiceName, number> = {
  chime: 2.2,
  bell: 2.6,
  soft_rise: 3.0,
  birdsong: 2.4,
};

export function isVoice(sound: string): sound is VoiceName {
  return (VOICES as string[]).includes(sound);
}

type Partial = [ratio: number, amp: number, decay: number];

function strike(out: Float64Array, start: number, freq: number, amp: number, partials: Partial[]) {
  const first = Math.floor(start * SAMPLE_RATE);
  const attack = 0.004;
  for (let i = first; i < out.length; i++) {
    const t = (i - first) / SAMPLE_RATE;
    const rise = Math.min(t / attack, 1);
    let v = 0;
    for (const [ratio, a, decay] of partials) {
      v += a * Math.sin(2 * Math.PI * freq * ratio * t) * Math.exp(-t / decay);
    }
    out[i] = out[i]! + amp * rise * v;
  }
}

function hum(out: Float64Array, start: number, freq: number, amp: number) {
  const first = Math.floor(start * SAMPLE_RATE);
  const attack = 0.12;
  for (let i = first; i < out.length; i++) {
    const t = (i - first) / SAMPLE_RATE;
    const rise = t < attack ? Math.sin((Math.PI * t) / (2 * attack)) : 1;
    const fall = Math.exp(-t / 0.9);
    const v = Math.sin(2 * Math.PI * freq * t) + 0.25 * Math.sin(4 * Math.PI * freq * t);
    out[i] = out[i]! + amp * rise * fall * v;
  }
}

function chirp(out: Float64Array, start: number, from: number, to: number, dur: number, amp: number) {
  const first = Math.floor(start * SAMPLE_RATE);
  const count = Math.floor(dur * SAMPLE_RATE);
  let phase = 0;
  for (let n = 0; n < count && first + n < out.length; n++) {
    const u = n / count;
    const freq = from + (to - from) * u;
    phase += (2 * Math.PI * freq) / SAMPLE_RATE;
    const env = Math.sin(Math.PI * u) ** 2;
    out[first + n] = out[first + n]! + amp * env * (Math.sin(phase) + 0.1 * Math.sin(2 * phase));
  }
}

/** One phrase of `voice`: the sound and the silence before it repeats. */
export function phrase(voice: VoiceName): Float64Array {
  const out = new Float64Array(Math.floor(PHRASE_SECONDS[voice] * SAMPLE_RATE));
  switch (voice) {
    case "chime": {
      const partials: Partial[] = [
        [1.0, 1.0, 0.55],
        [2.0, 0.35, 0.25],
        [3.01, 0.12, 0.12],
      ];
      strike(out, 0.0, 1318.51, 0.5, partials);
      strike(out, 0.22, 1046.5, 0.5, partials);
      break;
    }
    case "bell":
      strike(out, 0.0, 392.0, 0.45, [
        [0.5, 0.35, 1.6],
        [1.0, 1.0, 1.2],
        [1.19, 0.45, 0.9],
        [1.5, 0.3, 0.7],
        [2.0, 0.35, 0.6],
        [2.74, 0.2, 0.35],
        [3.76, 0.12, 0.25],
      ]);
      break;
    case "soft_rise":
      hum(out, 0.0, 523.25, 0.35);
      hum(out, 0.42, 659.26, 0.45);
      hum(out, 0.84, 783.99, 0.55);
      break;
    case "birdsong":
      for (const [start, from, to, dur] of [
        [0.0, 2600, 4100, 0.07],
        [0.1, 2800, 4300, 0.07],
        [0.2, 3000, 4500, 0.06],
        [0.55, 4200, 2700, 0.12],
        [0.75, 3200, 3900, 0.05],
        [0.83, 3200, 3900, 0.05],
        [0.91, 3200, 3900, 0.05],
      ] as const) {
        chirp(out, start, from, to, dur, 0.45);
      }
      break;
  }
  let peak = 0;
  for (const v of out) peak = Math.max(peak, Math.abs(v));
  if (peak > 0) {
    const scale = PEAK / peak;
    for (let i = 0; i < out.length; i++) out[i] = out[i]! * scale;
  }
  const fade = Math.floor(0.01 * SAMPLE_RATE);
  const n = out.length;
  for (let k = 0; k < Math.min(fade, n); k++) out[n - 1 - k] = out[n - 1 - k]! * (k / fade);
  return out;
}

/** Mean square of a phrase — the cross-platform fingerprint. */
export function energy(samples: Float64Array): number {
  let sum = 0;
  for (const v of samples) sum += v * v;
  return sum / samples.length;
}

// ---------------------------------------------------------------------------
// Playback
// ---------------------------------------------------------------------------

let context: AudioContext | null = null;
let current: AudioBufferSourceNode | null = null;
const buffers = new Map<VoiceName, AudioBuffer>();

function audio(): AudioContext | null {
  if (typeof AudioContext === "undefined") return null;
  context ??= new AudioContext();
  return context;
}

/** Starts a voice, replacing whatever was playing. Silently does nothing where Web Audio is missing. */
export function playVoice(voice: VoiceName, loop: boolean): void {
  const ctx = audio();
  if (!ctx) return;
  stopVoice();
  let buffer = buffers.get(voice);
  if (!buffer) {
    const samples = phrase(voice);
    buffer = ctx.createBuffer(1, samples.length, SAMPLE_RATE);
    buffer.getChannelData(0).set(Float32Array.from(samples));
    buffers.set(voice, buffer);
  }
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.loop = loop;
  source.connect(ctx.destination);
  void ctx.resume().catch(() => {});
  source.start();
  current = source;
}

export function stopVoice(): void {
  try {
    current?.stop();
  } catch {
    /* already stopped */
  }
  current = null;
}
