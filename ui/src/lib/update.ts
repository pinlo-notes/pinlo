/**
 * "A new version is out". Once a day Pinlo reads one small file
 * from the website, `{"version":"0.2.0"}`, and says so if it is newer than
 * itself. Nothing is downloaded or installed, and the page it opens is
 * Pinlo's own (`SITE.download`), never an address from the file. Desktop only;
 * Settings → About turns it off.
 */
import { SITE } from "./site";

/** localStorage, like the theme: `{ off?, checkedAt?, latest?, dismissed? }`. */
const KEY = "pinlo.update";
export const DAY = 24 * 60 * 60 * 1000;
const VERSION = /^\d{1,6}\.\d{1,6}\.\d{1,6}$/;

interface Saved {
  off?: boolean;
  checkedAt?: number;
  latest?: string;
  dismissed?: string;
}

function read(): Saved {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return value && typeof value === "object" ? (value as Saved) : {};
  } catch {
    return {};
  }
}

function write(change: Saved): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...read(), ...change }));
  } catch {
    /* Without storage it asks again next time; nothing else is lost. */
  }
}

export const updateCheckOn = (): boolean => !read().off;
export const setUpdateCheck = (on: boolean): void => write({ off: !on });
/** This version's notice was closed; only a newer one shows again. */
export const dismissUpdate = (version: string): void => write({ dismissed: version });

/** `0.10.0` is newer than `0.9.1`. Anything that isn't three numbers is not newer. */
export function isNewer(candidate: string, current: string): boolean {
  if (!VERSION.test(candidate) || !VERSION.test(current)) return false;
  const a = candidate.split(".").map(Number);
  const b = current.split(".").map(Number);
  const at = a.findIndex((part, index) => part !== b[index]);
  return at >= 0 && a[at]! > b[at]!;
}

/**
 * The newer version to tell the user about, or null. Asks the website at most
 * once a day; in between, answers from what it last heard.
 */
export async function newerVersion(current: string, now = Date.now(), get: typeof fetch = fetch): Promise<string | null> {
  let saved = read();
  if (saved.off) return null;
  // A clock set back must not stop the checks until it catches up.
  if (saved.checkedAt === undefined || now - saved.checkedAt >= DAY || saved.checkedAt > now) {
    try {
      const response = await get(SITE.versionFile, { cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer" });
      if (response.ok) {
        const body = (await response.json()) as { version?: unknown };
        if (typeof body.version === "string" && VERSION.test(body.version)) {
          write({ checkedAt: now, latest: body.version });
          saved = read();
        }
      }
    } catch {
      /* Offline, or the site is down: ask again next time. */
    }
  }
  const latest = saved.latest;
  return latest && latest !== saved.dismissed && isNewer(latest, current) ? latest : null;
}
