import { useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { offerChecklistUndo, useUndo } from "../store/undo";
import { typedChecklist } from "../lib/checklist";

import { paperInk, paperInkAt, paperVar } from "../lib/colors";
import { paperKeyAction } from "../lib/paperKeys";
import { useCompose } from "../store/compose";
import { useNotes } from "../store/notes";
import { useOverlay } from "../store/overlay";
import ComposerGear from "./ComposerGear";
import ShortcutHint, { useFocusWithin, useShortcutHints } from "./ShortcutHint";

type Field = "title" | "body";

/**
 * The composer on Home's Minimized state: a real sheet of paper lying on the
 * ground, not a form field pretending to be one.
 *
 * **Geometry** is the V2 mockup's, in artboard pixels times `--k`
 * (lib/stage.ts): an 880x380 sheet with 16px corners, a 55px head carrying
 * "New note" and the gear, a 3px tear rule, the title line starting 24px in,
 * a short decorative underline under its first word, and the body line under
 * that. The paper runs unbroken through the head — the source has no darker
 * strip here, only the rule.
 *
 * **Ink** is the maintainer's step table (lib/colors.ts, INK_STEPS): typed title 100%,
 * typed body 78%, the gear 71%, "New note" 58%, the underline 50%, the
 * placeholders 45%, the rule 20%. The label is below AA by choice and is
 * tagged so the contrast audit reports it as accepted rather than hiding it.
 *
 * **The keys** (after a demo: `lib/paperKeys`):
 *
 *   Enter                    title → body; in the body, a new line
 *   Ctrl+Enter, either field save the note as it is (a Simple note on this
 *                            paper) and clear the sheet
 *   Shift+Enter              open the full editor with what is typed: the
 *                            Add form, prefilled; written when saved there
 *   Tab / Shift+Tab          title → body / body → title
 *   Esc                      clear both fields
 *
 * Until 2026-10-08 Enter opened the Add form and the composer never wrote on
 * its own; from then until 2026-12-17 Enter saved and Ctrl+Enter
 * opened the Add form. A plain Enter that saved read as odd in a demo, so
 * Enter now only writes and moves on, and the chords finish.
 *
 * **The caret.** While a field is focused and still empty it shows an
 * animated caret — it arrives with a short grow and then breathes — and the
 * native caret is hidden. The first typed character brings the native caret
 * back: a drawn caret cannot follow a text cursor through real text the way
 * the platform's does. No focus ring on either field; the caret is the focus
 * indicator.
 */
export default function HomeComposer() {
  const color = useCompose((state) => state.color);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [focused, setFocused] = useState<Field | null>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const hintId = useId();
  // Said once a note is saved from the sheet, for screen readers.
  const [announce, setAnnounce] = useState("");
  const saving = useRef(false);
  // The corner hint: while either field has focus, not the gear.
  const [writing, writingProps] = useFocusWithin();
  const hints = useShortcutHints();

  const paper = paperVar(color);
  const ink = {
    title: paperInk(color),
    body: paperInkAt(color, "body"),
    icon: paperInkAt(color, "preview"),
    label: paperInkAt(color, "label"),
    underline: paperInkAt(color, "underline"),
    placeholder: paperInkAt(color, "placeholder"),
    rule: paperInkAt(color, "rule"),
  };

  /**
   * Hands what was typed to the Add form and clears the sheet. Always
   * a Simple note: this sheet is a plain-text surface with no formatting, so
   * what is written on it is plain; the Add form's switch can still make it
   * Complex. The draft now lives in the Add form — Esc there keeps it.
   */
  function submit() {
    const trimmedTitle = title.trim();
    const trimmedBody = body.trim();
    if (trimmedTitle === "" && trimmedBody === "") return;
    useOverlay.getState().add(color, { kind: "simple", title: trimmedTitle, body_md: trimmedBody, color });
    setTitle("");
    setBody("");
  }

  /** Enter: saves what is typed as it is, then clears the sheet for the next one. */
  async function save() {
    const trimmedTitle = title.trim();
    const trimmedBody = body.trim();
    if ((trimmedTitle === "" && trimmedBody === "") || saving.current) return;
    saving.current = true;
    try {
      // A list typed as a list becomes a checklist, with Undo.
      const listed = typedChecklist(trimmedBody);
      const created = await useNotes.getState().createNote({
        kind: "simple",
        title: trimmedTitle,
        body_md: listed?.body ?? trimmedBody,
        ...(listed ? { checklist: listed.checklist } : {}),
        color,
        on_desktop: false,
      });
      if (created === null) {
        // Said, and what was typed stays on the sheet to try again.
        useUndo.getState().reportError(`Couldn’t save the note: ${useNotes.getState().error ?? "unknown error"}`);
        return;
      }
      if (listed) offerChecklistUndo(created, trimmedBody, listed.checklist.length);
      if (created) {
        setTitle("");
        setBody("");
        titleRef.current?.focus();
        setAnnounce(`Saved “${trimmedTitle || "Untitled"}”`);
      }
    } finally {
      saving.current = false;
    }
  }

  function onKeyDown(event: ReactKeyboardEvent<HTMLElement>, field: Field) {
    if (event.key === "Escape") {
      // Stops `App`'s window-level Escape from also acting on whatever it
      // thinks is open; here Escape means "clear what I was writing".
      event.stopPropagation();
      setTitle("");
      setBody("");
      titleRef.current?.focus();
      return;
    }
    const action = paperKeyAction(event, field);
    if (action === null) return;
    event.preventDefault();
    // Handled here: the Add form Shift+Enter opens must not hear this key too.
    event.stopPropagation();
    if (action === "save") void save();
    else if (action === "expand") submit();
    else if (action === "to-body") bodyRef.current?.focus();
    else if (action === "to-title") titleRef.current?.focus();
  }

  const px = (n: number) => `calc(${n}px * var(--k, 1))`;

  return (
    <section
      aria-label="New note"
      className="relative flex shrink-0 flex-col overflow-hidden"
      style={{
        width: `min(${px(880)}, calc(100vw - 32px))`,
        height: px(380),
        background: paper,
        color: ink.title,
        borderRadius: px(16),
        // Exposed as properties for the pseudo-elements and children that
        // cannot take a prop: ::placeholder does not inherit `color`.
        ["--composer-placeholder" as string]: ink.placeholder,
        ["--composer-icon" as string]: ink.icon,
      }}
    >
      <header
        className="flex shrink-0 items-center justify-between"
        style={{ height: px(55), paddingTop: px(2), paddingLeft: px(25), paddingRight: px(14) }}
      >
        <span
          data-contrast-accepted="label step 58% by design (lib/colors.ts INK_STEPS)"
          style={{
            color: ink.label,
            fontFamily: "var(--font-body)",
            fontSize: `max(12px, ${px(16.7)})`,
          }}
        >
          New note
        </span>
      </header>

      {/* The tear rule: 3px, at the rule step. */}
      <div aria-hidden="true" className="shrink-0" style={{ height: px(3), background: ink.rule }} />

      <div {...writingProps} className="relative flex min-h-0 flex-1 flex-col" style={{ paddingTop: px(18.1) }}>
        <div className="relative shrink-0">
          <input
            ref={titleRef}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            onKeyDown={(event) => onKeyDown(event, "title")}
            onFocus={() => setFocused("title")}
            onBlur={() => setFocused((was) => (was === "title" ? null : was))}
            placeholder="Jot something down…"
            aria-label="New note title"
            aria-describedby={hintId}
            data-empty={title === ""}
            data-contrast-accepted="placeholder step 45% by design"
            className="pinlo-composer-field block w-full bg-transparent placeholder:text-[var(--composer-placeholder)]"
            style={{
              fontFamily: "var(--font-display)",
              fontWeight: 400,
              fontSize: `max(22px, ${px(39.6)})`,
              lineHeight: px(56),
              paddingLeft: px(24),
              paddingRight: px(24),
              color: ink.title,
            }}
          />
          {focused === "title" && title === "" && (
            <Caret left={px(24)} height={px(36)} top={px(10)} width={px(3)} color={ink.title} />
          )}
          {/*
           * The partial underline: decorative, under the first word only,
           * exactly as long as the mockup draws it (153 artboard px).
           */}
          <div
            aria-hidden="true"
            style={{
              marginLeft: px(28),
              marginTop: px(-0.8),
              width: px(153),
              height: `max(1px, ${px(1.7)})`,
              borderRadius: 1,
              background: ink.underline,
            }}
          />
        </div>

        <div className="relative min-h-0 flex-1" style={{ marginTop: px(9) }}>
          <textarea
            value={body}
            onChange={(event) => setBody(event.target.value)}
            ref={bodyRef}
            onKeyDown={(event) => onKeyDown(event, "body")}
            onFocus={() => setFocused("body")}
            onBlur={() => setFocused((was) => (was === "body" ? null : was))}
            placeholder="then keep writing…"
            aria-label="New note body"
            aria-describedby={hintId}
            data-empty={body === ""}
            data-contrast-accepted="placeholder step 45% by design"
            className="pinlo-composer-field block h-full w-full resize-none bg-transparent placeholder:text-[var(--composer-placeholder)]"
            style={{
              fontFamily: "var(--font-body)",
              fontSize: `max(14px, ${px(20.8)})`,
              lineHeight: px(28),
              paddingLeft: px(25),
              paddingRight: px(25),
              paddingBottom: px(hints ? 6 : 20),
              color: ink.body,
            }}
          />
          {focused === "body" && body === "" && (
            <Caret left={px(25)} height={px(22)} top={px(3)} width={px(2.5)} color={ink.title} />
          )}
        </div>

        {/*
         * The corner hint in its own reserved line, so
         * it never moves the fields or sits on typed text. Enter (next line)
         * and Esc are left out to keep it short; the full set stays below for a
         * screen reader, as the description of both fields.
         */}
        {hints && (
          <div className="flex shrink-0 items-center justify-end" style={{ height: px(34), paddingRight: px(25), paddingBottom: px(8) }}>
            <ShortcutHint show={writing} keys={["Ctrl+Enter to save", "Shift+Enter for more"]} ink={ink.label} />
          </div>
        )}
        <p role="status" className="sr-only">
          {announce}
        </p>
        <p id={hintId} className="sr-only">
          Control+Enter saves the note. Shift+Enter opens the full editor. Enter or Tab moves to the body, Shift+Tab
          back to the title; in the body, Enter adds a new line. Escape clears.
        </p>
      </div>

      {/*
       * The gear, drawn at the head's right but after the fields in the
       * page, so Tab reaches the title first.
       */}
      <div
        className="absolute flex items-center"
        style={{ top: 0, right: px(14), height: px(55), paddingTop: px(2) }}
      >
        <ComposerGear />
      </div>
    </section>
  );
}

/** The animated caret shown in an empty, focused field. Purely decorative. */
function Caret({
  left,
  top,
  width,
  height,
  color,
}: {
  left: string;
  top: string;
  width: string;
  height: string;
  color: string;
}) {
  return (
    <span
      aria-hidden="true"
      data-testid="composer-caret"
      className="pinlo-caret pointer-events-none absolute"
      style={{ left, top, width, height, background: color, borderRadius: 999 }}
    />
  );
}
