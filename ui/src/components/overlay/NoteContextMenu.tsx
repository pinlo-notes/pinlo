import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { NOTE_COLORS } from "../../lib/colors";
import { appLabel } from "../../lib/notesView";
import { HAS_EMOJI_PANEL } from "../../lib/platform";
import { useStageScale } from "../../lib/stage";
import { platform } from "../../platform";
import { useNotes } from "../../store/notes";
import { useOverlay } from "../../store/overlay";
import { effectiveDueAt, remindersForNote, useReminders } from "../../store/reminders";
import { remindNote } from "../../store/remindNote";
import { copyNoteText, duplicateNote } from "../../store/noteActions";
import type { Note } from "../../types";
import { useExportNote } from "../ExportNoteDialog";
import AttachList from "./AttachList";
import RemindList from "./RemindList";
import EmojiField from "./EmojiField";
import { CLASSIC_EMOTICONS } from "../../lib/emoji";
import { px } from "./formParts";
import {
  AppIcon,
  ArchiveIcon,
  BellIcon,
  CheckIcon,
  ChevronLeftIcon,
  CloseIcon,
  DownloadIcon,
  EyeIcon,
  MonitorIcon,
  PaletteIcon,
  PanelRightIcon,
  PencilIcon,
  PinIcon,
  TrashIcon,
} from "./icons";

interface Item {
  label: string;
  icon: React.ReactNode;
  /** The key that runs it while the menu is open, and the hint drawn for it. */
  key?: string;
  hint?: string;
  checked?: boolean;
  danger?: boolean;
  run: () => void;
}

/**
 * The right-click menu on a note card, from `Hover peek + right-click
 * menu@2x.png` (display px × 0.8): a 314px panel, 42px rows, 16px icons, the
 * key for each action at the right, hairlines after Edit and after Export….
 *
 *   View (Space) · Edit (E)
 *   Pin (P) · Remind me… · the nine papers · Show on desktop ✓ ·
 *   Attach to… · Export… · Duplicate · Copy as text
 *   Archive (A) · Move to trash (Del)
 *
 * Attach to… turns the menu into a list of the apps Pinlo
 * has seen in front this session and the apps notes are already attached
 * to, a field for typing an .exe name, and Detach. Desktop only, like
 * Export…: the web build cannot see which app is in front.
 *
 * Export… needs the desktop shell; on the web build it is left out. (Open in
 * its own window was removed in F1.7: View and the note overlays already do
 * its job.)
 * A role="menu": arrows move, Enter runs, Esc or a click elsewhere closes, and
 * the named keys run their item directly.
 */
