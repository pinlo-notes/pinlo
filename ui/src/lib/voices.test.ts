import { describe, expect, it } from "vitest";

import { energy, phrase, SAMPLE_RATE, VOICES } from "./voices";

/**
 * The same four numbers `platform/src/sound/synth.rs` pins: the web build's
 * voices are the desktop's, sample for sample (to floating-point noise).
 */
const FINGERPRINTS = {
  chime: 0.0175433965495317,
  bell: 0.016277561730477192,
  soft_rise: 0.02659815208190114,
  birdsong: 0.017512036062547046,
};

describe("the reminder voices on the web", () => {
  it("match the desktop's fingerprints", () => {
    for (const voice of VOICES) {
      expect(Math.abs(energy(phrase(voice)) - FINGERPRINTS[voice])).toBeLessThan(1e-12);
    }
  });

  it("are normalised phrases that end silent", () => {
    for (const voice of VOICES) {
      const p = phrase(voice);
      let peak = 0;
      for (const v of p) peak = Math.max(peak, Math.abs(v));
      expect(peak).toBeCloseTo(0.7, 9);
      expect(Math.abs(p[p.length - 1]!)).toBe(0);
      expect(p.length / SAMPLE_RATE).toBeGreaterThan(2);
    }
  });
});
