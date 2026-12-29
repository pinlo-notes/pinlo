/**
 * A sound file read into samples by the webview's Web Audio, for
 * the trim editor: WebView2 decodes MP3, M4A/AAC, WAV, OGG and FLAC. A file
 * it cannot read (WMA) is `null`, and kept uncut.
 */

import { sliceChannels } from "./wav";

export interface DecodedSound {
  duration: number;
  sampleRate: number;
  channels: Float32Array[];
}

type AudioContextClass = typeof AudioContext;

function audioContextClass(): AudioContextClass | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { AudioContext?: AudioContextClass; webkitAudioContext?: AudioContextClass };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

export async function decodeSound(bytes: ArrayBuffer): Promise<DecodedSound | null> {
  const Context = audioContextClass();
  if (!Context || bytes.byteLength === 0) return null;
  const context = new Context();
  try {
    const buffer = await context.decodeAudioData(bytes.slice(0));
    const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
    return { duration: buffer.duration, sampleRate: buffer.sampleRate, channels };
  } catch {
    return null;
  } finally {
    void context.close().catch(() => {});
  }
}

/**
 * Plays `start`–`end` seconds of a decoded sound once; returns a function
 * that stops it. `onEnd` runs when it finishes or is stopped.
 */
export function playPart(sound: DecodedSound, start: number, end: number, onEnd: () => void): () => void {
  const Context = audioContextClass();
  if (!Context) {
    onEnd();
    return () => {};
  }
  const context = new Context();
  // Only the part: a long file's whole buffer is copied for nothing.
  const part = sliceChannels(sound.channels, sound.sampleRate, start, end);
  const length = part[0]?.length ?? 0;
  const buffer = context.createBuffer(Math.max(1, part.length), Math.max(1, length), sound.sampleRate);
  part.forEach((channel, i) => buffer.copyToChannel(channel, i));
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.connect(context.destination);
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    void context.close().catch(() => {});
    onEnd();
  };
  source.onended = finish;
  source.start();
  return () => {
    try {
      source.stop();
    } catch {
      // Already stopped.
    }
    finish();
  };
}
