import { useEffect, useState } from "react";

import { platform } from "../../platform";
import { useSettingsSave } from "../../store/settingsSave";
import { Switch } from "./parts";

/** The setting the shell reads when focus mode opens (`surfaces.rs`). */
export const FOCUS_ALL_SCREENS_KEY = "focus.all_screens";

/**
 * Focus mode on every screen (Settings → Floating notes).
 *
 * Off, the default: focus mode covers only the screen the pointer is on and
 * leaves the others as they are (F1.4's lock). On: one board per screen, as
 * focus mode used to. Read when focus mode opens, so a change applies the next
 * time it does.
 */
export default function FocusScreensToggle() {
  const [allScreens, setAllScreens] = useState(false);
  const [busy, setBusy] = useState(false);
  const track = useSettingsSave((state) => state.track);

  useEffect(() => {
    let cancelled = false;
    void platform()
      .then((host) => host.getSetting(FOCUS_ALL_SCREENS_KEY))
      .then((value) => {
        if (!cancelled) setAllScreens(value === "true");
      })
      .catch(() => {
        /* No host to ask: the default, one screen. */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function toggle() {
    const next = !allScreens;
    setBusy(true);
    setAllScreens(next);
    const saved = await track(async () => (await platform()).setSetting(FOCUS_ALL_SCREENS_KEY, next ? "true" : "false"));
    if (saved === null) setAllScreens(!next);
    setBusy(false);
  }

  return (
    <div data-rule data-settings-row className="flex items-center" style={{ padding: "16px 20px", gap: 16 }}>
      <div className="flex min-w-0 flex-grow flex-col" style={{ gap: 2 }}>
        <span id="settings-focus-all-screens" className="text-[var(--color-settings-label)]" style={{ fontSize: 15, fontWeight: 600 }}>
          Focus mode on every screen
        </span>
        <span className="text-[var(--color-ink-muted)]" style={{ fontSize: 13 }}>
          {allScreens
            ? "Focus mode covers all your screens."
            : "Focus mode covers the screen your pointer is on; the others stay as they are."}
        </span>
      </div>
      <Switch on={allScreens} onToggle={() => void toggle()} disabled={busy} labelledBy="settings-focus-all-screens" />
    </div>
  );
}
