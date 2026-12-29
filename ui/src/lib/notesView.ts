import { complexBody, remaining } from "./checklist";
import { NOTE_COLORS, colorName } from "./colors";
import { countTasks } from "./markdown";
import { plainLine } from "./plainText";
import { isOwnApp } from "./platform";
import { noteApps, sameApp, type NoteApp } from "./tags";
import { textHead } from "./textHead";
import type { BulkAction, Note, NoteId, NoteSort, NoteTag, Tag, TagId } from "../types";

/**
 * Your Notes' filters, counts and groups, as pure functions over the
 * one list the page loads — every note in every state, already in the chosen
 * sort order (`list_notes { state: all }`). Nothing here asks the
 * store; the sidebar's counts are this list counted, not a query per row.
 */

/** The sidebar's library filters, top to bottom. */
export type Library = "all" | "pinned" | "reminder" | "desktop" | "archived" | "trash";

export const LIBRARY_LABELS: Record<Library, string> = {
  all: "All notes",
  pinned: "Pinned",
  reminder: "Reminders",
  desktop: "On the desktop",
  archived: "Archived",
  trash: "Trash",
};

export const LIBRARIES: readonly Library[] = ["all", "pinned", "reminder", "desktop", "archived", "trash"];

/** Group: None draws Pinned / Everything else; the rest regroup the page. */
export type Grouping = "none" | "color" | "attached" | "tag" | "month";

export const GROUP_LABELS: Record<Grouping, string> = {
  none: "None",
  color: "Colour",
  attached: "Attached to",
  tag: "Tag",
  month: "Month",
};

/**
 * The page's sort: the store's own orders, both ways, plus
 * the next reminder, which the page sorts itself (the core has no such order).
 */
export type PageSort = NoteSort | "reminder" | "reminder_desc";

/** What Sort's menu offers: a field, its first direction, and its flip. */
export type SortField = "updated" | "created" | "title" | "reminder" | "manual";

export const SORT_FIELDS: readonly { field: SortField; label: string; first: PageSort; second: PageSort }[] = [
  { field: "updated", label: "Last edited", first: "updated_desc", second: "updated_asc" },
  { field: "created", label: "Created", first: "created_desc", second: "created_asc" },
  { field: "title", label: "Title", first: "title_asc", second: "title_desc" },
  { field: "reminder", label: "Next reminder", first: "reminder", second: "reminder_desc" },
  { field: "manual", label: "My order", first: "manual", second: "manual" },
];

/** One entry per field, in its first direction. */
export const SORT_OPTIONS: readonly { value: PageSort; label: string }[] = SORT_FIELDS.map(({ first, label }) => ({ value: first, label }));

export function isPageSort(value: unknown): value is PageSort {
  return SORT_FIELDS.some((field) => field.first === value || field.second === value);
}

export function sortField(sort: PageSort): SortField {
  return SORT_FIELDS.find((field) => field.first === sort || field.second === sort)?.field ?? "updated";
}

/** The same field the other way round (My order has only one). */
export function flipSort(sort: PageSort): PageSort {
  const field = SORT_FIELDS.find((candidate) => candidate.first === sort || candidate.second === sort);
  if (!field) return sort;
  return field.first === sort ? field.second : field.first;
}

/** Choosing a field from the menu starts it in its first direction. */
export function sortForField(field: SortField): PageSort {
  return SORT_FIELDS.find((candidate) => candidate.field === field)?.first ?? "updated_desc";
}

/** What to ask the store for: a reminder sort reads in edited order and is sorted on the page. */
export function querySort(sort: PageSort): NoteSort {
  return sort === "reminder" || sort === "reminder_desc" ? "updated_desc" : sort;
}

/** Orders by next reminder (soonest first, or latest first); notes without one keep their order, last. */
export function pageSort(notes: readonly Note[], sort: PageSort, due: ReadonlyMap<NoteId, number>): Note[] {
  if (sort !== "reminder" && sort !== "reminder_desc") return [...notes];
  const sign = sort === "reminder" ? 1 : -1;
  const timed = notes.filter((note) => due.has(note.id)).sort((a, b) => sign * ((due.get(a.id) ?? 0) - (due.get(b.id) ?? 0)));
  return [...timed, ...notes.filter((note) => !due.has(note.id))];
}

