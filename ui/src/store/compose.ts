import { create } from "zustand";

import { DEFAULT_NOTE_COLOR, NOTE_COLORS } from "../lib/colors";
import { platform } from "../platform";

/**
 * What Home's composer is set to.
 *
 * Two values, and the difference between them matters:
 *
 *   `pinned` is the **preference** the gear writes — one paper colour, or
 *   `"random"`. It survives a restart, in the host's settings table on the
 *   desktop and `localStorage` on the web (`platform.getSetting`).
 *   `color` is the **colour this launch is using**. With a pinned paper the
 *   two agree; on `"random"` this is drawn once when the app opens and then
 *   held, so the composer does not change colour under the user's hands
 *   mid-sentence. It is deliberately not redrawn after a note is created
 *   either — "a random colour each time the app opens" is what the maintainer asked
 *   for, and a colour that changes on every Enter would read as a bug.
 *
 * The typeface half of the gear is not here: it is the app-wide pair in
 * `store/theme.ts`, because a note carries no font of its own in the data
 * model.
 */
export const COMPOSE_COLOR_KEY = "compose.color";
export const RANDOM = "random";

export type ComposeColorPreference = typeof RANDOM | string;

interface ComposeState {
  /** The paper the composer is wearing right now. */
  color: string;
  /** What the gear pinned: a paper hex, or `"random"`. */
  pinned: ComposeColorPreference;
  loaded: boolean;
  load: () => Promise<void>;
  setPinned: (preference: ComposeColorPreference) => Promise<void>;
}

/** A paper from the ramp, uniformly. Exported so a test can stub the draw. */
export function randomPaper(): string {
  const index = Math.floor(Math.random() * NOTE_COLORS.length);
  return NOTE_COLORS[index]?.value ?? DEFAULT_NOTE_COLOR;
}

function resolve(preference: ComposeColorPreference): string {
  if (preference === RANDOM) return randomPaper();
  return NOTE_COLORS.some((paper) => paper.value.toLowerCase() === preference.toLowerCase())
    ? preference
    : DEFAULT_NOTE_COLOR;
}

export const useCompose = create<ComposeState>((set, get) => ({
  color: DEFAULT_NOTE_COLOR,
  pinned: RANDOM,
  loaded: false,

  /**
   * Called once from `App`. A host that cannot answer (a bare test runner,
   * or an older build with no `compose.color` written yet) leaves the
   * default: random, drawn now.
   */
  load: async () => {
    if (get().loaded) return;
    let pinned: ComposeColorPreference = RANDOM;
    try {
      const host = await platform();
      pinned = (await host.getSetting(COMPOSE_COLOR_KEY)) ?? RANDOM;
    } catch {
      /* No host to ask; the default preference still applies. */
    }
    set({ pinned, color: resolve(pinned), loaded: true });
  },

  setPinned: async (preference) => {
    set({ pinned: preference, color: resolve(preference) });
    try {
      const host = await platform();
      await host.setSetting(COMPOSE_COLOR_KEY, preference);
    } catch {
      /* Nothing to persist into; the choice still applies to this session. */
    }
  },
}));
