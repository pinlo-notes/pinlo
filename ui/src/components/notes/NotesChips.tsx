import { useEffect, useRef, type ReactNode } from "react";

import { NOTE_COLORS } from "../../lib/colors";
import {
  KINDS,
  KIND_LABELS,
  LIBRARIES,
  LIBRARY_LABELS,
  TIDIES,
  TIDY_LABELS,
  type Library,
  type SidebarCounts,
} from "../../lib/notesView";
import { useNotes } from "../../store/notes";
import { useTags } from "../../store/tags";
import type { Note, Tag } from "../../types";
import { CloseIcon, FilterIcon } from "../overlay/icons";
import NoteDetails, { type NoteDetailsActions } from "./NoteDetails";

/**
 * The sidebar in a narrow window: a row of chips, each with
 * its count. Measured off `References/YourNotes/narrow-wheel-rest-*.png`
 * (image px ÷ 2): 30 tall, round, 6 apart; the chosen one drawn as the shell
 * inside out (the toast's colours). A row that does not fit scrolls sideways.
 *
 * Round 3: a **Filter** chip first, which opens a sheet with
 * everything the wide sidebar has (and says how many filters are on); the
 * Desktop chip moved into that sheet beside Archived, to make room for it.
 */
export const CHIP_HEIGHT = 30;

const CHIPS: readonly [Library, string][] = [
  ["all", "All"],
  ["pinned", "Pinned"],
  ["reminder", "Reminders"],
  ["trash", "Trash"],
];

export default function NotesChips({
  counts,
  filterCount,
  onFilter,
}: {
  counts: SidebarCounts;
  /** Filters on beyond the library, for the Filter chip's badge. */
  filterCount: number;
  onFilter: () => void;
}) {
  const library = useNotes((s) => s.library);
  const setLibrary = useNotes((s) => s.setLibrary);

  return (
    <nav aria-label="Notes views" data-notes-chips className="flex shrink-0 overflow-x-auto" style={{ gap: 6, marginTop: 14, scrollbarWidth: "none" }}>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={onFilter}
        className="flex shrink-0 items-center whitespace-nowrap rounded-full border border-[var(--color-ink)] font-semibold hover:bg-[var(--color-surface-overlay)]"
        style={{ height: CHIP_HEIGHT, padding: "0 11px", gap: 6, fontSize: 14 }}
      >
        <FilterIcon size={14} />
        Filter
        {filterCount > 0 && (
          <span
            aria-label={`${filterCount} on`}
            className="inline-flex items-center justify-center rounded-full bg-[var(--color-toast)] text-[var(--color-toast-ink)]"
            style={{ minWidth: 18, height: 18, padding: "0 5px", fontSize: 12 }}
          >
            {filterCount}
          </span>
        )}
      </button>
      {CHIPS.map(([key, label]) => {
        const active = library === key;
        return (
          <button
            key={key}
            type="button"
            aria-current={active ? "true" : undefined}
            onClick={() => setLibrary(key)}
            className={`flex shrink-0 items-center whitespace-nowrap rounded-full border transition-colors ${
              active
                ? "border-transparent bg-[var(--color-toast)] text-[var(--color-toast-ink)]"
                : "border-[var(--color-home-panel-line)] hover:bg-[var(--color-surface-overlay)]"
            }`}
            style={{ height: CHIP_HEIGHT, padding: "0 10px", gap: 4, fontSize: 14, fontWeight: 400 }}
          >
            {label}
            <span className={`tabular-nums ${active ? "" : "text-[var(--color-ink-muted)]"}`}>{counts.library[key]}</span>
          </button>
        );
      })}
    </nav>
  );
}

/** A sheet from the bottom of a narrow window: the scrim, a handle, a title and ×. Esc or a click outside closes it. */
function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    panel.current?.focus();
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    }
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onClose]);
  return (
    <div
      data-notes-sheet
      className="fixed inset-0 z-40 flex flex-col justify-end"
      style={{ background: "rgb(0 0 0 / 0.38)" }}
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className="flex flex-col overflow-hidden border border-b-0 border-[var(--color-overlay-line)] bg-[var(--color-surface-raised)] outline-none motion-safe:animate-[pinlo-rise-in_var(--duration-base)_var(--ease-out)]"
        style={{ maxHeight: "86%", borderRadius: "18px 18px 0 0", boxShadow: "0 -20px 50px -20px rgb(0 0 0 / 0.6)" }}
      >
        <div aria-hidden="true" className="mx-auto shrink-0 rounded-full bg-[var(--color-home-panel-line)]" style={{ width: 40, height: 4, margin: "10px auto 6px" }} />
        <div className="flex shrink-0 items-center justify-between" style={{ padding: "0 18px 6px" }}>
          <h2 style={{ fontFamily: "var(--font-display)", fontSize: 20 }}>{title}</h2>
          <button type="button" aria-label="Close" onClick={onClose} className="flex size-8 items-center justify-center rounded-md hover:bg-[var(--color-surface-overlay)]">
            <CloseIcon size={18} />
          </button>
        </div>
        <div className="min-h-0 overflow-y-auto" style={{ padding: "4px 18px 18px", scrollbarWidth: "thin" }}>
          {children}
        </div>
      </div>
    </div>
  );
}

