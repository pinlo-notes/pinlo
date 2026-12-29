import type { DragEvent, MouseEvent, ReactNode } from "react";

import { KIND_LABELS, kindOf, type NoteKindView } from "../../lib/notesView";
import { useOverlay } from "../../store/overlay";
import type { Note, NoteId } from "../../types";
import { ChecklistIcon, ChevronDownIcon, ChevronRightIcon, MarkdownIcon, TextLinesIcon, TickIcon } from "../overlay/icons";

/**
 * Pieces Your Notes' views share: the drawn tick box, a
 * note's kind mark, a section heading that folds, and what a dragged note
 * carries to the sidebar.
 */

/**
 * The drawn tick box: not the browser's own, which drew
 * black squares on the papers in dark. Shown on hover and focus, and always
 * once anything is ticked. Shift-click ticks a range.
 *
 * Ticked, its fill and tick are the theme's (`--color-tick-box`,
 * `--color-tick`), never the paper's ink: papers do not change with the
 * theme, so their ink under a themed tick was dark on dark in the dark theme.
 */
export function TickBox({
  label,
  checked,
  shown,
  onTick,
  onInk,
}: {
  label: string;
  checked: boolean;
  /** Drawn even without hover: something is ticked. */
  shown: boolean;
  onTick: (range: boolean) => void;
  /** On a paper: outlined in the paper's ink rather than the page's. */
  onInk?: string;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={`Select ${label}`}
      tabIndex={-1}
      data-tick
      onClick={(event: MouseEvent) => {
        event.stopPropagation();
        onTick(event.shiftKey);
      }}
      onDoubleClick={(event) => event.stopPropagation()}
      className={`flex shrink-0 items-center justify-center transition-opacity ${
        checked || shown ? "opacity-100" : "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"
      }`}
      style={{
        width: 18,
        height: 18,
        borderRadius: 5,
        border: `1.5px solid ${onInk ?? "var(--color-ink-muted)"}`,
        ...(checked ? { background: "var(--color-tick-box)", color: "var(--color-tick)" } : {}),
      }}
    >
      {checked && <TickIcon size={14} strokeWidth={2.6} />}
    </button>
  );
}

const KIND_ICONS: Record<NoteKindView, (props: { size?: number }) => ReactNode> = {
  simple: TextLinesIcon,
  complex: MarkdownIcon,
  checklist: ChecklistIcon,
};

/** Kind's word for a row: "Simple", "Complex", or a checklist's progress. */
export function kindWords(note: Note, progress: string | null): string {
  const kind = kindOf(note);
  if (kind === "checklist") return progress ?? KIND_LABELS.checklist;
  return kind === "complex" ? "Complex" : "Simple";
}

/** A note's kind mark: its icon, and the word unless `iconOnly`. */
export function KindMark({ note, progress, size = 15, iconOnly = false }: { note: Note; progress: string | null; size?: number; iconOnly?: boolean }) {
  const Icon = KIND_ICONS[kindOf(note)];
  const words = kindWords(note, progress);
  return (
    <span className="flex min-w-0 items-center" style={{ gap: 6 }} title={iconOnly ? words : undefined}>
      <span aria-hidden="true" className="flex shrink-0">
        <Icon size={size} />
      </span>
      {iconOnly ? <span className="sr-only">{words}</span> : <span className="truncate">{words}</span>}
    </span>
  );
}

/**
 * A section's heading: "PINNED · 4", with the arrow that folds the section.
 *  The whole heading is the button; a folded section keeps it.
 */
export function SectionHeading({
  label,
  count,
  folded,
  onToggle,
  children,
}: {
  label: string;
  count: number;
  folded: boolean;
  onToggle: () => void;
  /** More on the heading's right (the wheel's counter). */
  children?: ReactNode;
}) {
  return (
    // 20 tall with 10 under it, as F1.5 drew the section label: the cards land where drawn.
    <div className="flex items-center justify-between" style={{ marginBottom: folded ? 0 : 10, minHeight: 20 }}>
      <h2 className="m-0">
        <button
          type="button"
          aria-expanded={!folded}
          onClick={onToggle}
          className="flex items-center uppercase text-[var(--color-ink-muted)] hover:text-[var(--color-ink)]"
          style={{ fontSize: 12, letterSpacing: "0.14em", fontWeight: 600, height: 20, gap: 6 }}
        >
          {folded ? <ChevronRightIcon size={14} /> : <ChevronDownIcon size={14} />}
          <span>{label}</span>
          <span aria-hidden="true">·</span>
          <span>{count}</span>
        </button>
      </h2>
      {!folded && children}
    </div>
  );
}

/** The drag payload's type: the ids of the notes dragged to the sidebar. */
export const NOTES_DRAG_TYPE = "application/x-pinlo-notes";

/** The notes a drag carries: every ticked note when the dragged one is ticked, else just it. */
export function dragIds(id: NoteId, selected: readonly NoteId[]): NoteId[] {
  return selected.includes(id) ? [...selected] : [id];
}

/** Starts a drag of notes: their ids, and words for anything else the pointer passes. */
export function startNotesDrag(event: DragEvent, ids: readonly NoteId[], words: string): void {
  // A synthetic drag (tests, some automation) may come without a dataTransfer.
  if (!event.dataTransfer) return;
  event.dataTransfer.setData(NOTES_DRAG_TYPE, JSON.stringify(ids));
  event.dataTransfer.setData("text/plain", words);
  event.dataTransfer.effectAllowed = "move";
}

/** The ids a drop carries, or none when it is not a drag of notes. */
export function droppedIds(event: DragEvent): NoteId[] {
  try {
    const parsed: unknown = JSON.parse(event.dataTransfer.getData(NOTES_DRAG_TYPE) || "[]");
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

/** Whether a drag over a target is a drag of notes (data is not readable until the drop). */
export function isNotesDrag(event: DragEvent): boolean {
  return [...event.dataTransfer.types].includes(NOTES_DRAG_TYPE);
}

/**
 * The element that takes a note's keys carries `data-note-focus` with the
 * note's id: a table row, or a card's open button.
 */
export function noteFocusTarget(id?: NoteId | null): HTMLElement | null {
  if (id) {
    const own = document.querySelector<HTMLElement>(`[data-note-focus="${id}"]`);
    if (own) return own;
  }
  return null;
}

/** The first note shown that can take the keys. */
export function firstNoteTarget(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[data-note-focus]");
}

/**
 * Gives a note the keys back once a View, a form, a menu or the details
 * panel has closed: their focus went with them, onto the page
 * itself, where no note key works. Waits for the close to be drawn, and
 * leaves the focus alone if something else has taken it meanwhile.
 */
export function focusNoteSoon(id: NoteId | null | undefined): void {
  setTimeout(() => {
    if (useOverlay.getState().mode !== "none") return;
    const active = document.activeElement;
    if (active && active !== document.body && active.isConnected) return;
    noteFocusTarget(id)?.focus();
  }, 0);
}