/**
 * How the notes are shown. Wide: Cards (`grid`), Compact or List; narrow:
 * Stack (the wheel), Compact or List. Cards and Stack
 * are each other's form at the other width.
 */
export type Layout = "grid" | "compact" | "list" | "stack";

export const LAYOUTS: readonly Layout[] = ["grid", "compact", "list", "stack"];

/** What a layout is at a width: wide has no Stack, narrow no Cards. Unset: List wide, Compact narrow. */
export function layoutAt(layout: Layout | null, narrow: boolean): Layout {
  if (layout === null) return narrow ? "compact" : "list";
  if (narrow) return layout === "grid" ? "stack" : layout;
  return layout === "stack" ? "grid" : layout;
}

/** A note's kind as the page tells it: a Simple note with a checklist is a Checklist. */
export type NoteKindView = "simple" | "complex" | "checklist";

/** The Kind filter: a kind, or any note with a picture. */
export type KindFilter = NoteKindView | "pictures";

export const KIND_LABELS: Record<KindFilter, string> = {
  simple: "Simple",
  complex: "Complex",
  checklist: "Checklists",
  pictures: "With pictures",
};

export const KINDS: readonly KindFilter[] = ["simple", "complex", "checklist", "pictures"];

export function kindOf(note: Note): NoteKindView {
  if (note.kind === "complex") return "complex";
  return note.checklist.length > 0 ? "checklist" : "simple";
}

/** Tidy up's smart filters. */
export type Tidy = "untitled" | "empty" | "stale" | "same";

export const TIDY_LABELS: Record<Tidy, string> = {
  untitled: "Untitled",
  empty: "Empty",
  stale: "Unopened 3+ months",
  same: "Same title",
};

export const TIDIES: readonly Tidy[] = ["untitled", "empty", "stale", "same"];

/** "Unopened 3+ months": not opened (or, never opened, not made) in 90 days. */
export const STALE_AFTER_MS = 90 * 24 * 60 * 60 * 1000;

/** Titles (trimmed, any case) that more than one active note carries. */
export function sameTitles(notes: readonly Note[]): Set<string> {
  const seen = new Map<string, number>();
  for (const note of notes) {
    if (!isActive(note)) continue;
    const key = note.title.trim().toLowerCase();
    if (key !== "") seen.set(key, (seen.get(key) ?? 0) + 1);
  }
  return new Set([...seen].filter(([, count]) => count > 1).map(([key]) => key));
}

function hasPictures(note: Note): boolean {
  return (note.images?.length ?? 0) > 0;
}

function inKind(note: Note, kind: KindFilter): boolean {
  return kind === "pictures" ? hasPictures(note) : kindOf(note) === kind;
}

function inTidy(note: Note, tidy: Tidy, context: NotesContext): boolean {
  switch (tidy) {
    case "untitled":
      return note.title.trim() === "";
    case "empty":
      return note.title.trim() === "" && note.body_md.trim() === "" && note.checklist.length === 0 && !hasPictures(note);
    case "stale":
      return (note.opened_at ?? note.created_at) < (context.now ?? Date.now()) - STALE_AFTER_MS;
    case "same":
      return (context.sameTitles ?? new Set<string>()).has(note.title.trim().toLowerCase());
  }
}

/** The "Attached to" filter value for notes attached to nothing. */
export const NOT_ATTACHED = "";

export interface NotesFilter {
  library: Library;
  /** An `attached_target`, `NOT_ATTACHED`, or `null` for any. */
  attached: string | null;
  /** A paper hex, or `null` for any. */
  color: string | null;
  tagId: TagId | null;
  /** A kind, or any note with a picture. */
  kind: KindFilter | null;
  /** One of Tidy up's smart filters. */
  tidy: Tidy | null;
}

