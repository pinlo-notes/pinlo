import { create } from "zustand";

import { appLabel } from "../lib/notesView";
import { platform } from "../platform";
import type { ForegroundStatus } from "../types";

/** An app Pinlo has seen in front this session (F1.5's "Attach to…"). */
export interface SeenApp {
  target: string;
  label: string;
}

interface ForegroundState {
  /** `false` on the web build, which cannot see other apps. */
  available: boolean;
  status: ForegroundStatus;
  /** Every app seen in front since launch, most recent first. */
  seen: SeenApp[];
  /** Subscribes once; later calls are no-ops. */
  start: () => Promise<void>;
}

const UNKNOWN: ForegroundStatus = { supported: false, identifier: "", window_title: "" };

/**
 * What app is in front, read live from the desktop shell, and the apps seen
 * there this session — the list "Attach to…" offers. Started from
 * App at launch, so by the time a note's menu is opened (with Pinlo itself
 * in front) the apps the user was just in are already listed.
 */
export const useForeground = create<ForegroundState>((set, get) => {
  let started = false;

  function record(status: ForegroundStatus) {
    const target = status.identifier;
    if (!status.supported || !target) {
      set({ status });
      return;
    }
    const others = get().seen.filter((app) => app.target.toLowerCase() !== target.toLowerCase());
    set({ status, seen: [{ target, label: appLabel(target) }, ...others] });
  }

  return {
    available: false,
    status: UNKNOWN,
    seen: [],
    start: async () => {
      if (started) return;
      started = true;
      try {
        const host = await platform();
        set({ available: host.hasDesktopSurfaces });
        if (!host.hasDesktopSurfaces) return;
        record(await host.foregroundStatus());
        await host.onForegroundChanged(record);
      } catch {
        set({ available: false });
      }
    },
  };
});
