import { create } from "zustand";

/**
 * The Settings page's status box: "All changes saved" when nothing is
 * being written, "Saving…" while a write is in flight, and the last failure
 * until the next write succeeds. Settings apply as they change, so every
 * card routes its writes through `track` rather than keeping its own flag.
 */
interface SettingsSaveState {
  /** Writes in flight. */
  pending: number;
  /** The last write's failure; cleared by the next success. */
  error: string | null;
  /** Runs `write`, counted while it is in flight; resolves to its value, or `null` if it threw. */
  track: <T>(write: () => Promise<T>) => Promise<T | null>;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export const useSettingsSave = create<SettingsSaveState>((set) => ({
  pending: 0,
  error: null,
  track: async (write) => {
    set((state) => ({ pending: state.pending + 1 }));
    try {
      const value = await write();
      set((state) => ({ pending: state.pending - 1, error: null }));
      return value;
    } catch (error) {
      set((state) => ({ pending: state.pending - 1, error: describe(error) }));
      return null;
    }
  },
}));