export const NO_FILTER: NotesFilter = { library: "all", attached: null, color: null, tagId: null, kind: null, tidy: null };

/** What a filter needs to know beyond the note itself. */
export interface NotesContext {
  /** Notes with a pending or snoozed reminder. */
  withReminder: ReadonlySet<NoteId>;
  /** Each note's tag ids (from `list_note_tags`). */
  tagsByNote: ReadonlyMap<NoteId, readonly TagId[]>;
  /**
   * The tags by id: an attachment tag puts its notes under its app in
   * "Attached to". Without it only the notes' own attachments count.
   */
  tagsById?: ReadonlyMap<TagId, Tag>;
  /** For "Unopened 3+ months"; the clock when absent. */
  now?: number;
  /** For "Same title" ({@link sameTitles} of every note). */
  sameTitles?: ReadonlySet<string>;
}

/**
 * Every app `note` floats with: its own attachment, then each
 * attachment tag's app, once per app. "Attached to" counts, filters and
 * groups by this; the card's band chip still shows only the note's own.
 */
export function appsOf(note: Note, context: NotesContext): NoteApp[] {
  return noteApps(note, context.tagsByNote.get(note.id) ?? [], context.tagsById ?? new Map(), appLabel);
}

export function tagsByNote(links: readonly NoteTag[]): Map<NoteId, TagId[]> {
  const map = new Map<NoteId, TagId[]>();
  for (const link of links) {
    const list = map.get(link.note_id);
    if (list) list.push(link.tag_id);
    else map.set(link.note_id, [link.tag_id]);
  }
  return map;
}

const isActive = (note: Note) => note.archived_at === null && note.trashed_at === null;

export function inLibrary(note: Note, library: Library, context: NotesContext): boolean {
  switch (library) {
    case "all":
      return isActive(note);
    case "pinned":
      return isActive(note) && note.pinned;
    case "reminder":
      return isActive(note) && context.withReminder.has(note.id);
    case "desktop":
      return isActive(note) && note.on_desktop;
    case "archived":
      return note.trashed_at === null && note.archived_at !== null;
    case "trash":
      return note.trashed_at !== null;
  }
}

