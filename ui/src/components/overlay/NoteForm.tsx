import { useCallback, useEffect, useRef } from "react";

import { now } from "../../lib/time";
import { relativeTime } from "../../lib/when";
import { complexBody, tasksFromMarkdown } from "../../lib/checklist";
import { archiveWithUndo, trashWithUndo } from "../../store/undo";
import { useOverlay, type NoteFields } from "../../store/overlay";
import type { Note, NoteKind } from "../../types";
import { Kbd, KindSwitch, PaperSwatches, px } from "./formParts";
import { AppIcon, ArchiveIcon, CloseIcon, TrashIcon } from "./icons";
import ComplexForm from "./ComplexForm";
import OverlayBackdrop from "./OverlayBackdrop";
import FloatingFrame, { useFloatingFrame } from "./FloatingFrame";
import { useFloatingWindow } from "../../lib/floatingNote";
import { loadRichEditor } from "../../lib/richEditor";
import SidePanel, { SwitchRow } from "./SidePanel";
import NoteTagPicker from "../NoteTagPicker";
import SimpleForm from "./SimpleForm";
import RemindChip from "./RemindChip";
import { openEmojiPicker } from "./EmojiField";
import { effectiveDueAt, remindersForNote, useReminders } from "../../store/reminders";
import { remindNote } from "../../store/remindNote";
import { useNoteForm } from "./useNoteForm";
import { fileToBase64, isImagePath, picturesNotAdded, withImages } from "../../lib/images";
import { platform } from "../../platform";
import type { NoteImage } from "../../types";

/**
 * The Add and Edit note overlays, one component: the chrome — the
 * Simple | Complex switch, the header, the swatches and the buttons — around
 * whichever paper layout the note's kind asks for.
 *
 *   Add   "New note" · Discard · Save note (Ctrl+Enter). Nothing is written
 *         until Save; Esc closes and keeps the draft for next time.
 *   Edit  "Editing · Saved just now" · archive · trash · Done (Esc). Every
 *         change saves as you type.
 *
 * Simple and Complex differ below the header: Simple keeps its swatches in
 * the footer and archive/trash in the header (Edit); Complex is a wider
 * panel with a side column (swatches, reminder, desktop, export) and
 * a footer carrying Discard or Archive / Move to trash, a hint, and the
 * primary button.
 *
 * Simple geometry is the maintainer's Simple-form Affinity file: an 806.7px panel, 23px in,
 * the switch row 41.9px tall and 16px above the paper, the swatches and
 * buttons 22px under it.
 */
