import { useCallback, useEffect, useRef, useState, type RefObject } from "react";

import {
  betweenViews,
  clampView,
  contentRect,
  edgePan,
  HOME_VIEW,
  leastZoom,
  softPan,
  wheelZoom,
  zoomAt,
  type BoardRect,
  type BoardView,
  type OpenSides,
} from "../../lib/board";
import { prefersReducedMotion } from "../../lib/motion";
import { isNotch, MOUSE_NOTCH } from "../../lib/wheel";
import { useOverlay } from "../../store/overlay";

/** A glide to a new view: the zoom bar, its keys, Fit, "N more below". */
const GLIDE_MS = 200;
/** A click this soon after the board moved is the gesture's end, not a click on the glass. */
const GESTURE_TAP_MS = 400;
/** A held card waits this long at the edge before the board moves, so a drag across to another screen doesn't move it. */
const EDGE_WAIT_MS = 250;

/** What takes the wheel for itself: the bar and the sheets. */
const OWN_WHEEL = '[role="toolbar"], [role="dialog"], [data-focus-search], [data-focus-filter]';

export interface Canvas {
  screen: { width: number; height: number };
  cards: BoardRect[];
}

/**
 * How the Focused board is looked at, and everything that moves it: the
 * wheel, a trackpad's scroll and pinch, a glide, and a card held at the edge.
 */
export function useBoardView(canvasRef: RefObject<Canvas>) {
  const [view, setShown] = useState<BoardView>(HOME_VIEW);
  const nowRef = useRef<BoardView>(HOME_VIEW);
  const glideRef = useRef<{ frame: number; goal: BoardView } | null>(null);
  const movedAtRef = useRef(-Infinity);

  const show = useCallback((next: BoardView) => {
    const now = nowRef.current;
    if (next.zoom === now.zoom && next.x === now.x && next.y === now.y) return;
    nowRef.current = next;
    setShown(next);
  }, []);

  const stopGlide = useCallback(() => {
    if (glideRef.current) cancelAnimationFrame(glideRef.current.frame);
    glideRef.current = null;
  }, []);

  /** A view kept within what there is to see. */
  const settle = useCallback(
    (next: BoardView) => {
      const { screen, cards } = canvasRef.current;
      return clampView(next, contentRect(screen, cards), screen, leastZoom(cards, screen));
    },
    [canvasRef],
  );

  /** At once, and whatever was gliding stops: a gesture, a board opening. */
  const setView = useCallback(
    (next: BoardView | ((now: BoardView) => BoardView)) => {
      stopGlide();
      show(typeof next === "function" ? next(nowRef.current) : next);
    },
    [show, stopGlide],
  );

  /** In a short glide (at once where Windows' animations are off). A second press goes on from where the first was headed. */
  const glideTo = useCallback(
    (next: (from: BoardView) => BoardView) => {
      const goal = next(glideRef.current?.goal ?? nowRef.current);
      stopGlide();
      if (prefersReducedMotion()) {
        show(goal);
        return;
      }
      const from = nowRef.current;
      const began = performance.now();
      const step = () => {
        const t = Math.min(1, Math.max(0, (performance.now() - began) / GLIDE_MS));
        show(betweenViews(from, goal, 1 - (1 - t) ** 3));
        glideRef.current = t < 1 ? { frame: requestAnimationFrame(step), goal } : null;
      };
      glideRef.current = { frame: requestAnimationFrame(step), goal };
    },
    [show, stopGlide],
  );

  /** A gesture moved the board just now (see `justMoved`). */
  const markMoved = useCallback(() => {
    movedAtRef.current = Date.now();
  }, []);
  const justMoved = useCallback(() => Date.now() - movedAtRef.current < GESTURE_TAP_MS, []);

  useEffect(() => {
    // A pinch says Ctrl is down; only the keyboard knows when it really is.
    let ctrlHeld = false;
    const onKey = (event: KeyboardEvent) => {
      ctrlHeld = event.type === "keydown" ? event.ctrlKey : event.ctrlKey && event.key !== "Control";
    };
    const onBlur = () => {
      ctrlHeld = false;
    };
    function onWheel(event: WheelEvent) {
      const target = event.target as Element | null;
      if (useOverlay.getState().mode !== "none") return;
      if (target?.closest?.(OWN_WHEEL)) return;
      event.preventDefault();
      markMoved();
      const { screen, cards } = canvasRef.current;
      if (event.ctrlKey) {
        const factor = wheelZoom(event.deltaY, !ctrlHeld && Math.abs(event.deltaY) < MOUSE_NOTCH);
        setView((now) => settle(zoomAt(now, now.zoom * factor, event.clientX, event.clientY, leastZoom(cards, screen))));
        return;
      }
      const dx = event.shiftKey && event.deltaX === 0 ? event.deltaY : event.deltaX;
      const dy = event.shiftKey ? 0 : event.deltaY;
      const notch = isNotch(event.deltaY || event.deltaX, event.deltaY ? legacy(event, "wheelDeltaY") : legacy(event, "wheelDeltaX"));
      setView((now) =>
        settle(notch ? { ...now, x: now.x - dx, y: now.y - dy } : softPan(now, -dx, -dy, contentRect(screen, cards), screen)),
      );
    }
    window.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keyup", onKey, true);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("wheel", onWheel);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("keyup", onKey, true);
      window.removeEventListener("blur", onBlur);
    };
  }, [canvasRef, markMoved, setView, settle]);

  // A card held near the edge: the board moves under it until it is taken
  // back in, let go, or there is no more board.
  const holdRef = useRef<{ x: number; y: number; open: OpenSides; since: number; last: number; frame: number } | null>(null);
  const holdCard = useCallback(
    (point: { x: number; y: number; open: OpenSides } | null) => {
      const speed = point && edgePan(point.x, point.y, canvasRef.current.screen, point.open);
      if (!point || !speed || (speed.x === 0 && speed.y === 0)) {
        if (holdRef.current) cancelAnimationFrame(holdRef.current.frame);
        holdRef.current = null;
        return;
      }
      if (holdRef.current) {
        Object.assign(holdRef.current, point);
        return;
      }
      const step = () => {
        const hold = holdRef.current;
        if (!hold) return;
        const now = performance.now();
        const seconds = Math.min(0.05, (now - hold.last) / 1000);
        hold.last = now;
        if (now - hold.since >= EDGE_WAIT_MS) {
          const by = edgePan(hold.x, hold.y, canvasRef.current.screen, hold.open);
          setView((at) => settle({ ...at, x: at.x + by.x * seconds, y: at.y + by.y * seconds }));
        }
        hold.frame = requestAnimationFrame(step);
      };
      const now = performance.now();
      holdRef.current = { ...point, since: now, last: now, frame: requestAnimationFrame(step) };
    },
    [canvasRef, setView, settle],
  );

  useEffect(
    () => () => {
      stopGlide();
      if (holdRef.current) cancelAnimationFrame(holdRef.current.frame);
      holdRef.current = null;
    },
    [stopGlide],
  );

  return { view, setView, glideTo, settle, markMoved, justMoved, holdCard };
}

/** The wheel event's old whole-notch numbers, which the DOM types leave out. */
function legacy(event: WheelEvent, key: "wheelDeltaX" | "wheelDeltaY"): number | undefined {
  return (event as unknown as Record<string, number | undefined>)[key];
}
