/**
 * Every string in an IPC call's arguments made well-formed UTF-16.
 *
 * A lone surrogate (half an emoji, which some apps put on the clipboard) can't
 * be encoded as UTF-8. Over Tauri's postMessage path the host refused the
 * message and never answered, so the save hung for ever and the edit was lost.
 * It becomes U+FFFD here, as `TextEncoder` would make it, before any transport
 * sees it. Unchanged values come back as the very same objects, so a call with
 * nothing to fix costs a walk and no copies.
 */
export function wellFormed<T>(value: T): T {
  return fix(value) as T;
}

/** A high surrogate with no low one after it, or a low one with no high one before. */
const LONE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

function fix(value: unknown): unknown {
  if (typeof value === "string") {
    LONE.lastIndex = 0;
    return LONE.test(value) ? value.replace(LONE, "\uFFFD") : value;
  }
  if (Array.isArray(value)) {
    let out: unknown[] | null = null;
    value.forEach((item, i) => {
      const fixed = fix(item);
      if (fixed !== item) (out ??= value.slice())[i] = fixed;
    });
    return out ?? value;
  }
  if (value !== null && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    let out: Record<string, unknown> | null = null;
    for (const [key, item] of Object.entries(value)) {
      const fixed = fix(item);
      if (fixed !== item) (out ??= { ...(value as Record<string, unknown>) })[key] = fixed;
    }
    return out ?? value;
  }
  return value;
}