export default function NoteContextMenu({
  note,
  x,
  y,
  siblings,
  onPin,
  onArchive,
  onTrash,
  onDetails,
  onClose,
}: {
  note: Note;
  x: number;
  y: number;
  /** The row the note came from, for View's previous/next arrows. */
  siblings: Note[];
  onPin: (note: Note) => void;
  onArchive: (note: Note) => void;
  onTrash: (note: Note) => void;
  /** Your Notes in a narrow window: the note’s details as a sheet. */
  onDetails?: ((note: Note) => void) | undefined;
  onClose: () => void;
}) {
  const k = useStageScale();
  const updateNote = useNotes((state) => state.updateNote);
  const attachNote = useNotes((state) => state.attachNote);
  const menu = useRef<HTMLDivElement>(null);
  const [desktop, setDesktop] = useState(false);
  const [attaching, setAttaching] = useState(false);
  // "Remind me…": a page of the menu, as Attach to… is.
  const [reminding, setReminding] = useState(false);
  // "Set emoji…": a page of the menu too.
  const [emojiing, setEmojiing] = useState(false);
  const upcoming = useReminders((state) => state.upcoming);
  const reminderAt = (() => {
    const next = remindersForNote(upcoming, note.id)[0];
    return next ? effectiveDueAt(next) : null;
  })();
  const subPage = attaching || reminding || emojiing;
  const [place, setPlace] = useState({ left: x, top: y });

  useEffect(() => {
    let cancelled = false;
    void platform()
      .then((host) => !cancelled && setDesktop(host.hasDesktopSurfaces))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const then = (action: () => void) => () => {
    onClose();
    action();
  };

  const top: Item[] = [
    {
      label: "View",
      icon: <EyeIcon size="100%" />,
      key: " ",
      hint: "Space",
      run: then(() => useOverlay.getState().view(note, siblings)),
    },
    {
      label: "Edit",
      icon: <PencilIcon size="100%" />,
      key: "e",
      hint: "E",
      run: then(() => useOverlay.getState().edit(note)),
    },
    ...(onDetails
      ? [
          {
            label: "Details",
            icon: <PanelRightIcon size="100%" />,
            run: then(() => onDetails(note)),
          },
        ]
      : []),
  ];
  const middle: Item[] = [
    {
      label: note.pinned ? "Unpin" : "Pin",
      icon: <PinIcon size="100%" />,
      key: "p",
      hint: "P",
      run: then(() => onPin(note)),
    },
    {
      label: "Remind me…",
      icon: <BellIcon size="100%" />,
      run: () => setReminding(true),
    },
    {
      label: note.emoji ? `Emoji ${note.emoji}…` : "Set emoji…",
      icon: <SmileIcon />,
      run: () => setEmojiing(true),
    },
  ];
  const tail: Item[] = [
    {
      label: "Show on desktop",
      icon: <MonitorIcon size="100%" />,
      checked: note.on_desktop,
      run: then(() => void updateNote({ id: note.id, on_desktop: !note.on_desktop })),
    },
    ...(desktop
      ? [
          {
            label: "Attach to…",
            icon: <AppIcon size="100%" />,
            run: () => setAttaching(true),
          },
          // Not for a PIN-locked note, whose body must not leave it.
          ...(note.locked
            ? []
            : [
                {
                  label: "Export…",
                  icon: <DownloadIcon size="100%" />,
                  // The destinations, in the shared "Export to" dialog.
                  run: then(async () => useExportNote.getState().open(note)),
                },
              ]),
        ]
      : []),
  ];
  // Duplicate and Copy as text: not for a PIN-locked note, whose body
  // must not leave it.
  const copies: Item[] = note.locked
    ? []
    : [
        {
          label: "Duplicate",
          icon: <DuplicateIcon />,
          run: then(() => void duplicateNote(note)),
        },
        {
          label: "Copy as text",
          icon: <CopyIcon />,
          run: then(() => void copyNoteText(note)),
        },
      ];
  const bottom: Item[] = [
    {
      label: note.archived_at === null ? "Archive" : "Unarchive",
      icon: <ArchiveIcon size="100%" />,
      key: "a",
      hint: "A",
      run: then(() => onArchive(note)),
    },
    {
      label: "Move to trash",
      icon: <TrashIcon size="100%" />,
      key: "delete",
      hint: "Del",
      danger: true,
      run: then(() => onTrash(note)),
    },
  ];
  const all = [...top, ...middle, ...tail, ...copies, ...bottom];

  // Keep the whole menu on screen: flip left/up when it would run off.
  useLayoutEffect(() => {
    const box = menu.current?.getBoundingClientRect();
    if (!box) return;
    setPlace({
      left: x + box.width > window.innerWidth - 8 ? Math.max(8, x - box.width) : x,
      top: y + box.height > window.innerHeight - 8 ? Math.max(8, y - box.height) : y,
    });
  }, [x, y]);

  useEffect(() => {
    // The emoji page focuses its own field, where the emoji picker types.
    if (emojiing) return;
    menu.current?.querySelector<HTMLElement>('[role^="menuitem"]')?.focus();
  }, [attaching, reminding, emojiing]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        if (subPage) {
          setAttaching(false);
          setReminding(false);
          setEmojiing(false);
        } else onClose();
        return;
      }
      // The date picker's days and time move with the arrows themselves.
      if (document.activeElement?.closest("[data-date-picker]") && event.key !== "Escape") return;
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const rows = [...(menu.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? [])];
        const at = rows.indexOf(document.activeElement as HTMLElement);
        const next = (at + (event.key === "ArrowDown" ? 1 : rows.length - 1)) % rows.length;
        rows[next]?.focus();
        return;
      }
      // The attach list has a text field; its letters are typing, not keys.
      if (subPage || event.ctrlKey || event.altKey || event.metaKey) return;
      const item = all.find((candidate) => candidate.key === event.key.toLowerCase());
      if (item) {
        event.preventDefault();
        event.stopPropagation();
        item.run();
      }
    }
    function onPointerDown(event: PointerEvent) {
      if (!menu.current?.contains(event.target as Node)) onClose();
    }
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("blur", onClose);
    window.addEventListener("resize", onClose);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("blur", onClose);
      window.removeEventListener("resize", onClose);
    };
  });

  const row = (item: Item) => (
    <button
      key={item.label}
      type="button"
      role={item.checked === undefined ? "menuitem" : "menuitemcheckbox"}
      aria-checked={item.checked}
      aria-keyshortcuts={item.hint}
      onClick={item.run}
      className={`flex w-full items-center text-left outline-none hover:bg-[var(--color-overlay-button)] focus-visible:bg-[var(--color-overlay-button)] ${
        item.danger ? "text-[var(--color-overlay-danger)]" : "text-[var(--color-home-greeting)]"
      }`}
      style={{
        height: px(42),
        gap: px(14),
        padding: `0 ${px(13)}`,
        borderRadius: px(8),
        fontSize: `max(14px, ${px(16)})`,
      }}
    >
      <span
        className={item.danger ? "" : "text-[var(--color-overlay-icon)]"}
        style={{ display: "flex", width: px(17), height: px(17) }}
      >
        {item.icon}
      </span>
      <span className="flex-1">{item.label}</span>
      {item.checked && <CheckIcon size={px(16)} />}
      {item.hint && (
        <span className="text-[var(--color-ink-muted)]" style={{ fontSize: `max(11px, ${px(13.6)})` }}>
          {item.hint}
        </span>
      )}
    </button>
  );
  const rule = (key: string) => (
    <div
      key={key}
      aria-hidden="true"
      className="bg-[var(--color-overlay-line)]"
      style={{ height: 1, margin: `${px(4)} ${px(6)}` }}
    />
  );

  return createPortal(
    <div
      ref={menu}
      role="menu"
      aria-label={`${note.title || "Untitled"} actions`}
      className="fixed z-[60] border border-[var(--color-overlay-line)] bg-[var(--color-overlay-panel)] motion-safe:animate-[pinlo-fade-in_var(--duration-fast)_var(--ease-out)]"
      style={{
        ["--k" as string]: k,
        left: place.left,
        top: place.top,
        // The emoji page needs room for its classics at any scale.
        width: emojiing ? `max(300px, ${px(314)})` : px(314),
        padding: px(8),
        borderRadius: px(13),
        fontFamily: "var(--font-body)",
        boxShadow: "0 24px 60px -20px rgb(0 0 0 / 0.55)",
      }}
      onContextMenu={(event) => event.preventDefault()}
    >
      {emojiing ? (
        <EmojiPage
          emoji={note.emoji ?? null}
          onBack={() => setEmojiing(false)}
          onChange={(emoji) => void updateNote({ id: note.id, emoji })}
          onDone={onClose}
        />
      ) : reminding ? (
        <RemindList
          current={reminderAt}
          onBack={() => setReminding(false)}
          onPick={(at) => {
            onClose();
            void remindNote(note, at);
          }}
        />
      ) : attaching ? (
        <AttachList
          current={note.attached_target ? { target: note.attached_target, label: note.attached_label || appLabel(note.attached_target) } : null}
          detachLabel={note.attached_target ? `Detach from ${note.attached_label || appLabel(note.attached_target)}` : null}
          onBack={() => setAttaching(false)}
          onAttach={(attachment) => {
            onClose();
            void attachNote(note.id, attachment);
          }}
        />
      ) : (
        <>
      {top.map(row)}
      {rule("after-edit")}
      {middle.map(row)}
      <div
        role="group"
        aria-label="Paper"
        className="flex items-center"
        style={{ height: px(42), gap: px(14), padding: `0 ${px(13)}` }}
      >
        <span className="text-[var(--color-overlay-icon)]" style={{ display: "flex", width: px(17), height: px(17) }}>
          <PaletteIcon size="100%" />
        </span>
        <span className="flex items-center" style={{ gap: px(6.6) }}>
          {NOTE_COLORS.map((option) => {
            const active = option.value.toLowerCase() === note.color.toLowerCase();
            return (
              <button
                key={option.value}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                aria-label={option.name}
                title={option.name}
                onClick={then(() => void updateNote({ id: note.id, color: option.value }))}
                className="shrink-0 rounded-full transition hover:scale-110"
                style={{
                  width: px(21),
                  height: px(21),
                  background: option.value,
                  boxShadow: active
                    ? "0 0 0 calc(2px * var(--k, 1)) var(--color-overlay-panel), 0 0 0 calc(3.4px * var(--k, 1)) var(--color-home-greeting)"
                    : undefined,
                }}
              />
            );
          })}
        </span>
      </div>
      {tail.map(row)}
      {copies.map(row)}
      {rule("after-export")}
      {bottom.map(row)}
        </>
      )}
    </div>,
    document.body,
  );
}

