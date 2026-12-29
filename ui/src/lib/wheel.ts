/**
 * The narrow window's wheel of cards, as pure functions:
 * where each card sits, what the section header's counter says, and who
 * owns a wheel gesture — a wheel of cards or the page.
 *
 * Measured off `References/YourNotes/narrow-wheel-rest-*.png` (@2x of a
 * 480 × 900 window, image px ÷ 2): the front card 200 tall at the content's
 * full width; the card before peeks 70 above it and the card after 70 below,
 * both at 0.94 scale (419 of 446 wide) and ~40 % opacity, partly behind the
 * front card. The wheel is 340 tall whether or not a neighbour is there.
 */

export const WHEEL_CARD_HEIGHT = 200;
/** The card's band as the narrow drawing has it (the wide grid's is 34). */
export const WHEEL_BAND_HEIGHT = 30;
/** What a neighbour shows above or below the front card. */
export const WHEEL_PEEK = 70;
export const WHEEL_HEIGHT = WHEEL_CARD_HEIGHT + 2 * WHEEL_PEEK;
export const PEEK_SCALE = 0.94;
export const PEEK_OPACITY = 0.4;

/** The maintainer's motion: 380 ms on this curve, transform and opacity only. */
export const WHEEL_MS = 380;
export const WHEEL_EASE = "cubic-bezier(0.32, 0.72, 0, 1)";
/** Reduced motion: the cards swap with a fade, no slide, no scale. */
export const WHEEL_REDUCED_MS = 120;

/** More dots than this would not fit beside the counter at 480 wide; the counter alone says where you are. */
export const MAX_DOTS = 12;

export interface CardPose {
  /** px, from the front card's place. */
  y: number;
  scale: number;
  opacity: number;
  z: number;
}

/**
 * A card's pose by its distance from the front one. A neighbour's visible
 * edge is `WHEEL_PEEK` past the front card's: centre offset = the peek plus
 * half the height it lost to its scale. Two away waits hidden just behind a
 * neighbour, so a step brings it in from there rather than from nowhere.
 */
export function cardPose(offset: number): CardPose {
  if (offset === 0) return { y: 0, scale: 1, opacity: 1, z: 3 };
  const sign = Math.sign(offset);
  const distance = Math.abs(offset);
  const peekShift = WHEEL_PEEK + (WHEEL_CARD_HEIGHT * (1 - PEEK_SCALE)) / 2;
  if (distance === 1) return { y: sign * peekShift, scale: PEEK_SCALE, opacity: PEEK_OPACITY, z: 2 };
  return { y: sign * peekShift, scale: PEEK_SCALE * PEEK_SCALE, opacity: 0, z: 1 };
}

/** One step from `index` in `direction`, held inside the section. */
export function stepIndex(index: number, direction: 1 | -1, count: number): number {
  return Math.min(Math.max(index + direction, 0), Math.max(count - 1, 0));
}

/** Whether the wheel has a card that way. */
export function canStep(index: number, direction: 1 | -1, count: number): boolean {
  return stepIndex(index, direction, count) !== index;
}

/** "2 of 3" at rest; "1 → 2 of 3" mid-step. */
export function counterText(index: number, count: number, from: number | null): string {
  if (from !== null && from !== index) return `${from + 1} → ${index + 1} of ${count}`;
  return `${index + 1} of ${count}`;
}

/** The dots: the current one a pill — both ends of a step while it runs. Empty past `MAX_DOTS`. */
export function dots(index: number, count: number, from: number | null): boolean[] {
  if (count > MAX_DOTS) return [];
  return Array.from({ length: count }, (_, i) => i === index || (from !== null && i === from));
}

/**
 * Who a wheel gesture belongs to, and how far it turns the wheel. A trackpad
 * sends a stream of small events with momentum and a mouse a notch at a
 * time; both are one gesture until the events pause for `GESTURE_IDLE_MS`
 * or turn round. The owner is decided on the gesture's first event and kept
 * to its end, so a gesture either turns a wheel or scrolls the page (passed
 * through whole — a wheel it carries into view does not grab it half-way).
 *
 * A turned wheel moves like a knob: each mouse
 * notch is one card, and a trackpad one card per `TRACKPAD_STEP` px of
 * travel, never sooner than `STEP_INTERVAL_MS` after the last — a slow
 * swipe moves one card, a long one a few, and a hard flick's momentum about
 * one card per step's time instead of racing through the section. Travel
 * that comes too soon is not banked. At the wheel's last card the rest of
 * the gesture is swallowed, a detent: the next gesture moves on.
 */
export const GESTURE_IDLE_MS = 180;
/** Accumulated px before a captured gesture's first step: under one mouse notch (100), a deliberate trackpad touch. */
export const STEP_THRESHOLD = 40;
/** A trackpad's travel, px, for each card after the first. */
export const TRACKPAD_STEP = 170;
/** The trackpad's quickest pace: a new step starts while the last is still sliding (`WHEEL_MS`), no sooner. */
export const STEP_INTERVAL_MS = 150;
/** A mouse notch is at least this big (100 px at rest), and comes as a whole number of 120 wheel units. */
export const MOUSE_NOTCH = 50;

