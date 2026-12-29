import { useState, type CSSProperties, type FocusEvent as ReactFocusEvent } from "react";

import { useTheme } from "../store/theme";

/**
 * The shortcut hint: one small line in a corner of
 * whatever has keyboard shortcuts, saying what they do — "Ctrl+Enter to save ·
 * Shift+Enter for more". It shows while its element has focus, stays while
 * typing, and fades when focus leaves (no fade under reduced motion).
 *
 * The look is the checklist's first hint ("Enter to add · Tab to nest"): the
 * body face at max(12px, 15 artboard px) in ink at the label step (58%), not
 * the placeholder step — the maintainer's rule: 45% is only for text that vanishes as
 * you type. On paper the caller passes `paperInkAt(paper, "label")`; on the
 * shell it is the shell's muted ink, the default here.
 *
 * It never moves anything: hidden, it is still there at opacity 0 (the caller
 * places it in reserved room or out of flow). It is `aria-hidden`: the line
 * is for sighted keyboard users, and the elements it sits on keep their own
 * sr-only hints and `aria-keyshortcuts`, so a screen reader never hears it
 * twice.
 *
 * Settings > Appearance > Shortcut hints turns every one off at once: this is
 * the one place that reads it. Menus' own key hints and tooltips stay.
 */
export default function ShortcutHint({
  keys,
  show,
  ink = "var(--color-ink-muted)",
  size = "max(12px, calc(15px * var(--k, 1)))",
  className = "",
  style,
}: {
  /** What the keys do, each written as the menus write keys ("Ctrl+Enter", "Del", "Esc"); at most three. */
  keys: readonly string[];
  /** Whether its element has focus (`useFocusWithin`). */
  show: boolean;
  ink?: string;
  size?: string;
  className?: string;
  style?: CSSProperties;
}) {
  const on = useTheme((state) => state.shortcutHints);
  if (!on || keys.length === 0) return null;
  return (
    <span
      aria-hidden="true"
      data-shortcut-hint
      data-shown={show || undefined}
      data-contrast-accepted="label step 58% by design"
      className={`pointer-events-none whitespace-nowrap motion-safe:transition-opacity motion-safe:duration-[var(--duration-base)] ${className}`}
      style={{
        color: ink,
        fontFamily: "var(--font-body)",
        fontSize: size,
        opacity: show ? 1 : 0,
        ...style,
      }}
    >
      {keys.slice(0, 3).join(" · ")}
    </span>
  );
}

/** Whether the corner hints are on (Settings > Appearance), for a caller that reserves room for one. */
export function useShortcutHints(): boolean {
  return useTheme((state) => state.shortcutHints);
}

/**
 * Whether focus is inside an element: spread `props` on it. True from the
 * first focus in it, still true while focus moves between fields inside it,
 * false once focus leaves. `accept` narrows it to some of what is inside (a
 * nested element with its own hint is not this one's).
 */
export function useFocusWithin(accept?: (target: Element) => boolean) {
  const [focused, setFocused] = useState(false);
  const props = {
    onFocus: (event: ReactFocusEvent<HTMLElement>) => setFocused(accept ? accept(event.target) : true),
    onBlur: (event: ReactFocusEvent<HTMLElement>) => {
      const next = event.relatedTarget;
      setFocused(next instanceof Element && event.currentTarget.contains(next) && (accept ? accept(next) : true));
    },
  };
  return [focused, props] as const;
}
