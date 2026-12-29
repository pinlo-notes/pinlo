/**
 * Mirrors `pinlo_platform::CURRENT_PLATFORM`.
 *
 * A single value rather than one typed into every attachment: a note's or
 * a tag's `attached_platform` is written in the vocabulary `ForegroundStatus`
 * reports, so the UI writing an attachment and the Rust host reading one back
 * must agree on the same string without either side inventing its own
 * spelling.
 *
 * The shell hands it to every window it builds before the page runs
 * (`platform_script` in `surfaces.rs`), so it is known synchronously at the
 * first render. Outside the shell (the browser
 * build, the tests) it is Windows', the platform the UI was written on.
 */
export type Platform = "windows" | "linux" | "macos" | "unsupported";

declare global {
  interface Window {
    __PINLO_PLATFORM__?: string;
  }
}

function fromShell(value: string | undefined): Platform {
  return value === "linux" || value === "macos" || value === "unsupported" ? value : "windows";
}

export const CURRENT_PLATFORM: Platform = fromShell(globalThis.window?.__PINLO_PLATFORM__);

/** Whether the shell said this is Windows, where an app is named by its .exe. */
export const NAMES_APPS_BY_EXE = CURRENT_PLATFORM === "windows";

/** Whether a system emoji panel opens from the emoji field (Win + .). Linux has no common one. */
export const HAS_EMOJI_PANEL = CURRENT_PLATFORM === "windows" || CURRENT_PLATFORM === "macos";

/**
 * Pinlo's own app, however the platform names it: `pinlo-desktop.exe` on
 * Windows, the window class `Pinlo-desktop` on Linux (GTK names it after the
 * executable). Never a place to attach to.
 */
const OWN_APPS = new Set(["pinlo-desktop", "pinlo-desktop.exe"]);

export function isOwnApp(target: string): boolean {
  return OWN_APPS.has(target.trim().toLowerCase());
}

export { fromShell as platformFromShell };
