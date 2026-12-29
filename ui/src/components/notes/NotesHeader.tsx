import { useEffect, useRef, type ReactNode } from "react";

import { isTypingTarget } from "../../lib/keyboard";
import {
  GROUP_LABELS,
  SORT_FIELDS,
  flipSort,
  layoutAt,
  sortField,
  sortForField,
  type FilterChip,
  type Grouping,
  type Layout,
  type SortField,
} from "../../lib/notesView";
import { useNotes } from "../../store/notes";
import { useOverlay } from "../../store/overlay";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CardsIcon,
  ChevronDownIcon,
  CloseIcon,
  CompactIcon,
  ListBulletIcon,
  PlusIcon,
  SearchIcon,
} from "../overlay/icons";
import { addNote } from "./NotesSidebar";
import { firstNoteTarget } from "./parts";
import ShortcutHint, { useFocusWithin } from "../ShortcutHint";

/**
 * Your Notes' header and toolbar, measured off
 * `References/YourNotes/wide-all-notes-*.webp` at 1440 wide (image px ÷
 * 1.389): "Your Notes" 30px with a 2px rule under "Your", "14 notes" beside
 * it, a 381 × 40 search box at the right; then a 35-tall toolbar 19 below.
 *
 * Round 3: every filter that is on is a chip under the
 * search with Clear all; Sort has a direction and a Next reminder
 * order; the view switch has three (Cards, Compact, List wide;
 * Stack, Compact, List narrow); the inspector has a
 * toggle. Select and Hide desktop notes left the toolbar,
 *  so it keeps one line at 1000 wide.
 *
 * Narrow: "+ New" beside the title and the search a line of
 * its own; once the notes scroll, the title shrinks to a line.
 */
export const SEARCH_WIDTH = 381;
export const CONTROL_HEIGHT = 35;
export const NARROW_CONTROL_HEIGHT = 32;

export function NotesHeader({ total, narrow = false, compact = false }: { total: number; narrow?: boolean; compact?: boolean }) {
  if (!narrow) return <WideHeader total={total} />;
  return (
    <>
      <header className="flex items-center justify-between" style={{ gap: 16, height: compact ? 32 : 38 }}>
        {compact ? (
          <p className="flex min-w-0 items-baseline" style={{ gap: 8 }}>
            <span style={{ fontFamily: "var(--font-display)", fontSize: 20 }}>Your Notes</span>
            <span className="text-[var(--color-ink-muted)]" style={{ fontSize: 13 }}>
              {total}
            </span>
          </p>
        ) : (
          <Title total={total} />
        )}
        {/* Starts a Simple note, as the wide New note does; no ▾ here. */}
        <button
          type="button"
          aria-label="New note"
          aria-keyshortcuts="N"
          title="New note (N)"
          onClick={() => addNote("simple")}
          className="flex shrink-0 items-center bg-[var(--color-home-button)] text-[var(--color-home-button-ink)] transition hover:brightness-105"
          style={{
            height: compact ? 32 : 38,
            borderRadius: compact ? 9 : 10,
            padding: compact ? "0 10px" : "0 10px 0 9px",
            gap: compact ? 6 : 8,
            fontSize: compact ? 14 : 16,
            fontWeight: 600,
            boxShadow: "0 6px 16px -10px rgb(0 0 0 / 0.5)",
          }}
        >
          <PlusIcon size={compact ? 15 : 17} />
          New
        </button>
      </header>
      <div style={{ marginTop: compact ? 8 : 16 }}>
        <SearchBox height={compact ? 34 : 38} />
      </div>
    </>
  );
}

