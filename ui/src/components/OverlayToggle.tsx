import { useEffect, useState } from "react";

import { platform } from "../platform";
import { useNotes } from "../store/notes";
import { useSettingsSave } from "../store/settingsSave";
import { Switch } from "./settings/parts";

/**
 * Show desktop notes, from inside the app — Settings → Floating notes' switch
 * (it was "Hide all notes" / "Reveal all notes").
 *
 * The overlay itself is a native Win32 window drawn by Rust, so
 * there is nothing to render here — only a control that asks. The state is read
 * back from the shell and *subscribed to*, because the same thing can be
 * toggled from the tray or from a global hotkey while this window is open, and
 * a switch that lies about what the overlay is doing is worse than no switch.
 */
export default function OverlayToggle() {
  const [available, setAvailable] = useState(false);
  const [visible, setVisible] = useState(true);
  const [busy, setBusy] = useState(false);
  const track = useSettingsSave((state) => state.track);
  const kept = useNotes((state) => state.notes.filter((note) => note.on_desktop && note.trashed_at === null && note.archived_at === null).length);

  useEffect(() => {
    let stop: (() => void) | undefined;
    let cancelled = false;

    void (async () => {
      const host = await platform();
      if (cancelled) return;

      setAvailable(host.hasDesktopSurfaces);
      if (!host.hasDesktopSurfaces) return;

      setVisible(await host.overlayVisible());
      stop = await host.onOverlayVisibility(setVisible);
    })().catch(() => setAvailable(false));

    return () => {
      cancelled = true;
      stop?.();
    };
  }, []);

  if (!available) return null;

  async function toggle() {
    setBusy(true);
    const next = await track(async () => (await platform()).toggleOverlay());
    if (next !== null) setVisible(next);
    setBusy(false);
  }

  const showing =
    kept === 0
      ? "No notes are kept on the desktop yet."
      : kept === 1
        ? "1 note is kept on the desktop and showing."
        : `${kept} notes are kept on the desktop and showing.`;

  return (
    <div data-rule data-settings-row className="flex items-center" style={{ padding: "16px 20px", gap: 16 }}>
      <div className="flex min-w-0 flex-grow flex-col" style={{ gap: 2 }}>
        <span id="settings-show-desktop" className="text-[var(--color-settings-label)]" style={{ fontSize: 15, fontWeight: 600 }}>
          Show desktop notes
        </span>
        <span className="text-[var(--color-ink-muted)]" style={{ fontSize: 13 }}>
          {visible ? showing : "Hidden. Notes kept on the desktop stay hidden until you turn this back on."}
        </span>
      </div>
      <Switch on={visible} onToggle={() => void toggle()} disabled={busy} labelledBy="settings-show-desktop" />
    </div>
  );
}
