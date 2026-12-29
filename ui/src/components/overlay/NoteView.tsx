import { useEffect, useRef, useState } from "react";

import { complexBody, depthOf } from "../../lib/checklist";

import { NOTE_COLORS, markdownInkVars, paperInk, paperInkAt, paperStrip, paperVar } from "../../lib/colors";
import { isTypingTarget } from "../../lib/keyboard";
import { countTasks, renderMarkdown, toggleTaskLine } from "../../lib/markdown";
import { now } from "../../lib/time";
import { relativeTime, reminderTime, shortDate } from "../../lib/when";
import { platform } from "../../platform";
import { useNotes } from "../../store/notes";
import { archiveWithUndo, trashWithUndo } from "../../store/undo";
import { neighbours, useOverlay } from "../../store/overlay";
import { usePinSession } from "../../store/pin";
import { effectiveDueAt, remindersForNote, useReminders } from "../../store/reminders";
import { remindNote } from "../../store/remindNote";
import type { ChecklistItem, Note } from "../../types";
import { useExportNote } from "../ExportNoteDialog";
import PinGate from "../PinGate";
import Linkified, { openLink } from "../Linkified";
import { ViewPictures } from "../NoteImages";
import {
  ArchiveIcon,
  BellIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CloseIcon,
  DownloadIcon,
  PencilIcon,
  PinFilledIcon,
  PinIcon,
  TrashIcon,
} from "./icons";
import OverlayBackdrop from "./OverlayBackdrop";
import ShortcutHint, { useFocusWithin } from "../ShortcutHint";

/** The View's keys work anywhere in it but a field (the PIN prompt, a tick box). */
const notTyping = (target: Element) => !isTypingTarget(target);
import RemindList from "./RemindList";

const px = (n: number) => `calc(${n}px * var(--k, 1))`;

/**
 * The View note overlay — reading a note, with the actions one key or
 * one click away. Drawn to `References/*Mode/DO_NOT_TOUCH/View note*.png`,
 * every size the reference's @2x pixels x 0.625 x `k` (see OverlayBackdrop).
 *
 *   ┌ strip: Pinned · next reminder ──────────────── ✕ ┐
 *   │ Title                                             │
 *   │ ───                                               │
 *   │ body (Markdown rendered for a Complex note)       │
 *   │ - - - - - - - - - - - - - - - - - - - - - - - - - │
 *   │ CHECKLIST                           1 of 4 done   │
 *   │ ▬▬▬▬▬▬───────────────                             │
 *   │ ☑ item   ☐ item ...                               │
 *   │ Edited 2 hours ago · Created 24 Sep     Esc to close
 *   └───────────────────────────────────────────────────┘
 *     ‹ previous                               next ›
 *          [ Edit E | pin  colour  window  export | archive  trash ]
 *
 * Keys: Esc close · E edit · P pin · A archive · Del trash · ← → neighbours.
 * The checklist is live — ticking an item here saves it, as it would on a
 * paper note.
 */
