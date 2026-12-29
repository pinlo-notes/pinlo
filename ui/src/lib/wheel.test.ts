import { describe, expect, it } from "vitest";

import {
  GESTURE_IDLE_MS,
  IDLE_GESTURE,
  MAX_DOTS,
  STEP_INTERVAL_MS,
  STEP_THRESHOLD,
  WHEEL_CARD_HEIGHT,
  WHEEL_PEEK,
  canStep,
  cardPose,
  counterText,
  deltaPx,
  dots,
  inPlace,
  pickWheel,
  stepIndex,
  wheelGesture,
  type GestureState,
  type WheelInput,
} from "./wheel";

describe("cardPose", () => {
  it("puts the front card full size on top", () => {
    expect(cardPose(0)).toEqual({ y: 0, scale: 1, opacity: 1, z: 3 });
  });

  it("peeks the neighbours 70 past the front card's edges, smaller and dim, behind it", () => {
    const above = cardPose(-1);
    const below = cardPose(1);
    expect(above.opacity).toBe(0.4);
    expect(above.scale).toBe(0.94);
    expect(above.z).toBeLessThan(cardPose(0).z);
    // The scaled card's top edge, relative to the front card's top.
    const top = above.y + (WHEEL_CARD_HEIGHT * (1 - above.scale)) / 2;
    expect(top).toBeCloseTo(-WHEEL_PEEK);
    const bottom = WHEEL_CARD_HEIGHT + below.y - (WHEEL_CARD_HEIGHT * (1 - below.scale)) / 2;
    expect(bottom).toBeCloseTo(WHEEL_CARD_HEIGHT + WHEEL_PEEK);
  });

  it("hides cards two away behind the neighbours", () => {
    for (const offset of [-3, -2, 2, 5]) {
      const pose = cardPose(offset);
      expect(pose.opacity).toBe(0);
      expect(pose.z).toBeLessThan(cardPose(Math.sign(offset)).z);
    }
  });
});

describe("stepping", () => {
  it("moves one card and clamps at both ends", () => {
    expect(stepIndex(0, 1, 3)).toBe(1);
    expect(stepIndex(2, 1, 3)).toBe(2);
    expect(stepIndex(0, -1, 3)).toBe(0);
    expect(stepIndex(1, -1, 3)).toBe(0);
    expect(stepIndex(0, 1, 0)).toBe(0);
  });

  it("knows when there is no card that way", () => {
    expect(canStep(2, 1, 3)).toBe(false);
    expect(canStep(0, -1, 3)).toBe(false);
    expect(canStep(1, 1, 3)).toBe(true);
    expect(canStep(0, 1, 1)).toBe(false);
  });
});

describe("the header's counter and dots", () => {
  it("reads x of n at rest and from → to mid-step", () => {
    expect(counterText(1, 3, null)).toBe("2 of 3");
    expect(counterText(1, 3, 0)).toBe("1 → 2 of 3");
    expect(counterText(0, 3, 1)).toBe("2 → 1 of 3");
    expect(counterText(1, 3, 1)).toBe("2 of 3");
  });

  it("draws the current dot as a pill, both ends while a step runs", () => {
    expect(dots(1, 3, null)).toEqual([false, true, false]);
    expect(dots(1, 3, 0)).toEqual([true, true, false]);
    expect(dots(0, MAX_DOTS + 1, null)).toEqual([]);
    expect(dots(0, MAX_DOTS, null)).toHaveLength(MAX_DOTS);
  });
});