function Title({ total }: { total: number }) {
  return (
    <div className="flex min-w-0 shrink-0 items-baseline" style={{ gap: 18 }}>
      <h1
        className="relative whitespace-nowrap"
        style={{ fontFamily: "var(--font-display)", fontWeight: 400, fontSize: 30, lineHeight: "40px" }}
      >
        <span className="relative">
          Your
          <span
            aria-hidden="true"
            className="absolute left-0 bg-[var(--color-home-underline)]"
            style={{ top: 38, width: "100%", height: 2 }}
          />
        </span>{" "}
        Notes
      </h1>
      <span className="whitespace-nowrap text-[var(--color-ink-muted)]" style={{ fontSize: 14 }}>
        {total} {total === 1 ? "note" : "notes"}
      </span>
    </div>
  );
}

function WideHeader({ total }: { total: number }) {
  return (
    // One line: the search box gives way (to 220) before anything wraps.
    <header className="flex items-center justify-between" style={{ gap: 24, minHeight: 40 }}>
      <Title total={total} />
      <SearchBox height={40} wide />
    </header>
  );
}

function SearchBox({ height, wide = false }: { height: number; wide?: boolean }) {
  const query = useNotes((s) => s.query);
  const selected = useNotes((s) => s.selected);
  const setQuery = useNotes((s) => s.setQuery);
  const clearSelection = useNotes((s) => s.clearSelection);
  const searchRef = useRef<HTMLInputElement>(null);
  const [focused, focusProps] = useFocusWithin();

  // `/` focuses search unless something is already being typed in; Esc
  // clears the ticks first, then an active search.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "/" && !event.defaultPrevented && !isTypingTarget(event.target)) {
        event.preventDefault();
        searchRef.current?.focus();
        return;
      }
      if (event.key === "Escape") {
        // One Esc, one step: an open View or note form takes it
        // (this listener was added first, so it hears the key first).
        if (event.defaultPrevented || useOverlay.getState().mode !== "none") return;
        if (selected.length > 0) clearSelection();
        else if (query.trim() !== "") void setQuery("");
        // An empty search hands the keys back to the notes.
        else if (event.target === searchRef.current) firstNoteTarget()?.focus();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selected, query, clearSelection, setQuery]);

  return (
    <label
      {...focusProps}
      title="Search notes (/)"
      className="relative flex items-center border border-[var(--color-home-panel-line)] bg-[var(--color-surface)] focus-within:border-[var(--color-ink-muted)]"
      style={{
        ...(wide ? { flex: `0 1 ${SEARCH_WIDTH}px`, minWidth: 220 } : {}),
        height,
        borderRadius: 10,
        padding: "0 7px 0 15px",
        gap: 10,
      }}
    >
      <SearchIcon size={17} className="shrink-0 text-[var(--color-ink-muted)]" />
      <input
        ref={searchRef}
        value={query}
        onChange={(event) => void setQuery(event.target.value)}
        onKeyDown={(event) => {
          // ↓ goes on to the first note shown.
          if (event.key !== "ArrowDown") return;
          const note = firstNoteTarget();
          if (!note) return;
          event.preventDefault();
          note.focus();
        }}
        placeholder="Titles, text, checklists, tags"
        aria-label="Search notes"
        type="search"
        className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-[var(--color-ink-muted)]"
        style={{ fontSize: 15 }}
      />
      <kbd
        aria-hidden="true"
        className="flex shrink-0 items-center justify-center rounded-md border border-[var(--color-home-panel-line)] text-[var(--color-ink-muted)]"
        style={{ width: 25, height: 25, fontSize: 12, fontFamily: "var(--font-body)" }}
      >
        /
      </kbd>
      {/*
       * The corner hint, just under the box's right end, in the
       * gap above the toolbar. Only on the wide header, which has that gap.
       */}
      {wide && (
        <ShortcutHint show={focused} keys={["↓ to notes", "Esc to clear"]} className="absolute" style={{ right: 2, top: "calc(100% + 2px)" }} />
      )}
    </label>
  );
}

