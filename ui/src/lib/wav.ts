/**
 * A trimmed alarm sound, written as a plain 16-bit PCM WAV: the
 * format every desktop plays without a codec (the Windows shell sends WAV
 * through PlaySound).
 */

/** The samples of each channel between `start` and `end` seconds. */
export function sliceChannels(channels: Float32Array[], sampleRate: number, start: number, end: number): Float32Array<ArrayBuffer>[] {
  const length = channels[0]?.length ?? 0;
  const from = Math.max(0, Math.min(length, Math.round(start * sampleRate)));
  const to = Math.max(from, Math.min(length, Math.round(end * sampleRate)));
  return channels.map((channel) => channel.slice(from, to));
}

/**
 * Fades the first and last `seconds` in and out, in place, so a cut in the
 * middle of a sound starts and ends without a click.
 */
export function fadeEdges(channels: Float32Array[], sampleRate: number, seconds = 0.01): void {
  for (const channel of channels) {
    const n = Math.min(Math.floor(seconds * sampleRate), Math.floor(channel.length / 2));
    for (let i = 0; i < n; i++) {
      const gain = i / n;
      channel[i] = (channel[i] ?? 0) * gain;
      channel[channel.length - 1 - i] = (channel[channel.length - 1 - i] ?? 0) * gain;
    }
  }
}

/** Interleaves the channels into a RIFF/WAVE file of 16-bit samples. */
export function encodeWav(channels: Float32Array[], sampleRate: number): Uint8Array {
  const count = Math.max(1, channels.length);
  const frames = channels[0]?.length ?? 0;
  const dataBytes = frames * count * 2;
  const out = new Uint8Array(44 + dataBytes);
  const view = new DataView(out.buffer);
  const text = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) out[offset + i] = value.charCodeAt(i);
  };
  text(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, count, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * count * 2, true);
  view.setUint16(32, count * 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, dataBytes, true);
  let offset = 44;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < count; c++) {
      const sample = Math.max(-1, Math.min(1, channels[c]?.[i] ?? 0));
      view.setInt16(offset, sample < 0 ? Math.round(sample * 0x8000) : Math.round(sample * 0x7fff), true);
      offset += 2;
    }
  }
  return out;
}

/** Bytes as standard base64, for the shell command that saves them. */
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}
