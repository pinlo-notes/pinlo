import { create } from "zustand";

import { platform } from "../platform";
import type { NoteId } from "../types";

/**
 * Which locked note is open, in memory only.
 *
 * One PIN gates every note carrying `locked: true`, but entering it opens
 * just the note it was entered on, and only while that note stays open:
 *  the overlay store locks it again when the
 * note closes or another takes its place. Cards, peeks, the details pane and
 * Home never show a locked note's contents. `unlockedNote` is deliberately
 * never persisted (not to `localStorage`, not to the store).
 */
interface PinSessionState {
  /** Whether a PIN has been configured at all. `false` until the first check resolves. */
  hasPin: boolean;
  /** The locked note open with its PIN, if any. */
  unlockedNote: NoteId | null;

  refreshHasPin: () => Promise<void>;
  /** Returns whether the PIN was correct. Unlocks `noteId` on success. */
  unlock: (pin: string, noteId: NoteId) => Promise<boolean>;
  lock: () => void;
  setPin: (pin: string) => Promise<void>;
  /** Returns whether the PIN was correct and the PIN was actually cleared. */
  clearPin: (currentPin: string) => Promise<boolean>;
}

export const usePinSession = create<PinSessionState>((set) => ({
  hasPin: false,
  unlockedNote: null,

  refreshHasPin: async () => {
    try {
      const hasPin = await (await platform()).hasPin();
      set({ hasPin });
    } catch {
      // Platform does not support PIN lock yet (the web preview, pre-M6).
      // Failing closed here means the feature is simply absent, not broken.
      set({ hasPin: false });
    }
  },

  unlock: async (pin, noteId) => {
    try {
      const ok = await (await platform()).checkPin(pin);
      if (ok) set({ unlockedNote: noteId });
      return ok;
    } catch {
      return false;
    }
  },

  lock: () => set({ unlockedNote: null }),

  setPin: async (pin) => {
    await (await platform()).setPin(pin);
    set({ hasPin: true });
  },

  clearPin: async (currentPin) => {
    try {
      await (await platform()).clearPin(currentPin);
      set({ hasPin: false, unlockedNote: null });
      return true;
    } catch (error) {
      // Only a wrong PIN is "wrong"; anything else is thrown, and
      // the card says the PIN was not removed.
      if (String(error).toLowerCase().includes("incorrect pin")) return false;
      throw error;
    }
  },
}));
