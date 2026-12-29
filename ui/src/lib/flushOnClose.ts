import { flushNoteForms } from "../components/overlay/useNoteForm";

/** The part of Tauri's window this needs: hearing that it is asked to close. */
export interface ClosingWindow {
  onCloseRequested(handler: () => Promise<void>): Promise<() => void>;
}

/** Longest a close waits for the flush: a stuck write must never keep a window open. */
const FLUSH_LIMIT_MS = 1000;

/**
 * Writes any Edit still waiting on its debounce before the window goes
 * (S1). An Edit writes 400 ms after the last change and when the
 * form unmounts; a window closed by Alt+F4 or the taskbar is destroyed with
 * the form still mounted, and the last words typed were lost.
 *
 * With a listener on its close request, Tauri holds the close, runs this,
 * then destroys the window itself (the capability's
 * `core:window:allow-destroy`). The window still closes if the write fails
 * or takes longer than a second.
 */
export function flushOnClose(window: ClosingWindow): Promise<() => void> {
  return window.onCloseRequested(async () => {
    await Promise.race([
      flushNoteForms().catch(() => undefined),
      new Promise((resolve) => setTimeout(resolve, FLUSH_LIMIT_MS)),
    ]);
  });
}