/**
 * "Set emoji…": the note's emoji for its desktop square, picked with
 * Windows' emoji panel (Win + .). Saved as it changes; Remove brings the two
 * letters back; Enter or Done closes the menu.
 */
function EmojiPage({
  emoji,
  onBack,
  onChange,
  onDone,
}: {
  emoji: string | null;
  onBack: () => void;
  onChange: (emoji: string | null) => void;
  onDone: () => void;
}) {
  const [value, setValue] = useState(emoji);
  const rowStyle = { height: `max(34px, ${px(42)})`, gap: px(14), padding: `0 ${px(13)}`, borderRadius: px(8), fontSize: `max(14px, ${px(16)})` };
  const rowClass =
    "flex w-full items-center text-left text-[var(--color-home-greeting)] outline-none hover:bg-[var(--color-overlay-button)] focus-visible:bg-[var(--color-overlay-button)]";
  const set = (next: string | null) => {
    setValue(next);
    onChange(next);
  };
  return (
    <div role="group" aria-label="Set emoji">
      <button type="button" role="menuitem" onClick={onBack} className={rowClass} style={rowStyle}>
        <span className="text-[var(--color-overlay-icon)]" style={{ display: "flex", width: px(17), height: px(17) }}>
          <ChevronLeftIcon size="100%" />
        </span>
        <span className="flex-1 font-semibold">Emoji</span>
      </button>
      <div aria-hidden="true" className="bg-[var(--color-overlay-line)]" style={{ height: 1, margin: `${px(4)} ${px(6)}` }} />
      <form
        onSubmit={(event) => {
          event.preventDefault();
          onDone();
        }}
        className="flex flex-col items-start"
        style={{ gap: px(8), padding: `${px(6)} ${px(13)}` }}
      >
        <span className="rounded-lg border border-[var(--color-overlay-line)]">
          <EmojiField value={value} onChange={set} size={px(46)} ink="var(--color-home-greeting)" openPicker />
        </span>
        <span className="text-[var(--color-ink-muted)]" style={{ fontSize: `max(12px, ${px(13.6)})`, lineHeight: 1.4 }}>
          {HAS_EMOJI_PANEL
            ? "Shown on the note’s desktop square: an emoji, a kaomoji or a classic below."
            : "Shown on the note’s desktop square: paste an emoji, type a kaomoji, or pick a classic below."}
        </span>
      </form>
      {/* Classic ASCII emoticons and a few kaomoji: Windows' panel
          has emoji and kaomoji but no classics. */}
      <div role="group" aria-label="Classic emoticons" className="flex flex-wrap" style={{ gap: px(6), padding: `${px(2)} ${px(13)} ${px(8)}` }}>
        {CLASSIC_EMOTICONS.map((face) => (
          <button
            key={face}
            type="button"
            role="menuitemradio"
            aria-checked={value === face}
            onClick={() => set(face)}
            className={`border font-mono ${value === face ? "border-transparent bg-[var(--color-overlay-primary)] text-[var(--color-overlay-primary-ink)]" : "border-[var(--color-overlay-line)] text-[var(--color-home-greeting)] hover:bg-[var(--color-overlay-button)]"}`}
            style={{ height: px(30), padding: `0 ${px(8)}`, borderRadius: px(7), fontSize: `max(12px, ${px(13)})` }}
          >
            {face}
          </button>
        ))}
      </div>
      {value && (
        <button type="button" role="menuitem" onClick={() => set(null)} className={rowClass} style={rowStyle}>
          <span className="text-[var(--color-overlay-icon)]" style={{ display: "flex", width: px(17), height: px(17) }}>
            <CloseIcon size="100%" />
          </span>
          <span className="flex-1">Remove emoji</span>
        </button>
      )}
      <button type="button" role="menuitem" onClick={onDone} className={rowClass} style={rowStyle}>
        <span style={{ width: px(17) }} />
        <span className="flex-1 font-semibold">Done</span>
      </button>
    </div>
  );
}

/** A smile: Set emoji…. */
function SmileIcon() {
  return (
    <svg viewBox="0 0 24 24" width="100%" height="100%" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="8.5" />
      <path d="M8.5 14c.9 1.3 2.1 2 3.5 2s2.6-.7 3.5-2M9.2 9.7h.01M14.8 9.7h.01" />
    </svg>
  );
}

/** Two sheets, one over the other: Duplicate. */
function DuplicateIcon() {
  return (
    <svg viewBox="0 0 24 24" width="100%" height="100%" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="8.5" y="8.5" width="11" height="11" rx="1.8" />
      <path d="M15.5 8.5V6a1.5 1.5 0 0 0-1.5-1.5H6A1.5 1.5 0 0 0 4.5 6v8A1.5 1.5 0 0 0 6 15.5h2.5" />
      <path d="M14 11.5v5M11.5 14h5" />
    </svg>
  );
}

/** A clipboard: Copy as text. */
function CopyIcon() {
  return (
    <svg viewBox="0 0 24 24" width="100%" height="100%" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="6" y="5" width="12" height="15" rx="1.8" />
      <path d="M9.5 5V4a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v1M9 10h6M9 13.5h6M9 17h3.5" />
    </svg>
  );
}
