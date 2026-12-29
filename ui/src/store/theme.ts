import { create } from "zustand";

import { platform } from "../platform";

/**
 * Theme preference.
 *
 * Three preferences, two resolved themes. "system" follows the OS and is the
 * default; the resolved value is written to `<html data-theme="…">` so the
 * stylesheet has exactly one light block and no media-query twin of it. Dark
 * is what the stylesheet paints when nothing has run yet.
 *
 * Stored in `localStorage`, not in the note store: it is a per-device UI
 * preference, not data, and U0 makes no schema change. Every storage access
 * is guarded — a private window or a bare test runner may throw or return
 * nothing, and the app must still render.
 */
export type ThemePreference = "system" | "light" | "dark";
export type ResolvedTheme = "light" | "dark";

/**
 * The typeface pair. Two pairs, one attribute: `comfortaa` is
 * Comfortaa + Karla (the default), `outfit` is Outfit + IBM Plex Sans — the
 * faces U0 and U2 were designed in, kept so both can be judged on real
 * screens. Both are self-hosted; `index.css` owns which faces each pair
 * names, and nothing else in the app names a font, so switching here reaches
 * every surface at once.
 *
 * Device-local like the theme, and stored the same way: a preference about
 * this machine's screen, not data that should travel to another device.
 */
export type TypefacePreference = "comfortaa" | "outfit";

const STORAGE_KEY = "pinlo.theme";
const TYPEFACE_KEY = "pinlo.typeface";
/**
 * The corner shortcut hints: on unless turned off, so
 * only "off" is stored. Device-local like the theme; only the main window's
 * pages draw hints, so the native surfaces need no copy of it.
 */
const HINTS_KEY = "pinlo.shortcutHints";

declare global {
  interface Window {
    /**
     * The look this profile's settings hold, handed over by the shell before
     * the page runs (`window_script` in `surfaces.rs`). Read only when this
     * webview's own storage has no choice: after a restore into a
     * new data folder the storage starts empty while the settings came across.
     */
    __PINLO_APPEARANCE__?: { theme?: string; typeface?: string };
  }
}

function fromShell(): { theme?: string; typeface?: string } {
  return globalThis.window?.__PINLO_APPEARANCE__ ?? {};
}

/** Only words this file knows; anything else (or nothing) is the default. */
function asTheme(raw: string | null | undefined): ThemePreference {
  return raw === "light" || raw === "dark" ? raw : "system";
}

function asTypeface(raw: string | null | undefined): TypefacePreference {
  return raw === "outfit" ? "outfit" : "comfortaa";
}

function readStored(): ThemePreference {
  try {
    return asTheme(globalThis.localStorage?.getItem(STORAGE_KEY) ?? fromShell().theme);
  } catch {
    return "system";
  }
}

function writeStored(preference: ThemePreference): void {
  try {
    if (preference === "system") globalThis.localStorage?.removeItem(STORAGE_KEY);
    else globalThis.localStorage?.setItem(STORAGE_KEY, preference);
  } catch {
    /* Nothing to persist into; the in-memory preference still applies. */
  }
}

function readStoredTypeface(): TypefacePreference {
  try {
    return asTypeface(globalThis.localStorage?.getItem(TYPEFACE_KEY) ?? fromShell().typeface);
  } catch {
    return "comfortaa";
  }
}

function writeStoredTypeface(typeface: TypefacePreference): void {
  try {
    if (typeface === "comfortaa") globalThis.localStorage?.removeItem(TYPEFACE_KEY);
    else globalThis.localStorage?.setItem(TYPEFACE_KEY, typeface);
  } catch {
    /* Nothing to persist into; the in-memory preference still applies. */
  }
}

function readStoredHints(): boolean {
  try {
    return globalThis.localStorage?.getItem(HINTS_KEY) !== "off";
  } catch {
    return true;
  }
}

function writeStoredHints(on: boolean): void {
  try {
    if (on) globalThis.localStorage?.removeItem(HINTS_KEY);
    else globalThis.localStorage?.setItem(HINTS_KEY, "off");
  } catch {
    /* Nothing to persist into; the in-memory choice still applies. */
  }
}

function applyTypeface(typeface: TypefacePreference): void {
  globalThis.document?.documentElement.setAttribute("data-typeface", typeface);
}

