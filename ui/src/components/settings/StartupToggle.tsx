import { useEffect, useState } from "react";

import { platform } from "../../platform";
import { useSettingsSave } from "../../store/settingsSave";
import { Switch } from "./parts";

/**
 * Start with your computer (on by default, a
 * switch here turns it off). Pinlo starts quietly in the tray when the user
 * signs in, so reminders ring and desktop notes show after a restart. Hidden
 * where the host can't say.
 */
export default function StartupToggle() {
  const track = useSettingsSave((state) => state.track);
  const [enabled, setEnabled] = useState<boolean | null>(null);

  useEffect(() => {
    let cancelled = false;
    void platform()
      .then((host) => host.autostartEnabled())
      .then((value) => {
        if (!cancelled) setEnabled(value);
      })
      .catch(() => {
        /* Not available here: the row stays hidden. */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (enabled === null) return null;

  async function toggle() {
    const next = await track(async () => (await platform()).setAutostart(!enabled));
    if (next !== null) setEnabled(next);
  }

  return (
    <div data-rule data-settings-row className="flex items-center" style={{ padding: "16px 20px", gap: 16 }}>
      <div className="flex min-w-0 flex-grow flex-col" style={{ gap: 2 }}>
        <span id="settings-start-with-computer" className="text-[var(--color-settings-label)]" style={{ fontSize: 15, fontWeight: 600 }}>
          Start Pinlo with your computer
        </span>
        <span className="text-[var(--color-ink-muted)]" style={{ fontSize: 13 }}>
          {enabled
            ? "Pinlo opens quietly in the tray when you sign in, so reminders ring and desktop notes show."
            : "Reminders won't ring and desktop notes won't show after a restart until you open Pinlo."}
        </span>
      </div>
      <Switch on={enabled} onToggle={() => void toggle()} labelledBy="settings-start-with-computer" />
    </div>
  );
}
