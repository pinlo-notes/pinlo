import { create } from "zustand";

import { platform } from "../platform";
import type { InstalledApp } from "../types";

interface InstalledAppsState {
  apps: InstalledApp[];
  /** Read at least once (an empty list then means there are none to show). */
  loaded: boolean;
  /** Reads the list once per window; later calls reuse it. */
  load: () => Promise<void>;
}

/**
 * The apps installed on this machine, for "Attach to…". Read the
 * first time an attach list opens — the shell keeps it for ten minutes, so a
 * second window asking again is cheap — and empty on the web build.
 */
export const useInstalledApps = create<InstalledAppsState>((set, get) => {
  let pending: Promise<void> | null = null;
  return {
    apps: [],
    loaded: false,
    load: () => {
      if (get().loaded) return Promise.resolve();
      pending ??= (async () => {
        try {
          const apps = await (await platform()).listInstalledApps();
          set({ apps: Array.isArray(apps) ? apps : [], loaded: true });
        } catch {
          set({ loaded: true });
        } finally {
          pending = null;
        }
      })();
      return pending;
    },
  };
});
