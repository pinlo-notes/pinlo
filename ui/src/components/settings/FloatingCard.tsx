import { useEffect, useState } from "react";

import { platform } from "../../platform";
import ForegroundStatus from "../ForegroundStatus";
import OverlayToggle from "../OverlayToggle";
import FocusScreensToggle from "./FocusScreensToggle";
import StartupToggle from "./StartupToggle";
import { Card, Keycap, Section, SmallCaps, Unavailable } from "./parts";
import { useHasDesktopSurfaces } from "./useHost";

const SHORTCUTS: { label: string; keys: string[]; accelerator: string }[] = [
  { label: "Enter or leave focus mode", keys: ["Ctrl", "Shift", "Alt", "G"], accelerator: "CmdOrControl+Shift+Alt+G" },
  { label: "Show or hide desktop notes", keys: ["Ctrl", "Shift", "Alt", "H"], accelerator: "CmdOrControl+Shift+Alt+H" },
  { label: "New note from anywhere", keys: ["Ctrl", "Shift", "Alt", "N"], accelerator: "CmdOrControl+Shift+Alt+N" },
  { label: "Find the Drawer on this screen", keys: ["Ctrl", "Shift", "Alt", "D"], accelerator: "CmdOrControl+Shift+Alt+D" },
];

/**
 * Floating notes: what Pinlo detects in front, Show desktop notes
 * (the overlay's own visibility, in step with the tray and Ctrl+Shift+Alt+H), focus
 * mode on every screen or only the pointer's, and the four global
 * shortcuts as keycaps. Desktop only.
 */
export default function FloatingCard({ id }: { id: string }) {
  const desktop = useHasDesktopSurfaces();
  // A shortcut another app holds is said, not listed as working.
  const [taken, setTaken] = useState<string[]>([]);
  useEffect(() => {
    if (!desktop) return;
    let cancelled = false;
    void platform()
      .then((host) => host.takenShortcuts())
      .then((list) => {
        if (!cancelled) setTaken(list);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [desktop]);
  return (
    <Section id={id} title="Floating notes">
      {desktop === false ? (
        <Unavailable />
      ) : (
        <Card>
          <ForegroundStatus />
          <StartupToggle />
          <OverlayToggle />
          <FocusScreensToggle />
          <div data-rule className="flex flex-col" style={{ padding: "14px 20px 16px", gap: 4 }}>
            <SmallCaps style={{ paddingBottom: 4 }}>Keyboard shortcuts</SmallCaps>
            {SHORTCUTS.map((shortcut) => (
              <div key={shortcut.label} data-settings-shortcut className="flex items-center justify-between" style={{ minHeight: 38, gap: 12 }}>
                <span className="flex flex-col text-[var(--color-settings-control-ink)]" style={{ fontSize: 14 }}>
                  {shortcut.label}
                  {taken.includes(shortcut.accelerator) && (
                    <span className="text-[var(--color-danger)]" style={{ fontSize: 12.5 }}>
                      Taken by another app, so it does nothing in Pinlo.
                    </span>
                  )}
                </span>
                <span className="flex" style={{ gap: 4 }} aria-label={shortcut.keys.join("+")}>
                  {shortcut.keys.map((key) => (
                    <Keycap key={key}>{key}</Keycap>
                  ))}
                </span>
              </div>
            ))}
          </div>
        </Card>
      )}
    </Section>
  );
}