export default function NoteForm({ note }: { note: Note | null }) {
  const close = useOverlay((state) => state.close);
  const form = useNoteForm(note);
  const addingFor = useOverlay((state) => state.addingFor);
  const upcoming = useReminders((state) => state.upcoming);
  const noteReminder = note ? (remindersForNote(upcoming, note.id).map(effectiveDueAt).sort((a, b) => a - b)[0] ?? null) : null;
  const titleRef = useRef<HTMLInputElement>(null);
  const adding = note === null;
  // In the New note window outside focus mode, the window is the form's own
  // (lib/floatingNote): no blurred screen, moved by the header, resized by the edges.
  const floating = useFloatingWindow();
  const float = useFloatingFrame(form.fields?.kind ?? null, floating);

  // The title, or the emoji field when the form was opened for it.
  const sectionRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const emoji = useOverlay.getState().focusEmoji
      ? sectionRef.current?.querySelector<HTMLInputElement>('input[aria-label="Note emoji"]')
      : null;
    (emoji ?? titleRef.current)?.focus();
    // Opened for the emoji (a square's Set emoji…): its picker too.
    if (emoji) openEmojiPicker();
  }, []);

  // Pictures pasted or dropped anywhere on the form join the note's.
  //  The latest fields are read through a ref: an import ends
  // after the render that started it.
  const latest = useRef({ fields: form.fields, set: form.set });
  useEffect(() => {
    latest.current = { fields: form.fields, set: form.set };
  });
  /** Adds pictures to the note; resolves to how many didn't fit it. */
  const addImages = useCallback((added: NoteImage[]): number => {
    const { fields: current, set: change } = latest.current;
    if (!current || added.length === 0) return 0;
    const before = current.images ?? [];
    const after = withImages(before, added);
    change({ images: after });
    return added.length - (after.length - before.length);
  }, []);
  // A picture that can't be added is named on the form, with why:
  // over 40 MB, a file Pinlo can't read, or past the note's 24.
  const importFiles = useCallback(
    (files: File[]) => {
      const pictures = files.filter((file) => file.type.startsWith("image/") || isImagePath(file.name));
      if (pictures.length === 0) return;
      void platform().then(async (host) => {
        const results = await Promise.allSettled(
          pictures.map(async (file) => host.importImageBytes(await fileToBase64(file))),
        );
        const made = results.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));
        const failed = results.flatMap((result) => (result.status === "rejected" ? [result.reason as unknown] : []));
        const overLimit = addImages(made);
        useOverlay.getState().setNotice(picturesNotAdded(failed, overLimit));
      });
    },
    [addImages],
  );
  // A drop is the page's own event: the shell's file-drop handler,
  // which used to hand over paths, is off, as it stopped every drag inside
  // the window (a card to the sidebar) on Windows.
  useEffect(() => {
    const onDrop = (event: DragEvent) => importFiles(Array.from(event.dataTransfer?.files ?? []));
    window.addEventListener("drop", onDrop);
    return () => window.removeEventListener("drop", onDrop);
  }, [importFiles]);
  function onPaste(event: React.ClipboardEvent) {
    const files = Array.from(event.clipboardData?.files ?? []).filter((file) => file.type.startsWith("image/"));
    if (files.length === 0) return;
    // A picture, not text: it does not go into the field under the caret.
    event.preventDefault();
    importFiles(files);
  }

  // A Save that left something out has opened the note's Edit and said so:
  //  only a whole one closes the form.
  async function saveAndClose() {
    const saved = await form.save();
    if (saved && saved.missed.length === 0) close();
  }

  // Esc closes (Add keeps its draft, Edit has already saved or flushes on
  // unmount); Ctrl+Enter saves an Add or finishes an Edit.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      // A key something else already acted on is not for this form: a quick
      // paper's or the composer's Ctrl+Enter opens this form, and this
      // listener is added while that same keystroke is still on its way to
      // the window (found live, 2026-10-08: the form saved itself at once).
      if (event.defaultPrevented) return;
      if (event.key === "Escape") {
        event.preventDefault();
        close();
      } else if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        if (adding) void saveAndClose();
        else close();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adding, close]);

  if (!form.fields) return null;
  const { fields, set } = form;
  const complex = fields.kind === "complex";

  async function saveFirst() {
    const saved = await form.save();
    if (saved && saved.missed.length === 0) close();
    return saved?.note ?? null;
  }

  function archive() {
    if (!note) return;
    void archiveWithUndo({ id: note.id, title: fields.title });
    close();
  }

  function trash() {
    if (!note) return;
    void trashWithUndo({ id: note.id, title: fields.title });
    close();
  }

  const panel = (
      <section
        ref={sectionRef}
        onPaste={onPaste}
        role="dialog"
        aria-modal="true"
        aria-label={adding ? "New note" : `Editing ${fields.title || "untitled note"}`}
        data-tauri-drag-region={floating ? "" : undefined}
        className="flex flex-col border bg-[var(--color-overlay-panel)] motion-safe:animate-[pinlo-zoom-in_var(--duration-base)_var(--ease-out)]"
        style={{
          // Floating, the panel is the window, edge to edge; Windows draws its shadow.
          ...(floating
            ? { width: "100%", height: "100%", minWidth: 0, minHeight: 0 }
            : {
                width: `min(${px(complex ? 1222 : 806.7)}, calc(100vw - ${px(40)}))`,
                maxHeight: `calc(100vh - ${px(40)})`,
              }),
          padding: complex ? `${px(18.4)} ${px(17.6)} ${px(20)}` : `${px(23.2)} ${px(23)} ${px(22.4)}`,
          borderColor: "var(--color-overlay-line)",
          borderWidth: `max(1px, ${px(1.7)})`,
          // Floating, a window's corner (Windows 11 rounds one 8 px and draws
          // its border and shadow round that), so the panel's corner, the
          // border and the corner that resizes are one curve.
          borderRadius: floating ? 8 : px(20),
          boxShadow: floating ? undefined : "0 30px 80px -30px rgb(0 0 0 / 0.6)",
        }}
      >
        {/* Floating, the header is the window's title bar: a press anywhere
            but its buttons moves the window (Tauri's drag region; "deep"
            reaches the title, while buttons and fields keep their clicks). */}
        <header
          data-tauri-drag-region={floating ? "deep" : undefined}
          className="flex shrink-0 items-center"
          style={{ height: px(41.9), gap: px(26.5) }}
        >
          <KindSwitch
            kind={float?.pending ?? fields.kind}
            onChange={(kind) => {
              // Floating, the window grows or shrinks for the other form
              // (FloatingFrame), and the form changes when it has the room:
              // by then the fields may have changed, so the latest are read.
              const apply = () => {
                const { fields: current, set: change } = latest.current;
                if (current) change(switchKind(current, kind));
              };
              // Complex's editor is fetched as the switch begins, and the
              // floating window shows Complex once it is in (lib/richEditor).
              const editor = kind === "complex" ? loadRichEditor() : undefined;
              if (float) float.switchKind(kind, apply, editor);
              else set(switchKind(fields, kind));
            }}
          />
          <span className="flex min-w-0 flex-1 items-baseline" style={{ gap: px(14) }}>
            <span
              className={`text-[var(--color-home-greeting)] ${adding ? "shrink-0" : "truncate"}`}
              style={{
                fontFamily: "var(--font-display)",
                fontSize: `max(15px, ${px(19)})`,
              }}
            >
              {adding ? "New note" : "Editing"}
            </span>
            {/* The app in front when the note was begun: it will stay with it. */}
            {adding && addingFor && (
              <span
                data-adding-for
                title={`This note will stay with ${addingFor}`}
                className="flex min-w-0 items-center self-center rounded-full bg-[var(--color-overlay-button)] text-[var(--color-home-greeting)]"
                style={{
                  gap: px(7),
                  padding: `${px(4)} ${px(12)} ${px(4)} ${px(10)}`,
                  fontFamily: "var(--font-body)",
                  fontSize: `max(12px, ${px(14.5)})`,
                }}
              >
                <AppIcon size={px(15)} className="shrink-0" />
                <span className="truncate">For {addingFor}</span>
              </span>
            )}
            {!adding && (
              <span
                aria-live="polite"
                className="flex shrink-0 items-center text-[var(--color-ink-muted)]"
                style={{
                  gap: px(8),
                  fontFamily: "var(--font-body)",
                  fontSize: `max(12px, ${px(14)})`,
                }}
              >
                <span
                  aria-hidden="true"
                  className="rounded-full"
                  style={{
                    width: px(7),
                    height: px(7),
                    background: form.saving
                      ? "var(--color-ink-muted)"
                      : form.failed
                        ? "var(--color-overlay-danger)"
                        : "var(--color-saved)",
                  }}
                />
                {form.saving
                  ? "Saving…"
                  : form.failed
                    ? "Not saved · trying again"
                    : form.savedAt
                      ? `Saved · ${relativeTime(form.savedAt, now())}`
                      : "Saved"}
              </span>
            )}
          </span>
          {!adding && note && !complex && (
            <span className="flex shrink-0 items-center text-[var(--color-overlay-icon)]" style={{ gap: px(4) }}>
              <HeaderButton label="Archive" onClick={archive}>
                <ArchiveIcon size={px(19)} />
              </HeaderButton>
              <HeaderButton label="Move to trash" danger onClick={trash}>
                <TrashIcon size={px(19)} />
              </HeaderButton>
              <span
                aria-hidden="true"
                className="bg-[var(--color-overlay-line)]"
                style={{ width: 1, height: px(24), marginInline: px(8) }}
              />
            </span>
          )}
          <HeaderButton label="Close" onClick={close}>
            <CloseIcon size={px(20)} />
          </HeaderButton>
        </header>

        <FormNotice />

        {complex ? (
          <div
            className={`flex min-h-0 ${floating ? "motion-safe:animate-[pinlo-fade-in_var(--duration-fast)_var(--ease-out)]" : ""}`}
            style={{
              // Floating, the row takes whatever height the window gives it.
              flex: floating ? "1 1 0" : "0 1 auto",
              marginTop: px(18.4),
              gap: px(28),
              height: floating ? undefined : px(699),
            }}
          >
            <ComplexForm fields={fields} set={set} titleRef={titleRef} />
            <SidePanel note={note} fields={fields} set={set} saveFirst={saveFirst} />
          </div>
        ) : (
          <div
            className={`flex min-h-0 flex-1 flex-col ${floating ? "motion-safe:animate-[pinlo-fade-in_var(--duration-fast)_var(--ease-out)]" : ""}`}
            style={{ marginTop: px(16) }}
          >
            <SimpleForm
              fields={fields}
              set={set}
              titleRef={titleRef}
              hint={adding ? ["Ctrl+Enter to save", "Esc to close"] : ["Esc to close"]}
            />
            {/* Show on desktop and the note's tags: the
                Complex form's side column has both; the Simple one had
                neither. A strip under the paper, the switch left, tags right. */}
            <div
              data-simple-strip
              className="flex shrink-0 items-start"
              style={{ marginTop: px(14), gap: px(28) }}
            >
              <div className="shrink-0" style={{ width: px(230) }}>
                <SwitchRow label="Show on desktop" checked={fields.on_desktop} onChange={(on_desktop) => set({ on_desktop })} />
              </div>
              <div className="flex shrink-0 items-center" style={{ minHeight: px(42) }}>
                {note ? (
                  <RemindChip current={noteReminder} onPick={(at) => void remindNote({ id: note.id, title: fields.title }, at)} />
                ) : (
                  <RemindChip current={fields.reminder_at} onPick={(at) => set({ reminder_at: at, reminder_rrule: null })} />
                )}
              </div>
              <div
                className="pinlo-side-tags flex min-h-0 min-w-0 flex-1 items-center"
                style={{ minHeight: px(42), fontSize: `max(12px, ${px(13)})` }}
              >
                {note ? (
                  <NoteTagPicker noteId={note.id} heading={false} compact />
                ) : (
                  <NoteTagPicker value={fields.tag_ids} onChange={(tag_ids) => set({ tag_ids })} heading={false} compact />
                )}
              </div>
            </div>
          </div>
        )}

        <footer
          data-tauri-drag-region={floating ? "" : undefined}
          className="flex shrink-0 items-center justify-between"
          style={{
            marginTop: px(complex ? 20 : 21.9),
            height: px(complex ? 46 : 45.4),
          }}
        >
          {complex ? (
            <span className="flex items-center" style={{ gap: px(11) }}>
              {adding ? (
                <FormButton
                  onClick={() => {
                    form.discard();
                    close();
                  }}
                >
                  Discard
                </FormButton>
              ) : (
                <>
                  <FormButton onClick={archive}>
                    <ArchiveIcon size={px(18)} /> Archive
                  </FormButton>
                  <FormButton danger onClick={trash}>
                    <TrashIcon size={px(18)} /> Move to trash
                  </FormButton>
                </>
              )}
            </span>
          ) : (
            <PaperSwatches color={fields.color} onChange={(color) => set({ color })} />
          )}
          <span className="flex items-center" style={{ gap: px(complex ? 18 : 4.6) }}>
            {complex && (
              <span
                className="text-[var(--color-ink-muted)]"
                style={{
                  fontFamily: "var(--font-body)",
                  fontSize: `max(12px, ${px(14.2)})`,
                }}
              >
                {adding ? "Esc closes · draft is kept" : "Changes save as you type"}
              </span>
            )}
            {adding ? (
              <>
                {!complex && (
                  <FormButton
                    onClick={() => {
                      form.discard();
                      close();
                    }}
                  >
                    Discard
                  </FormButton>
                )}
                <FormButton primary onClick={() => void saveAndClose()}>
                  Save note <Kbd>Ctrl ↵</Kbd>
                </FormButton>
              </>
            ) : (
              <FormButton primary onClick={close}>
                Done <Kbd>Esc</Kbd>
              </FormButton>
            )}
          </span>
        </footer>
      </section>
  );

  return float ? (
    <FloatingFrame k={float.k}>{panel}</FloatingFrame>
  ) : (
    <OverlayBackdrop onDismiss={close} label={adding ? "New note" : "Edit note"}>
      {panel}
    </OverlayBackdrop>
  );
}

