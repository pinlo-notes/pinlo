import { describe, expect, it } from "vitest";

import { bytesToBase64, encodeWav, fadeEdges, sliceChannels } from "./wav";

const ascii = (bytes: Uint8Array, from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));

describe("the WAV encoder", () => {
  it("writes a 16-bit PCM RIFF header for the channels and rate given", () => {
    const left = new Float32Array([0, 0.5, -0.5]);
    const right = new Float32Array([1, -1, 0]);
    const wav = encodeWav([left, right], 44_100);
    const view = new DataView(wav.buffer);
    expect(wav.length).toBe(44 + 3 * 2 * 2);
    expect(ascii(wav, 0, 4)).toBe("RIFF");
    expect(view.getUint32(4, true)).toBe(wav.length - 8);
    expect(ascii(wav, 8, 16)).toBe("WAVEfmt ");
    expect(view.getUint32(16, true)).toBe(16);
    expect(view.getUint16(20, true)).toBe(1);
    expect(view.getUint16(22, true)).toBe(2);
    expect(view.getUint32(24, true)).toBe(44_100);
    expect(view.getUint32(28, true)).toBe(44_100 * 4);
    expect(view.getUint16(32, true)).toBe(4);
    expect(view.getUint16(34, true)).toBe(16);
    expect(ascii(wav, 36, 40)).toBe("data");
    expect(view.getUint32(40, true)).toBe(12);
  });

  it("interleaves the samples, scaled and clipped to 16 bits", () => {
    const wav = encodeWav([new Float32Array([0, 0.5, -0.5, 2]), new Float32Array([1, -1, 0, -2])], 8_000);
    const view = new DataView(wav.buffer);
    const samples = Array.from({ length: 8 }, (_, i) => view.getInt16(44 + i * 2, true));
    expect(samples).toEqual([0, 32767, 16384, -32768, -16384, 0, 32767, -32768]);
  });

  it("cuts the part between two times", () => {
    const channel = Float32Array.from({ length: 10 }, (_, i) => i / 10);
    const cut = sliceChannels([channel], 10, 0.2, 0.5)[0] ?? new Float32Array(0);
    expect(Array.from(cut)).toEqual([0.2, 0.3, 0.4].map((v) => Math.fround(v)));
    expect(sliceChannels([channel], 10, 0.8, 5)[0]?.length).toBe(2);
  });

  it("fades the edges in and out so a cut does not click", () => {
    const channel = new Float32Array(100).fill(1);
    fadeEdges([channel], 1_000, 0.01);
    expect(channel[0]).toBe(0);
    expect(channel[99]).toBe(0);
    expect(channel[5]).toBeCloseTo(0.5);
    expect(channel[50]).toBe(1);
  });

  it("base64s the bytes, long ones too", () => {
    expect(bytesToBase64(new TextEncoder().encode("hello"))).toBe("aGVsbG8=");
    const big = new Uint8Array(100_000).fill(65);
    expect(atob(bytesToBase64(big)).length).toBe(100_000);
  });
});
