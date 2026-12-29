import { useEffect, useState } from "react";

import { appLabel } from "../lib/notesView";
import { platform } from "../platform";
import type { ForegroundStatus as ForegroundStatusValue } from "../types";

const UNKNOWN: ForegroundStatusValue = { supported: false, identifier: "", window_title: "" };

/**
 * "Which app is Pinlo filtering for", read live — Settings → Floating
 * notes' detection row: a dot that pulses while an app is detected
 * (still under reduced motion), the app's name, and its .exe.
 *
 * Decision 5: an unsupported platform and "nothing focused right now"
 * must never look the same. `supported: false` says plainly that detection
 * is unavailable here rather than quietly showing an empty line that looks
 * identical to it.
 */
export default function ForegroundStatus() {
  const [available, setAvailable] = useState(false);
  const [status, setStatus] = useState<ForegroundStatusValue>(UNKNOWN);

  useEffect(() => {
    let stop: (() => void) | undefined;
    let cancelled = false;

    void (async () => {
      const host = await platform();
      if (cancelled) return;

      setAvailable(host.hasDesktopSurfaces);
      if (!host.hasDesktopSurfaces) return;

      setStatus(await host.foregroundStatus());
      stop = await host.onForegroundChanged(setStatus);
    })().catch(() => setAvailable(false));

    return () => {
      cancelled = true;
      stop?.();
    };
  }, []);

  if (!available) return null;

  const app = status.supported ? status.identifier : "";
  return (
    <div
      role="status"
      aria-live="polite"
      data-rule
      data-settings-row
      className="flex items-center"
      style={{ padding: "16px 20px", gap: 14 }}
    >
      <span
        aria-hidden="true"
        data-settings-live-dot={app ? "" : undefined}
        className={`shrink-0 rounded-full ${app ? "pinlo-live bg-[var(--color-settings-live)]" : "bg-[var(--color-ink-faint)]"}`}
        style={{ width: 10, height: 10, margin: "0 15px" }}
      />
      <div className="flex min-w-0 flex-col" style={{ gap: 2 }}>
        <span className="text-[var(--color-settings-label)]" style={{ fontSize: 15, fontWeight: 600 }}>
          {status.supported ? (app ? `Detecting ${appLabel(app)}` : "No app detected") : "Detection unavailable"}
        </span>
        <span className="text-[var(--color-ink-muted)]" style={{ fontSize: 13 }}>
          {status.supported ? (
            app ? (
              <>
                <span>{appLabel(app)}</span> is in front, so notes attached to it can float on top.
              </>
            ) : (
              "Notes attached to an app float on top while it is in front."
            )
          ) : (
            "App detection is unavailable on this platform."
          )}
        </span>
      </div>
    </div>
  );
}