/**
 * The form's one line of news under its header: what didn't follow a Save,
 *  or the pictures that couldn't be added. Nothing at
 * all when there is none, so the form keeps its drawn geometry.
 */
function FormNotice() {
  const notice = useOverlay((state) => state.notice);
  if (!notice) return null;
  return (
    <p
      role="status"
      className="flex shrink-0 items-center text-[var(--color-home-greeting)]"
      style={{
        gap: px(8),
        marginTop: px(10),
        fontFamily: "var(--font-body)",
        fontSize: `max(12px, ${px(14)})`,
      }}
    >
      <span
        aria-hidden="true"
        className="shrink-0 rounded-full"
        style={{ width: px(7), height: px(7), background: "var(--color-overlay-danger)" }}
      />
      {notice}
    </p>
  );
}

/** A round icon button in an overlay's header (Close, Archive, Move to trash). */
export function HeaderButton({
  label,
  danger,
  onClick,
  children,
}: {
  label: string;
  danger?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={`flex items-center justify-center rounded-lg transition hover:bg-[var(--color-overlay-button)] ${
        danger ? "text-[var(--color-overlay-danger)]" : "text-[var(--color-overlay-icon)]"
      }`}
      style={{ width: px(36), height: px(36) }}
    >
      {children}
    </button>
  );
}