/**
 * The narrow window's Filter sheet: Library (with On the desktop
 * and Archived), Kind, Tidy up, Tags, Apps · Colours — each a pill that
 * applies at once — then Clear all and "Show N notes".
 */
export function FilterSheet({
  counts,
  desktop,
  shown,
  onClose,
}: {
  counts: SidebarCounts;
  desktop: boolean;
  /** How many notes the filters let through now. */
  shown: number;
  onClose: () => void;
}) {
  const state = useNotes();
  const tags = useTags((s) => s.tags);

  const pill = (label: string, count: number | undefined, on: boolean, onClick: () => void, key = label, swatch?: string) => (
    <button
      key={key}
      type="button"
      aria-pressed={on}
      onClick={onClick}
      title={swatch ? label : undefined}
      aria-label={swatch ? label : undefined}
      className={`inline-flex shrink-0 items-center rounded-full transition-colors ${
        on ? "bg-[var(--color-toast)] text-[var(--color-toast-ink)]" : "border border-[var(--color-home-panel-line)] hover:bg-[var(--color-surface-overlay)]"
      }`}
      style={swatch ? { width: 28, height: 28, background: swatch, boxShadow: on ? "0 0 0 2px var(--color-surface-raised), 0 0 0 3.5px var(--color-ink)" : undefined } : { height: 30, padding: "0 11px", gap: 5, fontSize: 14 }}
    >
      {!swatch && label}
      {!swatch && count !== undefined && <span className={on ? "" : "text-[var(--color-ink-muted)]"}>{count}</span>}
    </button>
  );

  const group = (label: string, children: ReactNode) => (
    <div role="group" aria-label={label} style={{ marginTop: 14 }}>
      <h3 className="uppercase text-[var(--color-ink-muted)]" style={{ fontSize: 11.5, letterSpacing: "0.14em", fontWeight: 600, marginBottom: 8 }}>
        {label}
      </h3>
      <div className="flex flex-wrap" style={{ gap: 7 }}>
        {children}
      </div>
    </div>
  );

  return (
    <Sheet title="Filter" onClose={onClose}>
      {group(
        "Library",
        LIBRARIES.filter((key) => desktop || key !== "desktop").map((key) =>
          pill(LIBRARY_LABELS[key], counts.library[key], state.library === key, () => state.setLibrary(key), `lib-${key}`),
        ),
      )}
      {group(
        "Kind",
        KINDS.map((key) => pill(KIND_LABELS[key], counts.kinds[key], state.kind === key, () => state.setKind(state.kind === key ? null : key), `kind-${key}`)),
      )}
      {group(
        "Tidy up",
        TIDIES.map((key) => pill(TIDY_LABELS[key], counts.tidy[key], state.tidy === key, () => state.setTidy(state.tidy === key ? null : key), `tidy-${key}`)),
      )}
      {tags.length > 0 &&
        group(
          "Tags",
          tags.map((tag: Tag) => pill(`#${tag.name}`, counts.tags[tag.id] ?? 0, state.tagId === tag.id, () => state.setTagId(state.tagId === tag.id ? null : tag.id), `tag-${tag.id}`)),
        )}
      {group(desktop ? "Apps · Colours" : "Colours", [
        ...(desktop
          ? counts.apps.map((app) => pill(app.label, app.count, state.attached === app.target, () => state.setAttached(state.attached === app.target ? null : app.target), `app-${app.target}`))
          : []),
        ...NOTE_COLORS.map((paper) => {
          const on = state.color !== null && state.color.toLowerCase() === paper.value.toLowerCase();
          return pill(paper.name, undefined, on, () => state.setColor(on ? null : paper.value), `color-${paper.value}`, paper.value);
        }),
      ])}
      <div className="flex" style={{ gap: 10, marginTop: 20 }}>
        <button
          type="button"
          onClick={state.clearFilter}
          className="flex flex-1 items-center justify-center rounded-[10px] border border-[var(--color-home-panel-line)] hover:bg-[var(--color-surface-overlay)]"
          style={{ height: 40, fontSize: 15 }}
        >
          Clear all
        </button>
        <button
          type="button"
          onClick={onClose}
          className="flex items-center justify-center rounded-[10px] bg-[var(--color-home-button)] font-semibold text-[var(--color-home-button-ink)] hover:brightness-105"
          style={{ flex: 2, height: 40, fontSize: 15 }}
        >
          Show {shown} {shown === 1 ? "note" : "notes"}
        </button>
      </div>
    </Sheet>
  );
}

/** A note's details as a sheet in a narrow window: ⋯ → Details, or a long press. */
export function DetailsSheet({ note, tags, desktop, actions, onClose }: { note: Note; tags: Tag[]; desktop: boolean; actions: NoteDetailsActions; onClose: () => void }) {
  return (
    <Sheet title="Details" onClose={onClose}>
      <NoteDetails note={note} tags={tags} desktop={desktop} actions={actions} />
    </Sheet>
  );
}