describe("wheelGesture", () => {
  /** A wheel that takes the gesture whichever way it goes, unless told otherwise. */
  const over = (
    wheel: string | null,
    dy: number,
    time: number,
    extra: { inPlace?: boolean; canStep?: (direction: 1 | -1) => boolean } = {},
  ): WheelInput => ({
    time,
    dy,
    notch: Math.abs(dy) >= 100,
    pick: (direction) => (wheel !== null && (extra.inPlace ?? true) && (extra.canStep ?? (() => true))(direction) ? wheel : null),
  });

  function run(inputs: WheelInput[], start: GestureState = IDLE_GESTURE) {
    let state = start;
    return inputs.map((input) => {
      const result = wheelGesture(state, input);
      state = result.state;
      return result.action;
    });
  }

  it("takes one step for a mouse notch", () => {
    expect(run([over("a", 100, 0)])).toEqual(["step"]);
  });

  it("takes one step per notch of a mouse spun fast, like a knob", () => {
    expect(run([0, 40, 80, 120].map((t) => over("a", 100, t)))).toEqual(["step", "step", "step", "step"]);
  });

  /**
   * Emulated trackpad swipes: a frame's worth of travel every
   * 16 ms, the finger's stretch then the momentum decaying, as a precision
   * touchpad's stream reaches the page. How many cards each one moves.
   */
  function swipe(fingerMs: number, perFrame: number, momentum: number) {
    const inputs: WheelInput[] = [];
    let t = 0;
    const frame = (dy: number, time: number): WheelInput => ({ ...over("a", dy, time), notch: false });
    for (; t < fingerMs; t += 16) inputs.push(frame(perFrame, t));
    for (let v = perFrame * momentum; v >= 1; v *= 0.9, t += 16) inputs.push(frame(v, t));
    const actions = run(inputs);
    const travel = inputs.reduce((sum, input) => sum + input.dy, 0);
    return { steps: actions.filter((a) => a === "step").length, passes: actions.filter((a) => a === "pass").length, travel, ms: t };
  }

  it.each([
    // name, finger ms, px a frame, momentum, cards
    ["a brush (15 px), which moves nothing", 80, 3, 0, 0],
    ["a slow short swipe (95 px)", 250, 5, 0.5, 1],
    ["an unhurried swipe (220 px)", 300, 8, 1, 2],
    ["a long swipe (480 px)", 400, 14, 1, 3],
    ["a quick swipe (630 px)", 200, 28, 1, 3],
    ["a hard flick (890 px)", 120, 45, 1.2, 3],
    ["a very hard flick (1600 px)", 150, 70, 1.3, 4],
  ])("paces %s", (_name, fingerMs, perFrame, momentum, cards) => {
    const result = swipe(fingerMs, perFrame, momentum);
    expect(result.passes).toBe(0);
    expect(result.steps).toBe(cards);
  });

  it("never steps a trackpad faster than its pace, however hard the flick", () => {
    const inputs = Array.from({ length: 60 }, (_, i) => over("a", 45, i * 16));
    let state = IDLE_GESTURE;
    const times: number[] = [];
    for (const input of inputs) {
      const result = wheelGesture(state, input);
      state = result.state;
      if (result.action === "step") times.push(input.time);
    }
    times.slice(1).forEach((time, i) => expect(time - times[i]!).toBeGreaterThanOrEqual(STEP_INTERVAL_MS));
  });

  it("does not bank travel that came too soon", () => {
    // One step, then a burst far past a step's travel inside the pace, then nothing.
    const actions = run([over("a", 40, 0), over("a", 45, 16), over("a", 45, 32), over("a", 45, 48), over("a", 45, 64), over("a", 45, 80)]);
    expect(actions.filter((a) => a === "step")).toHaveLength(1);
    // Past the pace, a step needs the travel again from nothing.
    expect(wheelGesture({ ...IDLE_GESTURE, owner: "a", direction: 1, stepped: true, last: 0, lastStep: 0, travelled: 0 }, over("a", 10, 400)).action).toBe("swallow");
  });

  it("steps only once the gesture has travelled the threshold", () => {
    const small = STEP_THRESHOLD / 4;
    expect(run([0, 1, 2, 3, 4].map((i) => over("a", small, i * 16)))).toEqual(["swallow", "swallow", "swallow", "step", "swallow"]);
  });

  it("starts a new gesture after a pause or a change of direction", () => {
    expect(run([over("a", 100, 0), over("a", 100, GESTURE_IDLE_MS + 1)])).toEqual(["step", "step"]);
    expect(run([over("a", 100, 0), over("a", -100, 20)])).toEqual(["step", "step"]);
  });

  it("hands the page a gesture at a wheel's last card (or first, going up)", () => {
    expect(run([over("a", 100, 0, { canStep: (d) => d === -1 })])).toEqual(["pass"]);
    expect(run([over("a", -100, 0, { canStep: (d) => d === 1 })])).toEqual(["pass"]);
  });

  it("never captures for a wheel that is not wholly in view, or outside any wheel", () => {
    expect(run([over("a", 100, 0, { inPlace: false })])).toEqual(["pass"]);
    expect(run([over(null, 100, 0)])).toEqual(["pass"]);
  });

  it("keeps a page scroll a page scroll when it carries a wheel into place", () => {
    const actions = run([
      over(null, 100, 0),
      over("b", 60, 16, { inPlace: false }),
      over("b", 40, 32),
      over("b", 20, 48),
    ]);
    expect(actions).toEqual(["pass", "pass", "pass", "pass"]);
  });

  it("keeps a captured gesture its wheel's after the step, so its end does not scroll the page", () => {
    const actions = run([over("a", 100, 0), over("a", 100, 50, { canStep: () => false }), over("a", 100, 100, { canStep: () => false })]);
    expect(actions).toEqual(["step", "swallow", "swallow"]);
  });

  it("stops a trackpad at the wheel's last card, and never hands the rest to the next wheel", () => {
    const flick = Array.from({ length: 40 }, (_, i) => ({ time: i * 16, dy: 30, notch: false, pick: () => (i < 12 ? "a" : "b") }));
    const actions = run(flick);
    expect(actions.slice(12).every((a) => a === "swallow")).toBe(true);
  });

  it("ignores a purely sideways turn", () => {
    expect(run([over("a", 0, 0)])).toEqual(["pass"]);
  });
});