export default function NoteView({ note }: { note: Note }) {
  const siblings = useOverlay((state) => state.siblings);
  const close = useOverlay((state) => state.close);
  const edit = useOverlay((state) => state.edit);
  const step = useOverlay((state) => state.step);
  // Behind its PIN: no Edit and no Export until it is entered here.
  const gated = usePinSession((state) => note.locked && state.unlockedNote !== note.id);
  const updateNote = useNotes((state) => state.updateNote);
  const upcoming = useReminders((state) => state.upcoming);

  const [desktop, setDesktop] = useState(false);
  const [coloursOpen, setColoursOpen] = useState(false);
  const [remindOpen, setRemindOpen] = useState(false);
  const cardRef = useRef<HTMLElement>(null);
  const [focused, focusProps] = useFocusWithin(notTyping);

  useEffect(() => {
    let cancelled = false;
    void platform()
      .then((host) => {
        if (!cancelled) setDesktop(host.hasDesktopSurfaces);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  /** Writes a change and keeps the overlay's own copy in step with it. */
  async function change(patch: Parameters<typeof updateNote>[0]) {
    const updated = await updateNote(patch);
    if (updated) useOverlay.setState({ note: updated });
  }

  async function archive() {
    await archiveWithUndo(note);
    close();
  }

  async function trash() {
    await trashWithUndo(note);
    close();
  }

  // The destinations, in the shared "Export to" dialog.
  function exportNote() {
    useExportNote.getState().open(note);
  }

  // The overlay's keys. Captured at the window, but never while a field has
  // focus (the PIN prompt is a field), and never with a modifier held.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === "Escape") {
        event.preventDefault();
        if (coloursOpen) setColoursOpen(false);
        else if (remindOpen) setRemindOpen(false);
        else close();
        return;
      }
      if (isTypingTarget(event.target)) return;
      const key = event.key.toLowerCase();
      if (key === "e") edit(note);
      else if (key === "p") void change({ id: note.id, pinned: !note.pinned });
      else if (key === "a") void archive();
      else if (event.key === "Delete") void trash();
      else if (event.key === "ArrowLeft") step(-1);
      else if (event.key === "ArrowRight") step(1);
      else return;
      event.preventDefault();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // `change`/`archive`/`trash` close over `note`, which is in the list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [note, coloursOpen, remindOpen, close, edit, step]);

  // A note behind its PIN opens on the PIN field, ready to type.
  useEffect(() => {
    const pin = gated ? cardRef.current?.querySelector<HTMLElement>('[aria-label="Enter PIN to unlock"]') : null;
    (pin ?? cardRef.current)?.focus();
  }, [note.id, gated]);

  // [[Note title]] in the body opens that note here, the way Obsidian follows
  // a wiki link; a title no note has does nothing.
  function onBodyClick(event: React.MouseEvent) {
    // A task box in the rendered Markdown: flip that line of the note.
    const box = (event.target as HTMLElement).closest<HTMLInputElement>("input[data-task-line]");
    if (box) {
      event.preventDefault();
      // A pre-review checklist folded into the body moves into it for good here.
      void change({ id: note.id, body_md: toggleTaskLine(body, Number(box.dataset.taskLine)), checklist: [] });
      return;
    }
    // A web link: the browser, never this window.
    const web = (event.target as HTMLElement).closest<HTMLAnchorElement>("a[href]:not(.pinlo-wikilink)");
    if (web) {
      event.preventDefault();
      openLink(web.href);
      return;
    }
    const link = (event.target as HTMLElement).closest<HTMLElement>(".pinlo-wikilink");
    if (!link) return;
    event.preventDefault();
    const title = (link.dataset.noteTitle ?? "").trim().toLowerCase();
    const target = useNotes.getState().notes.find((candidate) => candidate.title.trim().toLowerCase() === title);
    if (target) useOverlay.getState().view(target, siblings);
  }

  const ink = {
    title: paperInk(note.color),
    body: paperInkAt(note.color, "body"),
    preview: paperInkAt(note.color, "preview"),
    label: paperInkAt(note.color, "label"),
    underline: paperInkAt(note.color, "underline"),
    rule: paperInkAt(note.color, "rule"),
  };
  const reminder = remindersForNote(upcoming, note.id)
    .map(effectiveDueAt)
    .sort((a, b) => a - b)[0];
  // A Complex note's checklist is its Markdown task lines; a
  // Simple note's is its checklist. One progress row serves both.
  const body = note.kind === "complex" ? complexBody(note) : note.body_md;
  const tasks = note.kind === "complex" ? countTasks(body) : null;
  const done = tasks ? tasks.done : note.checklist.filter((item) => item.done).length;
  const total = tasks ? tasks.total : note.checklist.length;
  const { prev, next } = neighbours(siblings, note.id);
  const at = now();

  function toggle(item: ChecklistItem) {
    void change({
      id: note.id,
      checklist: note.checklist.map((entry) => (entry.id === item.id ? { ...entry, done: !entry.done } : entry)),
    });
  }

  return (
    <OverlayBackdrop onDismiss={close} label="Note">
      <div {...focusProps} className="relative flex flex-col items-center" style={{ gap: px(21) }}>
        {prev && <SideArrow side="left" label={prev.title || "Untitled"} onClick={() => step(-1)} />}
        {next && <SideArrow side="right" label={next.title || "Untitled"} onClick={() => step(1)} />}

        <article
          ref={cardRef}
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
          aria-label={note.title || "Untitled note"}
          className="flex flex-col overflow-hidden outline-none motion-safe:animate-[pinlo-zoom-in_var(--duration-base)_var(--ease-out)]"
          style={{
            width: `min(${px(800)}, calc(100vw - ${px(300)}))`,
            height: `min(${px(724)}, calc(100vh - ${px(150)}))`,
            background: paperVar(note.color),
            ["--paper" as string]: paperVar(note.color),
            color: ink.title,
            borderRadius: px(16),
            boxShadow: "0 24px 60px -24px rgb(0 0 0 / 0.55)",
          }}
        >
          <header
            className="flex shrink-0 items-center justify-between"
            style={{
              height: px(59),
              paddingLeft: px(28),
              paddingRight: px(22),
              background: paperStrip(note.color),
              // The title ink on the strip: the 71 % step
              // measured 2.93-3.60:1 there on the eight light papers.
              color: ink.title,
              fontFamily: "var(--font-body)",
              fontSize: `max(12px, ${px(14.5)})`,
            }}
          >
            <span className="flex items-center" style={{ gap: px(10) }}>
              {note.pinned && (
                <span className="flex items-center" style={{ gap: px(8) }}>
                  <PinFilledIcon size={px(16)} />
                  Pinned
                </span>
              )}
              {note.pinned && reminder !== undefined && <span aria-hidden="true">•</span>}
              {reminder !== undefined && (
                <span className="flex items-center" style={{ gap: px(8) }}>
                  <BellIcon size={px(16)} />
                  {reminderTime(reminder, at)}
                </span>
              )}
            </span>
            <button
              type="button"
              onClick={close}
              aria-label="Close"
              className="flex items-center justify-center rounded-md transition hover:bg-black/10"
              style={{ width: px(32), height: px(32) }}
            >
              <CloseIcon size={px(18)} />
            </button>
          </header>

          <div className="min-h-0 flex-1 overflow-y-auto" style={{ padding: `${px(36)} ${px(42)} 0` }}>
            <h1
              style={{
                fontFamily: "var(--font-display)",
                fontWeight: 400,
                fontSize: `max(24px, ${px(44)})`,
                lineHeight: px(54),
              }}
            >
              {note.title ? <Linkified text={note.title} /> : "Untitled"}
            </h1>
            <div
              aria-hidden="true"
              style={{
                marginTop: px(10),
                width: px(139),
                height: `max(1.5px, ${px(2.4)})`,
                background: ink.underline,
                borderRadius: 2,
              }}
            />

            <PinGate noteId={note.id} locked={note.locked}>
              {/* The note's pictures, whole; behind the PIN like its text. */}
              {(note.images ?? []).length > 0 && (
                <div style={{ marginTop: px(26) }}>
                  <ViewPictures images={note.images ?? []} />
                </div>
              )}
              {body.trim() !== "" &&
                (note.kind === "complex" ? (
                  <div
                    className="pinlo-prose"
                    onClick={onBodyClick}
                    style={{
                      ...markdownInkVars(note.color),
                      marginTop: px(26),
                      color: ink.body,
                      fontSize: `max(14px, ${px(17.6)})`,
                      lineHeight: 1.8,
                    }}
                    // renderMarkdown never emits raw HTML from the note (lib/markdown.ts).
                    dangerouslySetInnerHTML={{
                      __html: renderMarkdown(body, { interactive: true }),
                    }}
                  />
                ) : (
                  <p
                    className="whitespace-pre-wrap"
                    style={{
                      marginTop: px(26),
                      color: ink.body,
                      fontSize: `max(14px, ${px(17.6)})`,
                      lineHeight: px(32),
                    }}
                  >
                    <Linkified text={note.body_md} />
                  </p>
                ))}

              {total > 0 && (
                <section aria-label="Checklist" style={{ marginTop: px(26) }}>
                  <div aria-hidden="true" style={{ borderTop: `1px dashed ${ink.rule}` }} />
                  <div
                    className="flex items-center justify-between"
                    style={{
                      marginTop: px(22),
                      fontFamily: "var(--font-body)",
                      color: ink.label,
                    }}
                  >
                    <span
                      data-contrast-accepted="label step 58% by design"
                      style={{
                        fontSize: `max(11px, ${px(12)})`,
                        letterSpacing: "0.14em",
                        textTransform: "uppercase",
                      }}
                    >
                      Checklist
                    </span>
                    <span
                      data-contrast-accepted="label step 58% by design"
                      style={{ fontSize: `max(12px, ${px(13.6)})` }}
                    >
                      {done} of {total} done
                    </span>
                  </div>
                  <div
                    role="progressbar"
                    aria-label="Checklist progress"
                    aria-valuemin={0}
                    aria-valuemax={total}
                    aria-valuenow={done}
                    className="overflow-hidden"
                    style={{
                      marginTop: px(18),
                      height: px(5),
                      borderRadius: 999,
                      background: ink.rule,
                    }}
                  >
                    <div
                      className="h-full transition-[width] duration-[var(--duration-base)]"
                      style={{
                        width: `${(done / total) * 100}%`,
                        background: ink.preview,
                        borderRadius: 999,
                      }}
                    />
                  </div>
                  {!tasks && (
                  <ul style={{ marginTop: px(16) }}>
                    {note.checklist.map((item) => (
                      <li key={item.id} style={{ paddingLeft: px(30 * depthOf(item)) }}>
                        <label
                          className="flex cursor-pointer items-center"
                          style={{
                            gap: px(18),
                            minHeight: px(47.6),
                            fontSize: `max(14px, ${px(17.6)})`,
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={item.done}
                            onChange={() => toggle(item)}
                            className="pinlo-paper-check shrink-0"
                            style={{
                              width: px(21),
                              height: px(21),
                              ["--check-ink" as string]: ink.title,
                            }}
                          />
                          {/* The body ink, done or not: the strike and the
                              ticked box say "done" (as
                              For Markdown tasks; the label step
                              measured 2.81-3.38:1). */}
                          <span className={item.done ? "line-through" : ""} style={{ color: ink.body }}>
                            {item.text}
                          </span>
                        </label>
                      </li>
                    ))}
                  </ul>
                  )}
                </section>
              )}
            </PinGate>
          </div>

          <footer
            className="flex shrink-0 flex-wrap items-center justify-between"
            style={{
              columnGap: px(20),
              padding: `${px(16)} ${px(42)} ${px(32)}`,
              color: ink.label,
              fontFamily: "var(--font-body)",
              fontSize: `max(12px, ${px(13.6)})`,
            }}
          >
            <span data-contrast-accepted="label step 58% by design">
              Edited {relativeTime(note.updated_at, at)} · Created {shortDate(note.created_at, at)} ·{" "}
              {note.kind === "complex" ? "Markdown" : "Plain text"}
            </span>
            {/*
             * The corner hint beside the footer's own "Esc to
             * close", which stays whatever the setting. Three keys at most:
             * E, P and the arrows (A archive when there is no neighbour); Del
             * is left out. No E behind a PIN, where Edit is off.
             */}
            <span className="ml-auto flex items-center" style={{ gap: px(14) }}>
              <ShortcutHint
                show={focused}
                keys={[...(gated ? [] : ["E edit"]), note.pinned ? "P unpin" : "P pin", ...(prev || next ? ["← → next"] : ["A archive"])]}
                ink={ink.label}
              />
              <span data-contrast-accepted="label step 58% by design">Esc to close</span>
            </span>
          </footer>
        </article>

        <nav
          aria-label="Note actions"
          className="relative flex items-center border border-[var(--color-overlay-line)] bg-[var(--color-overlay-panel)] text-[var(--color-overlay-icon)]"
          style={{
            height: px(64),
            padding: px(8),
            gap: px(6),
            borderRadius: px(16),
          }}
        >
          <button
            type="button"
            disabled={gated}
            title={gated ? "Enter the PIN to edit this note" : undefined}
            onClick={() => edit(note)}
            className="flex h-full items-center bg-[var(--color-overlay-primary)] text-[var(--color-overlay-primary-ink)] transition hover:brightness-105 disabled:opacity-50 disabled:hover:brightness-100"
            style={{
              gap: px(10),
              padding: `0 ${px(12)} 0 ${px(18)}`,
              borderRadius: px(10),
              fontFamily: "var(--font-body)",
              fontSize: `max(14px, ${px(17)})`,
            }}
          >
            <PencilIcon size={px(19)} />
            Edit
            <Kbd>E</Kbd>
          </button>
          <DockDivider />
          <DockButton
            label={note.pinned ? "Unpin" : "Pin"}
            pressed={note.pinned}
            onClick={() => void change({ id: note.id, pinned: !note.pinned })}
          >
            {note.pinned ? <PinFilledIcon size={px(20)} /> : <PinIcon size={px(20)} />}
          </DockButton>
          {/* "Remind me…": the presets above the dock, as the papers are. */}
          <div className="relative h-full">
            <DockButton
              label={reminder !== undefined ? `Reminder: ${reminderTime(reminder, at)}. Change` : "Remind me…"}
              pressed={remindOpen || reminder !== undefined}
              onClick={() => {
                setColoursOpen(false);
                setRemindOpen((open) => !open);
              }}
            >
              <BellIcon size={px(20)} />
            </DockButton>
            {remindOpen && (
              <div
                className="absolute bottom-full left-1/2 -translate-x-1/2 border border-[var(--color-overlay-line)] bg-[var(--color-overlay-panel)]"
                style={{ marginBottom: px(12), width: `max(280px, ${px(300)})`, padding: px(8), borderRadius: px(13), boxShadow: "0 24px 60px -20px rgb(0 0 0 / 0.55)" }}
              >
                <RemindList
                  current={reminder ?? null}
                  onClose={() => setRemindOpen(false)}
                  onPick={(chosen) => {
                    setRemindOpen(false);
                    void remindNote(note, chosen);
                  }}
                />
              </div>
            )}
          </div>
          <div className="relative h-full">
            <DockButton
              label="Paper colour"
              pressed={coloursOpen}
              onClick={() => {
                setRemindOpen(false);
                setColoursOpen((open) => !open);
              }}
            >
              <span
                className="block rounded-full"
                style={{
                  width: px(26),
                  height: px(26),
                  background: note.color,
                  boxShadow: "0 0 0 2px var(--color-overlay-panel), 0 0 0 3.5px currentColor",
                }}
              />
            </DockButton>
            {coloursOpen && (
              <div
                role="dialog"
                aria-label="Paper colour"
                className="absolute bottom-full left-1/2 flex -translate-x-1/2 border border-[var(--color-overlay-line)] bg-[var(--color-overlay-panel)]"
                style={{
                  marginBottom: px(12),
                  padding: px(10),
                  gap: px(8),
                  borderRadius: px(14),
                }}
              >
                {NOTE_COLORS.map((option) => {
                  const active = option.value.toLowerCase() === note.color.toLowerCase();
                  return (
                    <button
                      key={option.value}
                      type="button"
                      aria-label={option.name}
                      aria-pressed={active}
                      title={option.name}
                      onClick={() => {
                        setColoursOpen(false);
                        void change({ id: note.id, color: option.value });
                      }}
                      className="rounded-full transition hover:scale-110"
                      style={{
                        width: px(28),
                        height: px(28),
                        background: option.value,
                        boxShadow: active
                          ? "0 0 0 2px var(--color-overlay-panel), 0 0 0 4px var(--color-overlay-icon)"
                          : undefined,
                      }}
                    />
                  );
                })}
              </div>
            )}
          </div>
          {desktop && !gated && (
            <DockButton label="Export…" onClick={exportNote}>
              <DownloadIcon size={px(20)} />
            </DockButton>
          )}
          <DockDivider />
          <DockButton label="Archive" onClick={() => void archive()}>
            <ArchiveIcon size={px(20)} />
          </DockButton>
          <DockButton label="Move to trash" danger onClick={() => void trash()}>
            <TrashIcon size={px(20)} />
          </DockButton>
        </nav>
      </div>
    </OverlayBackdrop>
  );
}

function Kbd({ children }: { children: React.ReactNode }) {
  return (
    <kbd
      className="flex items-center justify-center rounded-[4px] bg-black/12"
      style={{
        minWidth: px(22),
        height: px(22),
        fontSize: `max(10px, ${px(12)})`,
        fontFamily: "var(--font-body)",
      }}
    >
      {children}
    </kbd>
  );
}

function DockDivider() {
  return (
    <span
      aria-hidden="true"
      className="bg-[var(--color-overlay-line)]"
      style={{ width: 1, height: px(30), marginInline: px(4) }}
    />
  );
}

function DockButton({
  label,
  pressed,
  danger,
  onClick,
  children,
}: {
  label: string;
  pressed?: boolean;
  danger?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      onClick={onClick}
      className={`flex h-full items-center justify-center transition hover:bg-[var(--color-overlay-button)] ${
        pressed ? "bg-[var(--color-overlay-button)]" : ""
      } ${danger ? "text-[var(--color-overlay-danger)]" : ""}`}
      style={{ width: px(52), borderRadius: px(10) }}
    >
      {children}
    </button>
  );
}

function SideArrow({ side, label, onClick }: { side: "left" | "right"; label: string; onClick: () => void }) {
  return (
    <div
      className="absolute flex flex-col items-center"
      style={{
        top: px(320),
        [side]: `calc(-1 * ${px(160)})`,
        width: px(150),
        gap: px(10),
      }}
    >
      <button
        type="button"
        onClick={onClick}
        aria-label={side === "left" ? `Previous note: ${label}` : `Next note: ${label}`}
        className="flex items-center justify-center rounded-full border border-[var(--color-overlay-line)] bg-[var(--color-overlay-panel)] text-[var(--color-overlay-icon)] transition hover:scale-105"
        style={{ width: px(54), height: px(54) }}
      >
        {side === "left" ? <ChevronLeftIcon size={px(20)} /> : <ChevronRightIcon size={px(20)} />}
      </button>
      <span
        className="truncate text-center text-[var(--color-overlay-icon)]"
        style={{
          maxWidth: "100%",
          fontFamily: "var(--font-body)",
          fontSize: `max(12px, ${px(13.6)})`,
        }}
      >
        {label}
      </span>
    </div>
  );
}