function sameColor(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

/**
 * The notes `filter` lets through, in the order they came. Every filter
 * narrows the one before it: one library filter, then attached, colour and
 * tag — and search, when `hits` is given (the ids the search matched).
 */
export function filterNotes(
  notes: readonly Note[],
  filter: NotesFilter,
  context: NotesContext,
  hits?: ReadonlySet<NoteId> | null,
): Note[] {
  return notes.filter((note) => {
    if (!inLibrary(note, filter.library, context)) return false;
    if (filter.attached !== null) {
      const apps = appsOf(note, context);
      const match = filter.attached === NOT_ATTACHED ? apps.length === 0 : apps.some((app) => sameApp(app.target, filter.attached as string));
      if (!match) return false;
    }
    if (filter.color !== null && !sameColor(note.color, filter.color)) return false;
    if (filter.tagId !== null && !(context.tagsByNote.get(note.id) ?? []).includes(filter.tagId)) return false;
    if (filter.kind !== null && !inKind(note, filter.kind)) return false;
    if (filter.tidy !== null && !inTidy(note, filter.tidy, context)) return false;
    if (hits && !hits.has(note.id)) return false;
    return true;
  });
}

/** Whether anything narrower than All notes is on (the toolbar's Clear filter). */
export function isFiltered(filter: NotesFilter): boolean {
  return activeFilters(filter, [], []).length > 0;
}

/**
 * Whether a filter is on that a narrow window's chips cannot show:
 * Archived, an app, a colour, a tag — kept from the wide page. Only then does
 * the narrow toolbar offer Clear filter; a chip already shows (and clears) the rest.
 */
export function hasHiddenFilter(filter: NotesFilter): boolean {
  return (
    filter.library === "archived" ||
    filter.attached !== null ||
    filter.color !== null ||
    filter.tagId !== null ||
    filter.kind !== null ||
    filter.tidy !== null
  );
}

/** One of the filters that are on, as the chips under the search show it. */
export interface FilterChip {
  key: "library" | "kind" | "tidy" | "tagId" | "color" | "attached";
  label: string;
}

/**
 * Every filter that narrows the page, in a fixed order: the library (when
 * not All notes), kind, Tidy up, tag, colour, app. Each is a chip with ×.
 */
export function activeFilters(filter: NotesFilter, tags: readonly Tag[], apps: readonly AppCount[]): FilterChip[] {
  const chips: FilterChip[] = [];
  if (filter.library !== "all") chips.push({ key: "library", label: LIBRARY_LABELS[filter.library] });
  if (filter.kind !== null) chips.push({ key: "kind", label: KIND_LABELS[filter.kind] });
  if (filter.tidy !== null) chips.push({ key: "tidy", label: TIDY_LABELS[filter.tidy] });
  if (filter.tagId !== null) chips.push({ key: "tagId", label: `#${tags.find((tag) => tag.id === filter.tagId)?.name ?? "tag"}` });
  if (filter.color !== null) chips.push({ key: "color", label: colorName(filter.color) });
  if (filter.attached !== null) {
    chips.push({
      key: "attached",
      label:
        filter.attached === NOT_ATTACHED
          ? "Not attached"
          : (apps.find((app) => sameApp(app.target, filter.attached as string))?.label ?? filter.attached),
    });
  }
  return chips;
}

/** The toolbar's "<filter> · N" label: the narrowest filter that is on. */
export function filterLabel(filter: NotesFilter, tags: readonly Tag[], apps: readonly AppCount[]): string {
  // The chips name every filter; the label names one, or says there are several.
  const chips = activeFilters(filter, tags, apps);
  if (chips.length === 0) return LIBRARY_LABELS.all;
  return chips.length === 1 ? (chips[0]?.label ?? LIBRARY_LABELS.all) : "Filtered";
}

/**
 * The toolbar's label while searching: where it searched, when
 * that is narrower than All notes — "Results for “milk” in Trash".
 */
export function searchLabel(query: string, filter: NotesFilter, tags: readonly Tag[], apps: readonly AppCount[]): string {
  const words = `Results for “${query.trim()}”`;
  return isFiltered(filter) ? `${words} in ${filterLabel(filter, tags, apps)}` : words;
}

/** What an empty page says, and what undoes it. */
export interface EmptyState {
  message: string;
  /** Clear search, Clear filter, a New note, or nothing to offer. */
  action: "search" | "filter" | "new" | null;
}

const EMPTY_LIBRARY: Record<Library, string> = {
  all: "No notes yet.",
  pinned: "No pinned notes.",
  reminder: "No notes have a reminder.",
  desktop: "No notes are on the desktop.",
  archived: "No archived notes.",
  trash: "Trash is empty.",
};

export function emptyState(query: string, filter: NotesFilter, tags: readonly Tag[], apps: readonly AppCount[]): EmptyState {
  if (query.trim() !== "") return { message: `No notes match “${query.trim()}”.`, action: "search" };
  if (filter.tagId !== null) return { message: `No notes are tagged ${filterLabel(filter, tags, apps)}.`, action: "filter" };
  if (filter.color !== null || filter.attached !== null) return { message: "No notes match this filter.", action: "filter" };
  return { message: EMPTY_LIBRARY[filter.library], action: filter.library === "all" ? "new" : null };
}

export interface AppCount {
  target: string;
  label: string;
  count: number;
}

export interface SidebarCounts {
  library: Record<Library, number>;
  /** Apps active notes are attached to, by name. */
  apps: AppCount[];
  notAttached: number;
  /** Active notes per tag id. */
  tags: Record<TagId, number>;
  /** Active notes of each kind. */
  kinds: Record<KindFilter, number>;
  /** Active notes in each of Tidy up's filters. */
  tidy: Record<Tidy, number>;
}

/**
 * Every number the sidebar shows. The library rows count their own slice;
 * Attached to and Tags count the active notes (All notes), so they read the
 * same whichever library filter is on.
 */
export function sidebarCounts(notes: readonly Note[], context: NotesContext): SidebarCounts {
  const library = Object.fromEntries(LIBRARIES.map((key) => [key, 0])) as Record<Library, number>;
  const apps = new Map<string, AppCount>();
  const tags: Record<TagId, number> = {};
  let notAttached = 0;
  const kinds = Object.fromEntries(KINDS.map((key) => [key, 0])) as Record<KindFilter, number>;
  const tidy = Object.fromEntries(TIDIES.map((key) => [key, 0])) as Record<Tidy, number>;

  for (const note of notes) {
    for (const key of LIBRARIES) if (inLibrary(note, key, context)) library[key] += 1;
    if (!isActive(note)) continue;
    // Under each app it floats with, once per note.
    const floats = appsOf(note, context);
    for (const { target, label } of floats) {
      const key = target.toLowerCase();
      const app = apps.get(key) ?? { target, label, count: 0 };
      app.count += 1;
      apps.set(key, app);
    }
    if (floats.length === 0) notAttached += 1;
    for (const tagId of context.tagsByNote.get(note.id) ?? []) tags[tagId] = (tags[tagId] ?? 0) + 1;
    for (const key of KINDS) if (inKind(note, key)) kinds[key] += 1;
    for (const key of TIDIES) if (inTidy(note, key, context)) tidy[key] += 1;
  }

  return { library, apps: [...apps.values()].sort(byLabel), notAttached, tags, kinds, tidy };
}

function byLabel(a: { label: string }, b: { label: string }): number {
  return a.label.localeCompare(b.label, undefined, { sensitivity: "base" });
}

/**
 * A readable name for an executable when nothing better is known:
 * `pinlo-desktop.exe` → "Pinlo", `code.exe` → "Code", `WhatsApp.exe` →
 * "WhatsApp". The first word before a dash or underscore, capitalised only if
 * it was all lower case.
 */
export function appLabel(target: string): string {
  if (isOwnApp(target)) return "Pinlo";
  const stem = target.replace(/\.exe$/i, "").split(/[-_ ]/)[0] || target;
  return stem === stem.toLowerCase() ? stem.charAt(0).toUpperCase() + stem.slice(1) : stem;
}

export interface Section {
  key: string;
  label: string;
  notes: Note[];
}

/**
 * The page's sections for `grouping`, each keeping the notes' own order.
 * Empty sections are left out.
 *
 *   none      Pinned, then Everything else
 *   color     the nine papers in palette order, an unknown hex after them
 *   attached  apps by name (a note under each app it floats with), then Not attached
 *   tag       a note under *each* of its tags (tags by name), No tag last
 *   month     the month of the last edit, newest first
 */
export function groupNotes(
  notes: readonly Note[],
  grouping: Grouping,
  context: NotesContext,
  tags: readonly Tag[],
  /** For Month's names; the system's when absent. */
  locale?: string,
): Section[] {
  const sections: Section[] = [];
  const add = (key: string, label: string, list: Note[]) => {
    if (list.length > 0) sections.push({ key, label, notes: list });
  };

  switch (grouping) {
    case "none":
      add("pinned", "Pinned", notes.filter((note) => note.pinned));
      add("rest", "Everything else", notes.filter((note) => !note.pinned));
      break;

    case "color": {
      for (const paper of NOTE_COLORS) {
        add(paper.value, paper.name, notes.filter((note) => sameColor(colorKey(note.color), paper.value)));
      }
      const known = new Set(NOTE_COLORS.map((paper) => paper.value.toLowerCase()));
      const others = new Map<string, Note[]>();
      for (const note of notes) {
        if (known.has(colorKey(note.color).toLowerCase())) continue;
        const key = note.color.toLowerCase();
        others.set(key, [...(others.get(key) ?? []), note]);
      }
      for (const [key, list] of others) add(key, colorName(key), list);
      break;
    }

    case "attached": {
      const apps = new Map<string, { target: string; label: string; notes: Note[] }>();
      for (const note of notes) {
        for (const { target, label } of appsOf(note, context)) {
          const key = target.toLowerCase();
          const app = apps.get(key) ?? { target, label, notes: [] };
          app.notes.push(note);
          apps.set(key, app);
        }
      }
      for (const app of [...apps.values()].sort(byLabel)) {
        add(`app:${app.target}`, app.label, app.notes);
      }
      add("not-attached", "Not attached", notes.filter((note) => appsOf(note, context).length === 0));
      break;
    }

    case "tag": {
      for (const tag of [...tags].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }))) {
        add(
          `tag:${tag.id}`,
          `#${tag.name}`,
          notes.filter((note) => (context.tagsByNote.get(note.id) ?? []).includes(tag.id)),
        );
      }
      const known = new Set(tags.map((tag) => tag.id));
      add(
        "no-tag",
        "No tag",
        notes.filter((note) => !(context.tagsByNote.get(note.id) ?? []).some((id) => known.has(id))),
      );
      break;
    }

    case "month": {
      const months = new Map<number, Note[]>();
      for (const note of notes) {
        const date = new Date(note.updated_at);
        const key = date.getFullYear() * 12 + date.getMonth();
        months.set(key, [...(months.get(key) ?? []), note]);
      }
      for (const [key, list] of [...months].sort((a, b) => b[0] - a[0])) {
        const name = new Intl.DateTimeFormat(locale, { month: "long", year: "numeric" }).format(new Date(Math.floor(key / 12), key % 12, 1));
        add(`month:${key}`, name, list);
      }
      break;
    }
  }

  return sections;
}

