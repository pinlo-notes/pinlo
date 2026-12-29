import { create } from "zustand";

import type { PinloPlatform } from "../platform";
import type { Note, NoteDraft } from "../types";

/**
 * First-run onboarding (the plan § U3): a sample note on a brand-new
 * profile (`ensureSampleNote`, below), and Home's two-line hint while the
 * sheet is empty, until the user dismisses it or a note exists — whichever
 * comes first. A per-device `localStorage` flag, same
 * shape and same guarded-access reasoning as `store/theme.ts`: this is a UI
 * preference, not data, so it earns no schema change, and every storage
 * access is guarded because a private window or a bare test runner may
 * throw or return nothing.
 */
const STORAGE_KEY = "pinlo.onboarding.dismissed";

function readStored(): boolean {
  try {
    return globalThis.localStorage?.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function writeStored(): void {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, "1");
  } catch {
    /* Nothing to persist into; the in-memory dismissal still applies this session. */
  }
}

interface OnboardingState {
  dismissed: boolean;
  dismiss: () => void;
}

export const useOnboarding = create<OnboardingState>((set) => ({
  dismissed: readStored(),
  dismiss: () => {
    writeStored();
    set({ dismissed: true });
  },
}));

const SAMPLE_KEY = "pinlo.onboarding.sample";

function sampleOffered(): boolean {
  try {
    return globalThis.localStorage?.getItem(SAMPLE_KEY) === "1";
  } catch {
    return false;
  }
}

function markSampleOffered(): void {
  try {
    globalThis.localStorage?.setItem(SAMPLE_KEY, "1");
  } catch {
    /* Nothing to persist into; the in-flight promise still stops a second one this session. */
  }
}

/**
 * The first-run sample note:
 * a checklist whose lines teach the things nobody finds alone. Ticking them
 * is itself the lesson in checklists; it is an ordinary note, archived or
 * deleted like any other.
 */
export function sampleNote(desktop: boolean): NoteDraft {
  // The composer's keys since 2026-12-17 (lib/paperKeys.ts): Ctrl+Enter saves,
  // Shift+Enter opens the full form. Until then these lines taught Enter and
  // Ctrl+Enter (found in use in the website demo).
  const lines = [
    "Write on the note above and press Ctrl+Enter: it’s saved",
    "Shift+Enter opens the full form, for reminders, pictures and Complex notes",
    desktop
      ? "Right-click a card: Remind me, Show on desktop, an emoji and more"
      : "Right-click a card: Remind me, an emoji, its paper and more",
    // The note starts on the desktop, so the
    // first square a new install shows says what it is.
    ...(desktop ? ["This note is on your desktop too: hover its square, or drag it anywhere"] : []),
    "Scroll down on Home for your reminders, checklists and week",
    "Tick these off, then archive this note",
  ];
  return {
    kind: "simple",
    title: "Welcome to Pinlo",
    body_md: "",
    checklist: lines.map((text, index) => ({ id: `welcome-${index + 1}`, text, done: false, depth: 0 })),
    color: "#E8C86A",
    emoji: "👋",
    on_desktop: desktop,
  };
}

let pending: Promise<Note | null> | null = null;

/**
 * Writes the sample note once, ever, on this device: only on a profile with
 * no notes at all (active, archived or trashed) and only for someone who has
 * not already finished onboarding (an upgrade). Resolves to the note, or
 * `null` when there was nothing to do. Concurrent calls share one write.
 */
export function ensureSampleNote(
  host: Pick<PinloPlatform, "countNotes" | "createNote"> & { hasDesktopSurfaces?: boolean },
): Promise<Note | null> {
  if (pending) return pending;
  pending = (async () => {
    if (sampleOffered() || readStored()) return null;
    const existing = await host.countNotes({ state: "all" });
    markSampleOffered();
    if (existing > 0) return null;
    return host.createNote(sampleNote(host.hasDesktopSurfaces ?? true));
  })();
  return pending;
}