/**
 * An overlay's footer button: plain, `danger`, or the `primary` tan fill.
 * Disabled, the primary drops its fill for the muted ink on a hairline (as
 * AttachList's Attach does), so its label still reads while it waits.
 */
export function FormButton({
  primary,
  danger,
  disabled,
  onClick,
  children,
}: {
  primary?: boolean;
  danger?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`flex items-center border transition hover:brightness-105 disabled:border-[var(--color-overlay-line)] disabled:bg-transparent disabled:text-[var(--color-ink-muted)] disabled:hover:brightness-100 ${
        primary
          ? "border-transparent bg-[var(--color-overlay-primary)] text-[var(--color-overlay-primary-ink)]"
          : `border-[var(--color-line-strong)] bg-[var(--color-overlay-panel)] hover:bg-[var(--color-overlay-button)] ${
              danger ? "text-[var(--color-overlay-danger)]" : "text-[var(--color-home-greeting)]"
            }`
      }`}
      style={{
        height: px(44),
        gap: px(10),
        padding: `0 ${px(primary ? 12 : 18)} 0 ${px(18)}`,
        borderRadius: px(10),
        fontFamily: "var(--font-body)",
        fontSize: `max(14px, ${px(16.5)})`,
        fontWeight: primary ? 600 : 400,
      }}
    >
      {children}
    </button>
  );
}

/**
 * Simple ⇄ Complex keeps the checklist: Simple → Complex writes
 * it into the body as Markdown task lines (a Complex note has no separate
 * checklist); Complex → Simple lifts the task lines back out into the
 * checklist, nesting and ticks intact, and leaves the rest of the text.
 */
function switchKind(fields: NoteFields, kind: NoteKind): Partial<NoteFields> {
  if (kind === fields.kind) return {};
  if (kind === "complex") {
    return { kind, body_md: complexBody(fields), checklist: [] };
  }
  const { items, rest } = tasksFromMarkdown(fields.body_md);
  return { kind, body_md: rest, checklist: [...fields.checklist, ...items] };
}