/** A pre-F1.1 pastel, read as the paper it migrated to. */
function colorKey(value: string): string {
  const paper = NOTE_COLORS.find((candidate) => sameColor(candidate.name, colorName(value)));
  return paper?.value ?? value;
}

/**
 * Trash's one section: under Group: None the page shows "In trash"
 * rather than Pinned / Everything else — a pinned note in the trash is still
 * on its way out. Any other grouping applies as usual.
 */
export function pageSections(
  notes: readonly Note[],
  grouping: Grouping,
  context: NotesContext,
  tags: readonly Tag[],
  library: Library,
  locale?: string,
): Section[] {
  if (library === "trash" && grouping === "none") {
    return notes.length > 0 ? [{ key: "trash", label: "In trash", notes: [...notes] }] : [];
  }
  // Likewise one Archived section — a pin means nothing there.
  if (library === "archived" && grouping === "none") {
    return notes.length > 0 ? [{ key: "archived", label: "Archived", notes: [...notes] }] : [];
  }
  return groupNotes(notes, grouping, context, tags, locale);
}

/**
 * A note's checklist progress: a Simple note's items, or a Complex note's
 * task lines. `null` when it has none.
 */
export function checklistProgress(note: Note): { left: number; total: number } | null {
  const tasks = note.kind === "complex" ? countTasks(complexBody(note)) : null;
  const total = tasks ? tasks.total : note.checklist.length;
  if (total === 0) return null;
  return { left: tasks ? tasks.total - tasks.done : remaining(note.checklist), total };
}