describe("pickWheel", () => {
  const view = { top: 300, bottom: 900 };
  // Pinned in view on its last card; Everything else below the fold.
  const pinned = { key: "pinned", top: 346, bottom: 686, index: 2, count: 3 };
  const rest = { key: "rest", top: 754, bottom: 1094, index: 0, count: 11 };

  it("gives a gesture to the wheel under the pointer while it has a card that way", () => {
    expect(pickWheel([{ ...pinned, index: 0 }, rest], 500, view, 1)).toBe("pinned");
    expect(pickWheel([pinned, rest], 500, view, -1)).toBe("pinned");
  });

  it("at the last card, hands down to the page while the next wheel is not wholly in view", () => {
    expect(pickWheel([pinned, rest], 500, view, 1)).toBeNull();
  });

  it("hands on to the next wheel once it is in place, wherever the pointer is", () => {
    const scrolled = [
      { ...pinned, top: pinned.top - 227, bottom: pinned.bottom - 227 },
      { ...rest, top: rest.top - 227, bottom: rest.bottom - 227 },
    ];
    // Between the wheels: the one in view nearest the pointer.
    expect(pickWheel(scrolled, 520, view, 1)).toBe("rest");
    // Over the last card of a wheel still in view, in a tall window.
    const tall = { top: 300, bottom: 1200 };
    expect(pickWheel([pinned, rest], 500, tall, 1)).toBe("rest");
  });

  it("going up at a first card, the page scrolls until the wheel above is in place", () => {
    const scrolled = [
      { ...pinned, top: pinned.top - 227, bottom: pinned.bottom - 227 },
      { ...rest, top: rest.top - 227, bottom: rest.bottom - 227 },
    ];
    expect(pickWheel(scrolled, 600, view, -1)).toBeNull();
    expect(pickWheel([pinned, rest], 500, view, -1)).toBe("pinned");
  });

  it("leaves a wheel half out of view to the page, and the page to itself outside any wheel in view", () => {
    expect(pickWheel([{ ...rest, index: 3 }], 850, view, 1)).toBeNull();
    expect(pickWheel([], 500, view, 1)).toBeNull();
  });
});

describe("deltaPx", () => {
  it("normalises lines and pages to px", () => {
    expect(deltaPx(3, 0, 600)).toBe(3);
    expect(deltaPx(3, 1, 600)).toBe(48);
    expect(deltaPx(1, 2, 600)).toBe(600);
  });
});

describe("inPlace", () => {
  const view = { top: 300, bottom: 900 };
  it("is in place only when wholly in view", () => {
    expect(inPlace({ top: 346, bottom: 686 }, view)).toBe(true);
    expect(inPlace({ top: 754, bottom: 1094 }, view)).toBe(false);
    expect(inPlace({ top: 146, bottom: 486 }, view)).toBe(false);
  });

  it("in a view shorter than the wheel, when the wheel fills it", () => {
    const short = { top: 300, bottom: 500 };
    expect(inPlace({ top: 250, bottom: 590 }, short)).toBe(true);
    expect(inPlace({ top: 350, bottom: 690 }, short)).toBe(false);
  });
});
