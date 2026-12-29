import { useEffect, useRef, useState } from "react";

import { cleanEmoji, graphemeCount } from "../../lib/emoji";
import { HAS_EMOJI_PANEL } from "../../lib/platform";
import { platform } from "../../platform";

/**
 * Opens the system's emoji picker (Windows 11's
 * emoji panel) for the field that has just taken the focus. The shell sends
 * it only while Pinlo's own window is in front; a failure is quiet — the
 * field still takes Win + . or typing.
 */
export function openEmojiPicker(): void {
  // Linux has no common emoji panel: the field takes a pasted emoji or a
  // typed kaomoji instead.
  if (!HAS_EMOJI_PANEL) return;
  void platform()
    .then((host) => host.openEmojiPanel())
    .catch(() => undefined);
}

/**
 * A note's emoji: the desktop square shows it in place of
 * the title's two letters, and cards before the title: an emoji, a kaomoji
 * (｀・ω・´) or a classic :-). Windows' emoji panel
 * (emoji and kaomoji tabs) opens by itself when the field is clicked, or
 * opened for the emoji (`openPicker`); the field's text is selected then, so
 * a pick or typing replaces it. A longer face widens the field. Clearing it
 * brings the letters back. Empty, it shows a faint ☺.
 */
export default function EmojiField({
  value,
  onChange,
  size,
  ink,
  placeholderInk,
  autoFocus,
  openPicker,
}: {
  value: string | null;
  onChange: (emoji: string | null) => void;
  /** Its width and height (a CSS length). */
  size: string;
  /** The text and placeholder colour, from the paper it sits on. */
  ink?: string;
  placeholderInk?: string;
  autoFocus?: boolean;
  /** Focus it and open the emoji picker as it appears (the menu's Set emoji…). */
  openPicker?: boolean;
}) {
  const ref = useRef<HTMLInputElement>(null);
  // What is being typed, kept as typed (a kaomoji's inner space survives
  // while it is written); what is saved is the cleaned face.
  const [text, setText] = useState(value ?? "");
  // A value set from elsewhere (Remove, a classic tapped, another note) shows
  // here; the field's own typing, which already matches it, is left as typed.
  const [shown, setShown] = useState(value);
  if (value !== shown) {
    setShown(value);
    if (cleanEmoji(text) !== value) setText(value ?? "");
  }
  useEffect(() => {
    if (!openPicker) return;
    ref.current?.focus();
    ref.current?.select();
    openEmojiPicker();
  }, [openPicker]);

  const count = graphemeCount(text);
  const wide = count > 2;

  return (
    <input
      ref={ref}
      onClick={(event) => {
        event.currentTarget.select();
        openEmojiPicker();
      }}
      value={text}
      onChange={(event) => {
        setText(event.target.value);
        onChange(cleanEmoji(event.target.value));
      }}
      aria-label="Note emoji"
      title={
        HAS_EMOJI_PANEL
          ? "An emoji, kaomoji or :-) for this note's desktop square. Click to pick one; clear it for the two letters."
          : "An emoji, kaomoji or :-) for this note's desktop square. Paste an emoji or type a kaomoji; clear it for the two letters."
      }
      placeholder="☺"
      autoFocus={autoFocus}
      spellCheck={false}
      autoComplete="off"
      data-contrast-accepted="placeholder step 45% by design"
      className="pinlo-composer-field shrink-0 bg-transparent text-center outline-none placeholder:text-[var(--emoji-placeholder)] focus:bg-black/5"
      style={{
        // One emoji fills the square; a kaomoji or :-) gets a smaller face
        // (never under 13 px) and a field as wide as it, up to five squares.
        width: wide ? `calc(${count} * 0.62em + 1em)` : size,
        minWidth: size,
        maxWidth: `calc(${size} * 5)`,
        height: size,
        borderRadius: 8,
        color: ink,
        fontSize: wide ? `max(13px, calc(${size} * 0.36))` : `max(18px, calc(${size} * 0.56))`,
        lineHeight: 1,
        ["--emoji-placeholder" as string]: placeholderInk ?? "var(--color-ink-muted)",
      }}
    />
  );
}
