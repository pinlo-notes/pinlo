import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";

import { paperInk, paperVar } from "../lib/colors";
import { cleanTagName, matchTags, orderForPicking, tagAttachment } from "../lib/tags";
import { platform } from "../platform";
import { useNotes } from "../store/notes";
import { useTags } from "../store/tags";
import type { NoteId, Tag, TagId } from "../types";
import TagEditor from "./overlay/TagEditor";
import { AppIcon, CheckIcon, CloseIcon, PlusIcon, SearchIcon } from "./overlay/icons";

/**
 * Either an existing note's tags, read and written straight away (`noteId`),
 * or a draft's (`value` / `onChange`: New note, applied when it is saved).
 * `compact` keeps the chips on one line (the Simple form's strip): what does
 * not fit folds into a "+N" chip that opens the list.
 */
type NoteTagPickerProps = (
  | { noteId: NoteId; value?: undefined; onChange?: undefined }
  | { noteId?: undefined; value: TagId[]; onChange: (ids: TagId[]) => void }
) & { heading?: boolean; compact?: boolean };

/** Rows shown before the list scrolls ("a scroll after about 8 rows"). */
const VISIBLE_ROWS = 8;
const ROW = 34;
const POP_WIDTH = 300;

const scaled = (n: number) => `calc(${n}px * var(--k, 1))`;
/** A row never shrinks below what its 13 px text needs, however small the overlay is drawn. */
const rowHeight = `max(30px, ${scaled(ROW)})`;

/**
 * The tag selector: the note's own tags as chips,
 * each with × (an attachment tag with its app's icon), then **+ Tag**, which
 * opens a popover — a search field, every tag as a row with a tick (the
 * ticked ones first, then A–Z; attachment tags marked with their app), a
 * scroll after ~8 rows, and at its foot **New tag…** or **Create "…"**,
 * which opens the tag editor with the name typed so far (F1.6's editor; what
 * it saves goes onto the note).
 *
 * Keys in the search field: ↑ / ↓ move, Enter ticks or unticks and keeps the
 * list open, Esc closes the list only, Backspace in an empty search takes
 * off the last chip. Each key it handles is stopped here, so the form's own
 * window listeners (Esc closes, Ctrl+Enter saves) and the board's never see it.
 *
 * The popover is portalled to the body and placed against + Tag (above it
 * when there is no room below), so no form grows or clips while it is open.
 *
 * Loaded and saved directly through the platform rather than through
 * `useNotes` — tags live in their own table (`note_tags`), not on the `Note`
 * object the notes store carries. Your Notes' tag links are refreshed after
 * each write, so its chips and counts follow.
 */