/**
 * Whether a wheel event is a mouse's notch rather than a frame of a
 * trackpad's stream, whose frames can be as big in a flick: a notch reports
 * whole multiples of 120 in the (legacy) `wheelDeltaY`, a trackpad whatever
 * its travel came to.
 */
export function isNotch(deltaY: number, wheelDeltaY: number | undefined): boolean {
  return Math.abs(deltaY) >= MOUSE_NOTCH && wheelDeltaY !== undefined && wheelDeltaY !== 0 && wheelDeltaY % 120 === 0;
}

export interface GestureState {
  /** The wheel that owns the gesture, `"page"`, or null before the first event. */
  owner: string | null;
  direction: 1 | -1 | 0;
  /** px since the last step (or the gesture's start). */
  travelled: number;
  stepped: boolean;
  last: number;
  /** When the gesture last stepped. */
  lastStep: number;
}

export const IDLE_GESTURE: GestureState = {
  owner: null,
  direction: 0,
  travelled: 0,
  stepped: false,
  last: -Infinity,
  lastStep: -Infinity,
};

export interface WheelInput {
  time: number;
  /** Vertical delta in px (see `deltaPx`). */
  dy: number;
  /** A mouse's notch (see `isNotch`): one card each. */
  notch: boolean;
  /** The wheel that would take a gesture going this way, or null for the page (see `pickWheel`). */
  pick: (direction: 1 | -1) => string | null;
}

export type WheelAction = "step" | "swallow" | "pass";

export function wheelGesture(state: GestureState, input: WheelInput): { state: GestureState; action: WheelAction; direction: 1 | -1 } {
  const direction: 1 | -1 = input.dy < 0 ? -1 : 1;
  if (input.dy === 0) return { state, action: "pass", direction };

  const fresh = input.time - state.last > GESTURE_IDLE_MS || direction !== state.direction || state.owner === null;
  let next: GestureState = fresh
    ? {
        owner: input.pick(direction) ?? "page",
        direction,
        travelled: 0,
        stepped: false,
        last: input.time,
        lastStep: -Infinity,
      }
    : { ...state, last: input.time };

  if (next.owner === "page") return { state: next, action: "pass", direction };

  const distance = Math.abs(input.dy);
  const swallow = { state: { ...next, travelled: 0 }, action: "swallow" as const, direction };
  // Past the first step, the owner must still have a card this way: at its
  // end the gesture stops (it never hands on mid-way).
  if (next.stepped && input.pick(direction) !== next.owner) return swallow;
  const stepped = { state: { ...next, travelled: 0, stepped: true, lastStep: input.time }, action: "step" as const, direction };
  if (input.notch) return stepped;

  const need = next.stepped ? TRACKPAD_STEP : STEP_THRESHOLD;
  next = { ...next, travelled: Math.min(next.travelled + distance, need) };
  if (next.travelled < need) return { state: next, action: "swallow", direction };
  if (input.time - next.lastStep < STEP_INTERVAL_MS) return { state: next, action: "swallow", direction };
  return stepped;
}

export interface WheelSpot extends Box {
  key: string;
  index: number;
  count: number;
}

/**
 * Which wheel a gesture going `direction` belongs to, or null for the page.
 * It starts at the wheel under the pointer — or, between wheels, the one in
 * view nearest the pointer — and a wheel with no card that way hands on to
 * the next wheel along, but only to one already wholly in view: the page
 * scrolls a wheel into place before that wheel takes over. `wheels` are in
 * page order.
 */
export function pickWheel(wheels: readonly WheelSpot[], pointerY: number, view: Box, direction: 1 | -1): string | null {
  let start = wheels.findIndex((w) => pointerY >= w.top && pointerY <= w.bottom);
  if (start < 0) {
    let best = Infinity;
    wheels.forEach((w, i) => {
      if (!inPlace(w, view)) return;
      const distance = pointerY < w.top ? w.top - pointerY : pointerY - w.bottom;
      if (distance < best) {
        best = distance;
        start = i;
      }
    });
  }
  for (let i = start; i >= 0 && i < wheels.length; i += direction) {
    const wheel = wheels[i];
    if (!wheel || !inPlace(wheel, view)) return null;
    if (canStep(wheel.index, direction, wheel.count)) return wheel.key;
  }
  return null;
}

/** A wheel event's vertical delta in px, whatever unit it came in. */
export function deltaPx(deltaY: number, deltaMode: number, pageHeight: number): number {
  if (deltaMode === 1) return deltaY * 16;
  if (deltaMode === 2) return deltaY * pageHeight;
  return deltaY;
}

interface Box {
  top: number;
  bottom: number;
}

/**
 * Whether a wheel is in place to take the wheel: wholly inside the page's
 * scrolled view — or, in a window too short for that, filling it.
 */
export function inPlace(wheel: Box, view: Box): boolean {
  const slack = 1;
  if (wheel.bottom - wheel.top > view.bottom - view.top) {
    return wheel.top <= view.top + slack && wheel.bottom >= view.bottom - slack;
  }
  return wheel.top >= view.top - slack && wheel.bottom <= view.bottom + slack;
}
