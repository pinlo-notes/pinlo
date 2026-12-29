import {
  heroScale,
  K_MAX,
  K_MIN,
  MIN_SHEET_GAP,
  stageScale,
  SWITCHER_ABOVE,
  SWITCHER_BAND,
  SWITCHER_H,
  SWITCHER_INSET,
  SWITCHER_RADIUS,
  SWITCHER_W,
} from "./stage";

describe("stageScale", () => {
  it("is exactly 1 at the artboard's own size", () => {
    expect(stageScale(1920, 1080)).toBe(1);
  });

  it("follows the tighter of the two axes", () => {
    // The test screen's work area: 1920 wide but only 1032 tall.
    expect(stageScale(1920, 1032)).toBeCloseTo(1032 / 1080, 5);
    expect(stageScale(1400, 1080)).toBeCloseTo(1400 / 1920, 5);
  });

  it("stops shrinking at the floor, so a tiny window scrolls instead", () => {
    // The maintainer's 466x393 screenshot: the raw scale would be 0.24.
    expect(stageScale(466, 393)).toBe(K_MIN);
  });

  it("stops growing at the ceiling", () => {
    expect(stageScale(3840 * 2, 2160 * 2)).toBe(K_MAX);
  });
});

describe("heroScale", () => {
  it("is exactly k at 16:9 and in any window wider than that", () => {
    expect(heroScale(1920, 1080)).toBeCloseTo(1, 6);
    expect(heroScale(1920, 1032)).toBeCloseTo(stageScale(1920, 1032), 6);
    expect(heroScale(3000, 900)).toBeCloseTo(stageScale(3000, 900), 6);
  });

  it("grows into a narrow window's spare height, capped at 78% of its width", () => {
    const k = stageScale(958, 1030);
    const hero = heroScale(958, 1030);
    expect(hero).toBeGreaterThan(k);
    expect(880 * hero).toBeCloseTo(0.78 * 958, 6);
  });

  it("never pushes the sheet: the hero and the switcher's band fit what the rest leaves", () => {
    for (const [w, h] of [
      [1200, 700],
      [958, 1030],
      [1920, 1080],
      [744, 1023],
      [1000, 720],
    ] as const) {
      const k = stageScale(w, h);
      const hero = heroScale(w, h);
      const stack = (62 + MIN_SHEET_GAP + 301) * k + 591.4 * hero + SWITCHER_BAND;
      expect(stack, `${w}x${h}`).toBeLessThanOrEqual(h + 1e-6);
    }
  });

  it("never draws bigger than a full-width window of the same height would", () => {
    expect(heroScale(1264, 1023)).toBeCloseTo(stageScale(1920, 1023), 6);
  });

  it("never shrinks below k", () => {
    expect(heroScale(500, 400)).toBe(stageScale(500, 400));
  });
});

describe("the page switcher", () => {
  it("is one size at every window size: plain pixels, no scale", () => {
    expect([SWITCHER_W, SWITCHER_H, SWITCHER_BAND]).toEqual([384, 42, 62]);
  });

  it("fits the narrowest main window (480) with its 12px gutters", () => {
    expect(SWITCHER_W + 2 * 12).toBeLessThanOrEqual(480);
  });

  // At 150% a 3px padding inside a 1px border (one device pixel
  // once Chromium snaps it) put the pill 5 device px under the line, 4 over it.
  it("keeps the pill a whole number of device pixels in from the bar's edge at every Windows scale", () => {
    for (let scale = 1; scale <= 3.5; scale += 0.25) {
      expect(Number.isInteger(SWITCHER_INSET * scale), `${scale * 100}%`).toBe(true);
    }
  });

  it("leaves the 1px line a 3px gap to the pill, and curves the pill with the bar", () => {
    expect(SWITCHER_INSET - 1).toBe(3);
    expect(SWITCHER_RADIUS - SWITCHER_INSET).toBeGreaterThan(0);
  });

  it("sits in the middle of its band", () => {
    expect(SWITCHER_ABOVE).toBe(10);
    expect(SWITCHER_ABOVE + SWITCHER_H + SWITCHER_ABOVE).toBe(SWITCHER_BAND);
  });
});