/** The filters that are on, as chips with ×, and Clear all. */
export function FilterChips({ chips, narrow = false }: { chips: FilterChip[]; narrow?: boolean }) {
  const clearFilterKey = useNotes((s) => s.clearFilterKey);
  const clearFilter = useNotes((s) => s.clearFilter);
  if (chips.length === 0) return null;
  return (
    <div role="group" aria-label="Filters on" data-filter-chips className="flex flex-wrap items-center" style={{ gap: narrow ? 6 : 8 }}>
      {chips.map((chip) => (
        <span
          key={chip.key}
          className="inline-flex items-center rounded-full bg-[var(--color-surface-overlay)]"
          style={{ height: narrow ? 26 : 28, padding: narrow ? "0 4px 0 10px" : "0 5px 0 12px", gap: 5, fontSize: narrow ? 13.5 : 14 }}
        >
          {chip.label}
          <button
            type="button"
            aria-label={`Remove the filter ${chip.label}`}
            onClick={() => clearFilterKey(chip.key)}
            className="flex items-center justify-center rounded-full hover:bg-[var(--color-home-panel-line)]"
            style={{ width: 18, height: 18 }}
          >
            <CloseIcon size={12} />
          </button>
        </span>
      ))}
      <button
        type="button"
        onClick={clearFilter}
        className="underline underline-offset-[3px] hover:decoration-2"
        style={{ fontSize: narrow ? 13.5 : 14, marginLeft: 4 }}
      >
        Clear all
      </button>
    </div>
  );
}

export const VIEW_OPTIONS: Record<"wide" | "narrow", readonly [Layout, string, ReactNode][]> = {
  wide: [
    ["grid", "Cards", <CardsIcon key="c" size={16} />],
    ["compact", "Compact", <CompactIcon key="m" size={16} />],
    ["list", "List", <ListBulletIcon key="l" size={16} />],
  ],
  narrow: [
    ["stack", "Stack", <CardsIcon key="s" size={15} />],
    ["compact", "Compact", <CompactIcon key="m" size={15} />],
    ["list", "List", <ListBulletIcon key="l" size={15} />],
  ],
};

/** What the direction button says: the order it shows now. */
function directionWords(field: SortField, first: boolean): string {
  switch (field) {
    case "updated":
    case "created":
      return first ? "Newest first" : "Oldest first";
    case "title":
      return first ? "A to Z" : "Z to A";
    case "reminder":
      return first ? "Soonest first" : "Latest first";
    case "manual":
      return "My order";
  }
}