/**
 * The list row's one-line preview: the body's words with the Markdown marks
 * taken off (headings, list and task markers, emphasis, highlight, code), or
 * a Simple checklist's items when there is no body. CSS cuts it to one line.
 * `afterName`: the note has no title and is named by what it holds
 * (lib/noteName), so the line or item that names it is left out.
 */
export function previewLine(note: Note, afterName = false): string {
  // Only the start a row can show: a 5 MB paste read whole froze
  // Your Notes for seconds.
  const lines = textHead(note.body_md)
    .split("\n")
    .map(plainLine)
    .filter((line) => line !== "");
  const text = lines.slice(afterName ? 1 : 0).join(" ");
  if (text !== "") return text;
  const items = note.checklist.map((item) => item.text.trim()).filter((item) => item !== "");
  return items.slice(afterName && lines.length === 0 ? 1 : 0).join(", ");
}

/**
 * "Oct 3" ("3 Oct" in Britain): how the list words a day, in the system's
 * language, with its year when it is not this year's.
 */
export function monthDay(at: number, now: number = Date.now(), locale?: string): string {
  const sameYear = new Date(at).getFullYear() === new Date(now).getFullYear();
  return new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) }).format(at);
}

/**
 * The list row's checklist / reminder column: "3/3 left · Oct 3",
 * "All done", "Oct 2", or "–" when the note has neither.
 */