/**
 * Mirrors the choice into the settings table so the native overlay and
 * drawer, which have no stylesheet and no `localStorage`, draw in the same
 * theme and faces. `localStorage` stays the main window's own
 * source; this copy is what the desktop shell reads. "system" is written as
 * is: the shell resolves it against Windows' app mode itself. Best-effort —
 * a host that cannot store it still has a correct main window.
 */
function mirror(key: "appearance.theme" | "appearance.typeface", value: string): void {
  void platform()
    .then((host) => host.setSetting(key, value))
    .catch(() => {
      /* No host to tell; the native surfaces keep their last look. */
    });
}

function osPrefersLight(): boolean {
  return globalThis.matchMedia?.("(prefers-color-scheme: light)").matches ?? false;
}

export function resolveTheme(preference: ThemePreference, osLight = osPrefersLight()): ResolvedTheme {
  if (preference === "system") return osLight ? "light" : "dark";
  return preference;
}

function apply(theme: ResolvedTheme): void {
  globalThis.document?.documentElement.setAttribute("data-theme", theme);
}

interface ThemeState {
  preference: ThemePreference;
  resolved: ResolvedTheme;
  typeface: TypefacePreference;
  /** Settings > Appearance > Shortcut hints (components/ShortcutHint). */
  shortcutHints: boolean;
  setPreference: (preference: ThemePreference) => void;
  setTypeface: (typeface: TypefacePreference) => void;
  setShortcutHints: (on: boolean) => void;
}

export const useTheme = create<ThemeState>((set) => {
  const preference = readStored();
  return {
    preference,
    resolved: resolveTheme(preference),
    typeface: readStoredTypeface(),
    shortcutHints: readStoredHints(),
    setPreference: (next) => {
      writeStored(next);
      mirror("appearance.theme", next);
      const resolved = resolveTheme(next);
      apply(resolved);
      set({ preference: next, resolved });
    },
    setTypeface: (next) => {
      writeStoredTypeface(next);
      mirror("appearance.typeface", next);
      applyTypeface(next);
      set({ typeface: next });
    },
    setShortcutHints: (on) => {
      writeStoredHints(on);
      set({ shortcutHints: on });
    },
  };
});

/** The typeface pair a Word export is set in: the one picked in Appearance. */
export function exportTypeface(): TypefacePreference {
  return useTheme.getState().typeface;
}

/**
 * Writes the current theme to the document and keeps it in step with the OS
 * while the preference is "system", and with the other windows of the app.
 * Called once from `main.tsx` in every window; returns the unsubscribe so a
 * test can tear it down.
 */
export function installTheme(): () => void {
  const { preference, resolved, typeface } = useTheme.getState();
  apply(resolved);
  applyTypeface(typeface);
  // A look that came from the settings (this storage was empty)
  // is kept here as well, so the next change is a write the other windows
  // hear. Writing the value already stored tells nobody anything.
  writeStored(preference);
  writeStoredTypeface(typeface);
  // Once per launch, so a profile whose choice predates F1.4 (only in
  // `localStorage`) reaches the native surfaces without a visit to Settings.
  mirror("appearance.theme", preference);
  mirror("appearance.typeface", typeface);

  // Every window (main, New note, focus) shares this storage, and the browser
  // tells the others when one writes it: they take the new look at once
  // instead of on their next open. The writer has already
  // mirrored it for the native surfaces, so this side only applies it.
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY) {
      const next = asTheme(event.newValue);
      const nextResolved = resolveTheme(next);
      apply(nextResolved);
      useTheme.setState({ preference: next, resolved: nextResolved });
    } else if (event.key === TYPEFACE_KEY) {
      const next = asTypeface(event.newValue);
      applyTypeface(next);
      useTheme.setState({ typeface: next });
    } else if (event.key === HINTS_KEY) {
      useTheme.setState({ shortcutHints: event.newValue !== "off" });
    }
  };
  globalThis.addEventListener?.("storage", onStorage);
  const stopListening = () => globalThis.removeEventListener?.("storage", onStorage);

  const media = globalThis.matchMedia?.("(prefers-color-scheme: light)");
  if (!media) return stopListening;

  const onChange = (event: MediaQueryListEvent) => {
    if (useTheme.getState().preference !== "system") return;
    const nextResolved = resolveTheme("system", event.matches);
    apply(nextResolved);
    useTheme.setState({ resolved: nextResolved });
  };
  media.addEventListener("change", onChange);
  return () => {
    stopListening();
    media.removeEventListener("change", onChange);
  };
}
