/**
 * The trim editor's rules: a file longer than 30 seconds is cut
 * to a part of it the user picks, at most 30 seconds long, from anywhere in
 * the file. Pure, so the limits are tested without a DOM.
 */

/** The longest custom alarm kept, and the length past which the editor opens. */
export const MAX_TRIM_SECONDS = 30;
/** The shortest part that can be kept. */
export const MIN_TRIM_SECONDS = 0.5;
/** An arrow key moves a handle this far; with Shift, ten times as far. */
export const STEP_SECONDS = 0.5;

export interface Selection {
  start: number;
  end: number;
}

export type Handle = "start" | "end";

export function needsTrim(duration: number): boolean {
  return duration > MAX_TRIM_SECONDS;
}

/** The first 30 seconds (or the whole of a shorter file). */
export function initialSelection(duration: number): Selection {
  return { start: 0, end: Math.min(duration, MAX_TRIM_SECONDS) };
}

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/**
 * Moves one handle to `at` seconds. A handle never crosses the other (they
 * stay `MIN_TRIM_SECONDS` apart) and never leaves the file; pulled more than
 * 30 seconds from the other, it takes the other along.
 */
export function moveHandle(selection: Selection, handle: Handle, at: number, duration: number): Selection {
  const min = Math.min(MIN_TRIM_SECONDS, duration);
  if (handle === "start") {
    const start = clamp(at, 0, Math.max(0, duration - min));
    let end = Math.max(selection.end, start + min);
    if (end - start > MAX_TRIM_SECONDS) end = start + MAX_TRIM_SECONDS;
    return { start, end: Math.min(end, duration) };
  }
  const end = clamp(at, min, duration);
  let start = Math.min(selection.start, end - min);
  if (end - start > MAX_TRIM_SECONDS) start = end - MAX_TRIM_SECONDS;
  return { start: Math.max(0, start), end };
}

/** The handle nearer to `at`: what a click on the waveform moves. */
export function nearestHandle(selection: Selection, at: number): Handle {
  return Math.abs(at - selection.start) <= Math.abs(at - selection.end) ? "start" : "end";
}

/**
 * A key on a handle: ←/→ (and ↓/↑) step it, Shift ten times as far, Home and
 * End send it to the start or end of the file. `null` for any other key.
 */
export function keyMove(
  selection: Selection,
  handle: Handle,
  key: string,
  shift: boolean,
  duration: number,
): Selection | null {
  const step = STEP_SECONDS * (shift ? 10 : 1);
  const at = selection[handle];
  switch (key) {
    case "ArrowLeft":
    case "ArrowDown":
      return moveHandle(selection, handle, at - step, duration);
    case "ArrowRight":
    case "ArrowUp":
      return moveHandle(selection, handle, at + step, duration);
    case "Home":
      return moveHandle(selection, handle, 0, duration);
    case "End":
      return moveHandle(selection, handle, duration, duration);
    default:
      return null;
  }
}

/** The loudest sample in each of `buckets` equal slices, all channels together: the waveform. */
export function peaks(channels: Float32Array[], buckets: number): number[] {
  const length = channels[0]?.length ?? 0;
  const out = new Array<number>(buckets).fill(0);
  if (length === 0 || buckets <= 0) return out;
  for (let b = 0; b < buckets; b++) {
    const from = Math.floor((b * length) / buckets);
    const to = Math.max(from + 1, Math.floor(((b + 1) * length) / buckets));
    let peak = 0;
    for (const channel of channels) {
      // Every sample of a long file is millions: a stride keeps it quick and
      // still catches the shape.
      const stride = Math.max(1, Math.floor((to - from) / 400));
      for (let i = from; i < to && i < length; i += stride) {
        const v = Math.abs(channel[i] ?? 0);
        if (v > peak) peak = v;
      }
    }
    out[b] = Math.min(1, peak);
  }
  return out;
}

/** "1:05.5" — a time in the editor's labels. */
export function clock(seconds: number): string {
  const tenths = Math.round(Math.max(0, seconds) * 10);
  const minutes = Math.floor(tenths / 600);
  const rest = (tenths % 600) / 10;
  return `${minutes}:${rest < 10 ? "0" : ""}${rest.toFixed(1)}`;
}