export default function NoteTagPicker({ noteId, value, onChange, heading = true, compact = false }: NoteTagPickerProps) {
  const tags = useTags((state) => state.tags);
  const [stored, setStored] = useState<TagId[]>([]);
  const [storedLoaded, setStoredLoaded] = useState(false);
  const draft = noteId === undefined;
  const selected = draft ? (value ?? []) : stored;
  const loaded = draft || storedLoaded;
  const [open, setOpen] = useState(false);
  const [making, setMaking] = useState<string | null>(null);
  const addRef = useRef<HTMLButtonElement>(null);

  // The parent `NoteEditor` is mounted with `key={note.id}` (same reason as
  // its draft state), so a note switch remounts this component too and
  // `loaded` already starts false — nothing to reset here.
  useEffect(() => {
    if (noteId === undefined) return;
    let cancelled = false;
    void (async () => {
      const host = await platform();
      const current = await host.tagsForNote(noteId);
      if (cancelled) return;
      setStored(current.map((tag) => tag.id));
      setStoredLoaded(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [noteId]);

  async function write(next: TagId[]) {
    if (noteId === undefined) {
      onChange?.(next);
      return;
    }
    setStored(next);
    const host = await platform();
    await host.setNoteTags(noteId, next);
    await useNotes.getState().refreshNoteTags();
  }

  function toggle(tagId: TagId) {
    void write(selected.includes(tagId) ? selected.filter((id) => id !== tagId) : [...selected, tagId]);
  }

  function addNew(tag: Tag) {
    void write([...new Set([...selected, tag.id])]);
  }

  // The chips, A–Z; an id with no tag behind it (deleted elsewhere) is skipped.
  const chips = orderForPicking(
    tags.filter((tag) => selected.includes(tag.id)),
    new Set(),
  );

  const rowRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const shown = useFold(rowRef, measureRef, compact, chips.length);

  function removeLast() {
    const last = chips[chips.length - 1];
    if (last) toggle(last.id);
  }

  return (
    <div className="flex w-full min-w-0 flex-col gap-1.5">
      {heading && (
        <span className="text-xs font-medium tracking-wide text-[var(--color-ink-muted)] uppercase">
          Tags
        </span>
      )}
      <div
        ref={rowRef}
        aria-label="Note tags"
        className={`relative flex min-w-0 items-center gap-1.5 ${compact ? "flex-nowrap overflow-hidden" : "flex-wrap"}`}
      >
        {chips.slice(0, shown).map((tag) => (
          <TagChip key={tag.id} tag={tag} disabled={!loaded} onRemove={() => toggle(tag.id)} />
        ))}
        {shown < chips.length && (
          <button
            type="button"
            onClick={() => setOpen(true)}
            disabled={!loaded}
            aria-label={`${chips.length - shown} more tags`}
            className="shrink-0 rounded-full border border-[var(--color-overlay-line)] px-2 py-0.5 text-xs text-[var(--color-ink-muted)] hover:text-[var(--color-home-greeting)]"
          >
            +{chips.length - shown}
          </button>
        )}
        <button
          ref={addRef}
          type="button"
          onClick={() => setOpen((was) => !was)}
          disabled={!loaded}
          aria-haspopup="dialog"
          aria-expanded={open}
          className="flex shrink-0 items-center gap-1 rounded-full border border-dashed border-[var(--color-overlay-line)] px-2 py-0.5 text-xs text-[var(--color-ink-muted)] hover:text-[var(--color-home-greeting)] disabled:opacity-50"
        >
          <PlusIcon size={12} />
          Tag
        </button>
        {compact && (
          // What the fold measures: every chip and a "+99", laid out on one
          // line but never seen.
          <div ref={measureRef} aria-hidden="true" className="pointer-events-none invisible absolute top-0 left-0 flex gap-1.5 whitespace-nowrap">
            {chips.map((tag) => (
              <TagChip key={tag.id} tag={tag} disabled onRemove={() => undefined} />
            ))}
            <span className="rounded-full border px-2 py-0.5 text-xs" data-more>
              +99
            </span>
          </div>
        )}
      </div>
      {open && (
        <TagPopover
          anchor={addRef}
          tags={tags}
          selected={selected}
          onToggle={toggle}
          onRemoveLast={removeLast}
          onCreate={(name) => {
            setOpen(false);
            setMaking(name);
          }}
          onClose={(refocus) => {
            setOpen(false);
            if (refocus) addRef.current?.focus();
          }}
        />
      )}
      {making !== null && (
        <TagEditor tag={null} initialName={making} onClose={() => setMaking(null)} onSaved={addNew} />
      )}
    </div>
  );
}

/** One of the note's tags: its colour, its app's icon for an attachment tag, and ×. */
function TagChip({ tag, disabled, onRemove }: { tag: Tag; disabled: boolean; onRemove: () => void }) {
  const app = tagAttachment(tag);
  return (
    <span
      data-tag-chip
      title={app ? `Floats with ${app.label || app.target}` : undefined}
      style={{ backgroundColor: paperVar(tag.color), borderColor: paperVar(tag.color), color: paperInk(tag.color) }}
      className="flex max-w-[12rem] shrink-0 items-center gap-1 rounded-full border py-0.5 pr-1 pl-2 text-xs"
    >
      {app && (
        <span aria-hidden="true" className="flex">
          <AppIcon size={12} />
        </span>
      )}
      <span className="truncate">{tag.name}</span>
      <button
        type="button"
        onClick={onRemove}
        disabled={disabled}
        aria-label={`Remove #${tag.name}`}
        className="flex shrink-0 rounded-full opacity-70 hover:opacity-100 disabled:opacity-50"
      >
        <CloseIcon size={12} />
      </button>
    </span>
  );
}

/**
 * How many chips fit on one line beside + Tag (and a "+N" when some do
 * not). Without `compact`, or before anything has a width (jsdom), all of them.
 */
function useFold(
  rowRef: React.RefObject<HTMLDivElement | null>,
  measureRef: React.RefObject<HTMLDivElement | null>,
  compact: boolean,
  total: number,
): number {
  const [count, setCount] = useState(total);

  useLayoutEffect(() => {
    if (!compact) return;
    const row = rowRef.current;
    const measure = measureRef.current;
    if (!row || !measure) return;
    function fit() {
      if (!row || !measure) return;
      const width = row.clientWidth;
      const widths = [...measure.querySelectorAll<HTMLElement>("[data-tag-chip]")].map((el) => el.offsetWidth);
      if (width === 0 || widths.every((w) => w === 0)) {
        setCount(total);
        return;
      }
      const gap = parseFloat(getComputedStyle(row).columnGap) || 0;
      const add = row.querySelector<HTMLElement>("[aria-haspopup]")?.offsetWidth ?? 0;
      const more = measure.querySelector<HTMLElement>("[data-more]")?.offsetWidth ?? 0;
      const room = width - add - gap;
      let used = 0;
      let fits = 0;
      for (let i = 0; i < widths.length; i++) {
        const next = used + widths[i]! + gap;
        const rest = widths.length - (i + 1);
        if (next + (rest > 0 ? more + gap : 0) > room) break;
        used = next;
        fits = i + 1;
      }
      setCount(fits);
    }
    fit();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(fit);
    observer.observe(row);
    return () => observer.disconnect();
  }, [rowRef, measureRef, compact, total]);

  return compact ? Math.min(count, total) : total;
}

/**
 * Where the list goes against + Tag (`anchor`, in window px): under it when
 * `height` fits there, over it when it fits there instead, and otherwise on
 * the larger side with `max` as its height (its list scrolls).
 */
export function placePopover(
  anchor: { top: number; bottom: number },
  height: number,
  windowHeight: number,
): { top: number; max: number | null } {
  const gap = 6;
  const margin = 8;
  const below = windowHeight - anchor.bottom - gap - margin;
  const above = anchor.top - gap - margin;
  if (height <= below) return { top: anchor.bottom + gap, max: null };
  if (height <= above) return { top: anchor.top - gap - height, max: null };
  if (below >= above) return { top: anchor.bottom + gap, max: Math.max(below, 0) };
  return { top: margin, max: Math.max(above, 0) };
}

interface TagPopoverProps {
  anchor: React.RefObject<HTMLElement | null>;
  tags: Tag[];
  selected: TagId[];
  onToggle: (id: TagId) => void;
  onRemoveLast: () => void;
  onCreate: (name: string) => void;
  /** `refocus`: put the focus back on + Tag (Esc), rather than leave it where a click put it. */
  onClose: (refocus: boolean) => void;
}

function TagPopover({ anchor, tags, selected, onToggle, onRemoveLast, onCreate, onClose }: TagPopoverProps) {
  const id = useId();
  const popRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [place, setPlace] = useState<{ top: number; left: number; k: string; max: number | null } | null>(null);
  // Ticked first, as it was when the list opened: a row never moves under the pointer.
  const [tickedAtOpen] = useState(() => new Set(selected));

  const rows = matchTags(orderForPicking(tags, tickedAtOpen), query);
  const cleaned = cleanTagName(query);
  const exact = tags.some((tag) => tag.name.trim().toLowerCase() === cleaned.toLowerCase());
  const createLabel = cleaned === "" ? "New tag…" : exact ? null : `Create "#${cleaned}"…`;
  const total = rows.length + (createLabel ? 1 : 0);
  const current = Math.min(active, Math.max(total - 1, 0));
  const optionId = (index: number) => `${id}-opt-${index}`;

  // Focused once placed: the list is hidden until then, and a hidden field takes no focus.
  const placed = place !== null;
  useEffect(() => {
    if (placed) inputRef.current?.focus();
  }, [placed]);

  // Placed against + Tag: under it, or over it when there is no room below;
  // kept inside the window. Where neither side has room (a short window),
  // it takes the larger side and its list scrolls.
  // `--k` comes along so the overlay's scale holds.
  useLayoutEffect(() => {
    function locate() {
      const button = anchor.current;
      const pop = popRef.current;
      if (!button || !pop) return;
      const rect = button.getBoundingClientRect();
      const k = getComputedStyle(button).getPropertyValue("--k").trim() || "1";
      // The height it wants, measured apart from any cap it is under now: the
      // list's own content, at most its ~8 rows, plus the search and the
      // create row. Measuring the capped box instead flips between capped
      // and not on every render (found live: the window went blank).
      const scroller = pop.querySelector<HTMLElement>("[data-tag-scroll]");
      const rows = scroller ? Math.min(scroller.scrollHeight, parseFloat(getComputedStyle(scroller).maxHeight) || Infinity) : 0;
      const natural = pop.offsetHeight - (scroller?.offsetHeight ?? 0) + rows;
      const { top, max } = placePopover(rect, natural, window.innerHeight);
      const left = Math.min(Math.max(8, rect.left), Math.max(8, window.innerWidth - pop.offsetWidth - 8));
      setPlace((was) =>
        was && was.top === top && was.left === left && was.k === k && was.max === max ? was : { top, left, k, max },
      );
    }
    locate();
    window.addEventListener("resize", locate);
    window.addEventListener("scroll", locate, true);
    return () => {
      window.removeEventListener("resize", locate);
      window.removeEventListener("scroll", locate, true);
    };
  });

  // A press anywhere but the list or + Tag closes it.
  useEffect(() => {
    function onPointerDown(event: PointerEvent) {
      const target = event.target as Node;
      if (popRef.current?.contains(target) || anchor.current?.contains(target)) return;
      onClose(false);
    }
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => window.removeEventListener("pointerdown", onPointerDown, true);
  }, [anchor, onClose]);

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${current}"]`)?.scrollIntoView?.({ block: "nearest" });
  }, [current]);

  function choose(index: number) {
    const tag = rows[index];
    if (tag) onToggle(tag.id);
    else if (createLabel) onCreate(cleaned);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    const plain = !event.ctrlKey && !event.metaKey && !event.altKey;
    let handled = true;
    if (event.key === "ArrowDown") setActive(Math.min(current + 1, total - 1));
    else if (event.key === "ArrowUp") setActive(Math.max(current - 1, 0));
    else if (event.key === "Enter" && plain) {
      if (total > 0) choose(current);
    } else if (event.key === "Escape") onClose(true);
    else if (event.key === "Backspace" && query === "") onRemoveLast();
    else handled = false;
    if (!handled) return;
    // Not for the form (Esc closes it, Ctrl+Enter saves) nor the board.
    event.preventDefault();
    event.stopPropagation();
  }

  const style = {
    top: place?.top ?? 0,
    left: place?.left ?? 0,
    width: `max(260px, ${scaled(POP_WIDTH)})`,
    visibility: place ? "visible" : "hidden",
    maxHeight: place?.max ?? undefined,
    ["--k" as string]: place?.k ?? "1",
  } as CSSProperties;

  return createPortal(
    <div
      ref={popRef}
      role="dialog"
      aria-label="Choose tags"
      data-tag-popover
      className="pinlo-tag-pop fixed z-[60] flex flex-col overflow-hidden border border-[var(--color-overlay-line)] bg-[var(--color-overlay-panel)] text-[var(--color-home-greeting)]"
      style={{
        ...style,
        maxWidth: "calc(100vw - 16px)",
        borderRadius: scaled(12),
        boxShadow: "0 18px 44px rgb(0 0 0 / 0.32)",
        fontFamily: "var(--font-body)",
        fontSize: `max(13px, ${scaled(14)})`,
      }}
    >
      <label
        className="flex shrink-0 items-center border-b border-[var(--color-overlay-line)] text-[var(--color-ink-muted)]"
        style={{ height: `max(36px, ${scaled(42)})`, padding: `0 ${scaled(12)}`, gap: scaled(8) }}
      >
        <SearchIcon size={16} />
        <input
          ref={inputRef}
          role="combobox"
          aria-expanded="true"
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-activedescendant={total > 0 ? optionId(current) : undefined}
          aria-label="Find or create a tag"
          placeholder="Find or create a tag"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
          className="min-w-0 flex-1 bg-transparent text-[var(--color-home-greeting)] outline-none placeholder:text-[var(--color-ink-muted)]"
        />
      </label>
      <div ref={listRef} id={`${id}-list`} role="listbox" aria-multiselectable="true" aria-label="Tags" className="flex min-h-0 flex-col">
        <div data-tag-scroll className="min-h-0 overflow-y-auto" style={{ maxHeight: `calc(${VISIBLE_ROWS} * ${rowHeight} + 8px)`, padding: "4px 0" }}>
          {rows.length === 0 && (
            <p className="text-[var(--color-ink-muted)]" style={{ padding: `${scaled(8)} ${scaled(14)}` }}>
              {tags.length === 0 ? "No tags yet." : "No tag matches."}
            </p>
          )}
          {rows.map((tag, index) => {
            const ticked = selected.includes(tag.id);
            const app = tagAttachment(tag);
            return (
              <div
                key={tag.id}
                id={optionId(index)}
                data-index={index}
                role="option"
                aria-selected={ticked}
                title={app ? `Floats with ${app.label || app.target}` : undefined}
                onMouseDown={(event) => event.preventDefault()}
                onMouseMove={() => current !== index && setActive(index)}
                onClick={() => {
                  setActive(index);
                  onToggle(tag.id);
                }}
                className={`flex cursor-pointer items-center ${index === current ? "bg-[var(--color-overlay-button)]" : ""}`}
                style={{ height: rowHeight, padding: `0 ${scaled(12)}`, gap: scaled(10) }}
              >
                <span
                  aria-hidden="true"
                  className={`grid shrink-0 place-items-center rounded border ${
                    ticked
                      ? "border-[var(--color-overlay-primary)] bg-[var(--color-overlay-primary)] text-[var(--color-overlay-primary-ink)]"
                      : "border-[var(--color-ink-muted)]"
                  }`}
                  style={{ width: 16, height: 16, borderWidth: 1.5 }}
                >
                  {ticked && <CheckIcon size={12} />}
                </span>
                <span aria-hidden="true" className="shrink-0 rounded-full" style={{ width: 10, height: 10, background: paperVar(tag.color) }} />
                <span className="min-w-0 flex-1 truncate">{tag.name}</span>
                {app && (
                  <span className="flex min-w-0 shrink items-center text-[var(--color-ink-muted)]" style={{ gap: 4, maxWidth: "45%" }}>
                    <AppIcon size={13} className="shrink-0" />
                    <span className="truncate">{app.label || app.target}</span>
                  </span>
                )}
              </div>
            );
          })}
        </div>
        {createLabel && (
          <div
            id={optionId(rows.length)}
            data-index={rows.length}
            role="option"
            aria-selected={false}
            onMouseDown={(event) => event.preventDefault()}
            onMouseMove={() => current !== rows.length && setActive(rows.length)}
            onClick={() => onCreate(cleaned)}
            className={`flex shrink-0 cursor-pointer items-center border-t border-[var(--color-overlay-line)] ${
              current === rows.length ? "bg-[var(--color-overlay-button)]" : ""
            }`}
            style={{ height: rowHeight, padding: `0 ${scaled(12)}`, gap: scaled(10) }}
          >
            <span aria-hidden="true" className="flex shrink-0 justify-center text-[var(--color-ink-muted)]" style={{ width: 16 }}>
              <PlusIcon size={14} />
            </span>
            <span className="min-w-0 flex-1 truncate">{createLabel}</span>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}