export function rowSummary(note: Note, due: number | undefined, now: number = Date.now(), locale?: string): string {
  const progress = checklistProgress(note);
  const parts: string[] = [];
  if (progress) parts.push(progress.left === 0 ? "All done" : `${progress.left}/${progress.total} left`);
  if (due !== undefined) parts.push(monthDay(due, now, locale));
  return parts.length > 0 ? parts.join(" · ") : "–";
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * The list row's edited column, in the system's words: "now",
 * "30m ago", "2h ago", "yesterday", "3d ago"; past four weeks, the day
 * itself ("Sep 3"), or in another year its month ("Jun 2025").
 */
export function editedAgo(then: number, now: number, locale?: string): string {
  const elapsed = Math.max(0, now - then);
  const words = new Intl.RelativeTimeFormat(locale, { style: "narrow", numeric: "auto" });
  if (elapsed < MINUTE) return words.format(0, "second");
  if (elapsed < HOUR) return words.format(-Math.floor(elapsed / MINUTE), "minute");
  if (elapsed < DAY) return words.format(-Math.floor(elapsed / HOUR), "hour");
  if (elapsed < 28 * DAY) return words.format(-Math.floor(elapsed / DAY), "day");
  // The column is 80 px: another year's day would wrap, so it says the month and year.
  if (new Date(then).getFullYear() !== new Date(now).getFullYear()) {
    return new Intl.DateTimeFormat(locale, { month: "short", year: "numeric" }).format(then);
  }
  return monthDay(then, now, locale);
}

/** Days Trash keeps a note (the core's `TRASH_RETENTION_DAYS`, `purge.rs`). */
export const TRASH_RETENTION_DAYS = 30;

/** Whole days before a trashed note is deleted for good; 0 = today. */
export function daysUntilPurge(trashedAt: number, now: number): number {
  return Math.max(0, Math.ceil((trashedAt + TRASH_RETENTION_DAYS * DAY - now) / DAY));
}

/** A trashed card's heading: "Deletes in 30 days", "Deletes in 1 day", "Deletes today". */
export function purgeLabel(trashedAt: number, now: number): string {
  const days = daysUntilPurge(trashedAt, now);
  if (days === 0) return "Deletes today";
  return `Deletes in ${days} day${days === 1 ? "" : "s"}`;
}

/** The inverse of a bulk lifecycle action, for the undo toast (U1's, kept by F1.5's bulk bar). */
const INVERSE: Partial<Record<BulkAction, BulkAction>> = {
  archive: "unarchive",
  unarchive: "archive",
  trash: "restore",
  restore: "trash",
  pin: "unpin",
  unpin: "pin",
};

/** `null` for Delete forever, which has no undo. */
export function inverseBulkAction(action: BulkAction): BulkAction | null {
  return INVERSE[action] ?? null;
}

/**
 * Whether a trashed note matches a search typed in Trash.
 *  The store's search never looks in Trash (a core
 * rule Home's search relies on), so Your Notes matches Trash itself: every
 * word, any case, anywhere in the title, the text as plain words, or the
 * checklist. A locked note matches on its title only, as search does
 * elsewhere.
 */
export function trashMatches(note: Note, query: string): boolean {
  const words = query.toLocaleLowerCase().split(/\s+/).filter((word) => word !== "");
  if (words.length === 0) return false;
  const text = (
    note.locked
      ? note.title
      : [note.title, ...note.body_md.split("\n").map(plainLine), ...note.checklist.map((item) => item.text)].join(" ")
  ).toLocaleLowerCase();
  return words.every((word) => text.includes(word));
}
