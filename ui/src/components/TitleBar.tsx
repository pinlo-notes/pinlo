import { useEffect, useState } from "react";

import { isTauri } from "../platform";

/**
 * The frameless window's title strip.
 *
 * Only the desktop main window has it: the Rust side builds that window with
 * `decorations(false)` (`surfaces.rs`, `show_main_window`), so the strip is
 * where dragging and the − □ × buttons live. A browser tab has its own
 * chrome and gets nothing here; focus mode and the New note window never
 * render `App`.
 *
 * `data-tauri-drag-region` is Tauri's own drag handle: it also gives
 * double-click-to-maximise for free (`internal-toggle-maximize`). The buttons
 * call `@tauri-apps/api/window`, loaded lazily so the web bundle and the test
 * runner never import it.
 */
export default function TitleBar() {
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (!isTauri()) return;
    let stop: (() => void) | undefined;
    let cancelled = false;
    void (async () => {
      const { getCurrentWindow } = await import("@tauri-apps/api/window");
      const current = getCurrentWindow();
      if (cancelled) return;
      setMaximized(await current.isMaximized());
      stop = await current.onResized(async () => setMaximized(await current.isMaximized()));
    })().catch(() => {
      /* No window API here; the buttons stay inert rather than crashing. */
    });
    return () => {
      cancelled = true;
      stop?.();
    };
  }, []);

  if (!isTauri()) return null;

  async function act(action: "minimize" | "toggleMaximize" | "close") {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    await getCurrentWindow()[action]();
  }

  const button =
    "flex h-9 w-11 items-center justify-center text-[var(--color-ink-muted)] transition-colors duration-[var(--duration-fast)] hover:bg-[var(--color-surface-overlay)] hover:text-[var(--color-ink)]";

  return (
    <div
      data-tauri-drag-region
      className="pinlo-titlebar flex h-9 shrink-0 items-center justify-between border-b border-[var(--color-line)] bg-[var(--color-surface)]"
    >
      <span
        data-tauri-drag-region
        className="pinlo-display px-4 text-sm text-[var(--color-ink-muted)]"
        style={{ fontWeight: 500 }}
      >
        Pinlo
      </span>
      <div className="flex">
        <button type="button" aria-label="Minimise" onClick={() => void act("minimize")} className={button}>
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
            <path d="M0 5.5h10" stroke="currentColor" strokeWidth="1" />
          </svg>
        </button>
        <button
          type="button"
          aria-label={maximized ? "Restore" : "Maximise"}
          onClick={() => void act("toggleMaximize")}
          className={button}
        >
          {maximized ? (
            <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
              <path d="M2.5 2.5V0.5h7v7h-2" fill="none" stroke="currentColor" strokeWidth="1" />
              <rect x="0.5" y="2.5" width="7" height="7" fill="none" stroke="currentColor" strokeWidth="1" />
            </svg>
          ) : (
            <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
              <rect x="0.5" y="0.5" width="9" height="9" fill="none" stroke="currentColor" strokeWidth="1" />
            </svg>
          )}
        </button>
        <button
          type="button"
          aria-label="Close"
          onClick={() => void act("close")}
          className={`${button} hover:bg-[var(--color-danger)] hover:text-[var(--color-danger-ink)]`}
        >
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
            <path d="M0.5 0.5l9 9M9.5 0.5l-9 9" stroke="currentColor" strokeWidth="1.1" />
          </svg>
        </button>
      </div>
    </div>
  );
}