export function NotesToolbar({
  label,
  count,
  narrow = false,
  desktop = true,
}: {
  label: string;
  count: number;
  /** Narrow: no Group; Stack in place of Cards. */
  narrow?: boolean;
  /** False on the web build: no Group → Attached to. */
  desktop?: boolean;
}) {
  const controlHeight = narrow ? NARROW_CONTROL_HEIGHT : CONTROL_HEIGHT;
  const sort = useNotes((s) => s.sort);
  const group = useNotes((s) => s.group);
  const layout = useNotes((s) => s.layout);
  const setSort = useNotes((s) => s.setSort);
  const setGroup = useNotes((s) => s.setGroup);
  const setLayout = useNotes((s) => s.setLayout);
  const field = sortField(sort);
  const first = SORT_FIELDS.find((option) => option.field === field)?.first === sort;
  const shownLayout = layoutAt(layout, narrow);

  return (
    // The controls are one group: where they do not fit beside the count (the
    // inspector open at 1280), they move together to a line of their own,
    // right-aligned, as F1.5’s toolbar did.
    <div role="toolbar" aria-label="Notes toolbar" className={`flex items-center ${narrow ? "" : "flex-wrap"}`} style={{ gap: narrow ? 8 : "10px 11px" }}>
      {/* Wide, the count is never cut and the controls’ small words give way first; narrow, it shortens. */}
      <p className={`whitespace-nowrap text-[var(--color-ink-muted)] ${narrow ? "min-w-0 flex-1 truncate" : "shrink-0"}`} style={{ fontSize: 15 }}>
        {label} · {count}
      </p>
      {!narrow && <span className="min-w-0 flex-1" />}

      <div data-tools className="ml-auto flex shrink-0 items-center" style={{ gap: narrow ? 8 : 11 }}>
      <Labelled label="Sort" narrow={narrow}>
        <Select
          label="Sort"
          width={narrow ? 128 : 140}
          height={controlHeight}
          value={field}
          options={SORT_FIELDS.map((option) => [option.field, option.label])}
          onChange={(value) => void setSort(sortForField(value as SortField))}
        />
        <button
          type="button"
          aria-label={`Order: ${directionWords(field, first)}`}
          title={directionWords(field, first)}
          disabled={field === "manual"}
          onClick={() => void setSort(flipSort(sort))}
          className="flex shrink-0 items-center justify-center border border-[var(--color-home-panel-line)] bg-[var(--color-surface)] hover:bg-[var(--color-surface-overlay)] disabled:text-[var(--color-ink-muted)] disabled:hover:bg-[var(--color-surface)]"
          style={{ width: controlHeight, height: controlHeight, borderRadius: 8 }}
        >
          {first ? <ArrowDownIcon size={16} /> : <ArrowUpIcon size={16} />}
        </button>
      </Labelled>
      {!narrow && (
        <Labelled label="Group">
          <Select
            label="Group"
            width={124}
            height={controlHeight}
            value={!desktop && group === "attached" ? "none" : group}
            options={(Object.keys(GROUP_LABELS) as Grouping[])
              .filter((key) => desktop || key !== "attached")
              .map((key) => [key, GROUP_LABELS[key]])}
            onChange={(value) => setGroup(value as Grouping)}
          />
        </Labelled>
      )}

      <div
        role="radiogroup"
        aria-label="View"
        className="flex shrink-0 items-center border border-[var(--color-home-panel-line)] bg-[var(--color-surface)]"
        style={{ height: controlHeight, borderRadius: 8, padding: 3, gap: 2 }}
      >
        {VIEW_OPTIONS[narrow ? "narrow" : "wide"].map(([value, name, icon]) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={shownLayout === value}
            aria-label={name}
            title={name}
            onClick={() => setLayout(value)}
            className={`flex h-full items-center justify-center rounded-md transition-colors ${
              shownLayout === value ? "bg-[var(--color-surface-overlay)]" : "text-[var(--color-ink-muted)] hover:text-[var(--color-ink)]"
            }`}
            style={{ width: narrow ? 30 : 34 }}
          >
            {icon}
          </button>
        ))}
      </div>

      </div>
    </div>
  );
}

function Labelled({ label, narrow, children }: { label: string; narrow?: boolean; children: ReactNode }) {
  return (
    <div className="flex shrink-0 items-center" style={{ gap: narrow ? 6 : 8 }}>
      {!narrow && (
        <span aria-hidden="true" className="text-[var(--color-ink-muted)] @max-[720px]:hidden" style={{ fontSize: 14 }}>
          {label}
        </span>
      )}
      {children}
    </div>
  );
}

function Select({
  label,
  width,
  height,
  value,
  options,
  onChange,
}: {
  label: string;
  width: number;
  height: number;
  value: string;
  options: (readonly [string, string])[];
  onChange: (value: string) => void;
}) {
  return (
    <span className="relative flex items-center" style={{ width, height }}>
      <select
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-full w-full cursor-pointer appearance-none border border-[var(--color-home-panel-line)] bg-[var(--color-surface)] text-[var(--color-ink)] outline-none"
        style={{ borderRadius: 8, padding: width < 130 ? "0 26px 0 11px" : "0 30px 0 12px", fontSize: 15 }}
      >
        {options.map(([optionValue, optionLabel]) => (
          <option key={optionValue} value={optionValue}>
            {optionLabel}
          </option>
        ))}
      </select>
      <ChevronDownIcon size={15} className="pointer-events-none absolute text-[var(--color-ink-muted)]" style={{ right: 10 }} />
    </span>
  );
}
