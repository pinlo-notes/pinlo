import { NOTE_COLORS } from "./colors";
import type { FocusPlace, Note, SearchHit, Tag } from "../types";

/**
 * The Focused board's pure rules: which search hits count, the
 * create row's paper, and Tidy's columns. Kept out of the components so
 * they can be tested on their own.
 */

/** Search's words as the core matches them (`build_match_query`): letters, digits, `_`. */
function words(text: string): string[] {
  return text
    .toLowerCase()
    .split(/\s+/)
    .map((word) => word.replace(/[^\p{L}\p{N}_]/gu, ""))
    .filter((word) => word !== "");
}

/**
 * Whether a locked note's title alone matches the query: every word of the
 * query starts a word of the title. On the board a locked note matches on
 * its title only, never its body: a match must not
 * reveal what the card hides.
 */
export function titleMatches(title: string, query: string): boolean {
  const wanted = words(query);
  if (wanted.length === 0) return false;
  const have = words(title);
  return wanted.every((word) => have.some((candidate) => candidate.startsWith(word)));
}

/** The hits search may show on the board: a locked note only by its title, and nothing archived. */
export function boardHits(hits: SearchHit[], query: string): Note[] {
  return hits
    .map((hit) => hit.note)
    .filter((note) => note.archived_at === null)
    .filter((note) => !note.locked || titleMatches(note.title, query));
}

// -- the board as a canvas: zoom and pan ------------------

/**
 * How the board is looked at: its cards drawn `zoom` times their size, the
 * board's origin `x`, `y` CSS px from the window's. Nothing of it is saved:
 * every open starts at `HOME_VIEW`.
 */
export interface BoardView {
  zoom: number;
  x: number;
  y: number;
}

export const HOME_VIEW: BoardView = { zoom: 1, x: 0, y: 0 };
export const MIN_ZOOM = 0.5;
export const MAX_ZOOM = 1.5;

/** A rectangle in board px (the window's CSS px at 100 %, from its origin). */
export interface BoardRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export function isHome(view: BoardView): boolean {
  return view.zoom === 1 && view.x === 0 && view.y === 0;
}

/** Everything there is to see: the screen itself and every card. */
export function contentRect(screen: { width: number; height: number }, cards: BoardRect[]): BoardRect {
  return cards.reduce(
    (all, card) => ({
      left: Math.min(all.left, card.left),
      top: Math.min(all.top, card.top),
      right: Math.max(all.right, card.right),
      bottom: Math.max(all.bottom, card.bottom),
    }),
    { left: 0, top: 0, right: screen.width, bottom: screen.height },
  );
}

/**
 * Keeps something to look at: the board pans until the edge of what there is
 * reaches the middle of the screen, never past it, so a pan can't lose the
 * cards in empty glass (and leaves half a screen to drop a card into).
 */
export function clampView(
  view: BoardView,
  content: BoardRect,
  screen: { width: number; height: number },
  least: number = MIN_ZOOM,
): BoardView {
  const zoom = Math.min(MAX_ZOOM, Math.max(least, view.zoom));
  const reach = panReach(zoom, content, screen);
  const clampAxis = (offset: number, [low, high]: readonly [number, number]) => Math.min(high, Math.max(low, offset));
  return { zoom, x: clampAxis(view.x, reach.x), y: clampAxis(view.y, reach.y) };
}

/** How far a pan goes each way at this zoom: see `clampView`. */
function panReach(zoom: number, content: BoardRect, screen: { width: number; height: number }) {
  const axis = (low: number, high: number, size: number) => [size / 2 - high * zoom, size / 2 - low * zoom] as const;
  return { x: axis(content.left, content.right, screen.width), y: axis(content.top, content.bottom, screen.height) };
}

/** A trackpad's pan slows over this many px before the end, so it settles there: no wall, and no bounce back. */
export const SOFT_EDGE = 160;

/** A trackpad's pan by (`dx`, `dy`) screen px, easing to a stop at the ends. */
export function softPan(
  view: BoardView,
  dx: number,
  dy: number,
  content: BoardRect,
  screen: { width: number; height: number },
): BoardView {
  const reach = panReach(view.zoom, content, screen);
  const ease = (offset: number, by: number, [low, high]: readonly [number, number]) => {
    const room = Math.max(0, by > 0 ? high - offset : offset - low);
    const free = Math.max(0, room - SOFT_EDGE);
    const far = Math.abs(by);
    if (far <= free) return offset + by;
    // Past the free part, each px moves the board by the share of the edge left.
    const edge = Math.min(room, SOFT_EDGE);
    return offset + Math.sign(by) * (free + edge * (1 - Math.exp(-(far - free) / SOFT_EDGE)));
  };
  return { zoom: view.zoom, x: ease(view.x, dx, reach.x), y: ease(view.y, dy, reach.y) };
}

/** Zooms to `zoom` (within the limits) keeping the board point under (`px`, `py`) where it is. */
export function zoomAt(view: BoardView, zoom: number, px: number, py: number, least: number = MIN_ZOOM): BoardView {
  const next = Math.min(MAX_ZOOM, Math.max(least, zoom));
  const bx = (px - view.x) / view.zoom;
  const by = (py - view.y) / view.zoom;
  return { zoom: next, x: px - bx * next, y: py - by * next };
}

/**
 * How much a Ctrl+wheel event zooms. A trackpad's pinch arrives as one,
 * with a delta of 100 × ln(the fingers' scale), so undoing that keeps the
 * board under the fingers: twice as far apart is twice the size. A real
 * wheel with Ctrl held takes smaller steps.
 */
export function wheelZoom(deltaY: number, pinch: boolean): number {
  return Math.exp(-deltaY * (pinch ? 0.01 : 0.002));
}

/** Where − and + stop. */
const ZOOM_STOPS = [0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5] as const;

/** The next stop from `zoom`; `least` is the board's own furthest out. */
export function zoomStop(zoom: number, direction: 1 | -1, least: number = MIN_ZOOM): number {
  // A hair's difference (a pinch to 99.8 %) is not a step.
  const slack = 0.005;
  if (direction > 0) return ZOOM_STOPS.find((stop) => stop > zoom + slack) ?? MAX_ZOOM;
  return [...ZOOM_STOPS].reverse().find((stop) => stop < zoom - slack) ?? least;
}

/** A view part-way (`t`, 0–1) between two: a zoom keeps one point still all the way. */
export function betweenViews(from: BoardView, to: BoardView, t: number): BoardView {
  if (t >= 1) return to;
  const zoom = from.zoom * (to.zoom / from.zoom) ** t;
  const along = Math.abs(to.zoom - from.zoom) < 1e-6 ? t : (zoom - from.zoom) / (to.zoom - from.zoom);
  return { zoom, x: from.x + (to.x - from.x) * along, y: from.y + (to.y - from.y) * along };
}

/** How near the screen's edge a held card moves the board, px, and the quickest it goes, px a second. */
const EDGE_ZONE = 56;
const EDGE_SPEED = 900;

/** Which sides of the screen lead on to another one. */
export interface OpenSides {
  left: boolean;
  top: boolean;
  right: boolean;
  bottom: boolean;
}

export const CLOSED: OpenSides = { left: false, top: false, right: false, bottom: false };

/** The sides with another screen just across, level with the pointer. `others` are in this window's px. */
export function openSides(px: number, py: number, screen: { width: number; height: number }, others: BoardRect[]): OpenSides {
  const level = (at: number, low: number, high: number) => at >= low && at < high;
  // Screens of different scales can miss each other by a px.
  const slack = 2;
  return {
    left: others.some((o) => level(py, o.top, o.bottom) && Math.abs(o.right) <= slack),
    right: others.some((o) => level(py, o.top, o.bottom) && Math.abs(o.left - screen.width) <= slack),
    top: others.some((o) => level(px, o.left, o.right) && Math.abs(o.bottom) <= slack),
    bottom: others.some((o) => level(px, o.left, o.right) && Math.abs(o.top - screen.height) <= slack),
  };
}

/**
 * The pan, px a second, for a card held with the pointer here: quicker nearer
 * the edge, none away from it, and none where the card can go on to the next
 * screen.
 */
export function edgePan(
  px: number,
  py: number,
  screen: { width: number; height: number },
  open: OpenSides = CLOSED,
): { x: number; y: number } {
  const axis = (at: number, size: number, openBefore: boolean, openAfter: boolean) => {
    const before = openBefore ? 0 : Math.min(1, Math.max(0, (EDGE_ZONE - at) / EDGE_ZONE));
    const after = openAfter ? 0 : Math.min(1, Math.max(0, (at - (size - 1 - EDGE_ZONE)) / EDGE_ZONE));
    return (before * before - after * after) * EDGE_SPEED;
  };
  return { x: axis(px, screen.width, open.left, open.right), y: axis(py, screen.height, open.top, open.bottom) };
}

/** What the screen shows of the board, in board px: where a drag may take a card. */
export function visibleRect(view: BoardView, screen: { width: number; height: number }): BoardRect {
  return {
    left: (0 - view.x) / view.zoom,
    top: (0 - view.y) / view.zoom,
    right: (screen.width - view.x) / view.zoom,
    bottom: (screen.height - view.y) / view.zoom,
  };
}

/**
 * The view that shows `rect` whole: 100 % when it fits, else zoomed out just
 * enough (to `MIN_ZOOM` at most, then the rest is a pan away), its top-left
 * kept where it is on the screen at 100 % (so Tidy's headers stay under the
 * bar).
 */
export function fitView(
  rect: BoardRect,
  screen: { width: number; height: number },
  margin: number,
  foot: number = margin,
): BoardView {
  const zoom = Math.max(
    MIN_ZOOM,
    Math.min(
      1,
      (screen.width - rect.left - margin) / Math.max(1, rect.right - rect.left),
      (screen.height - rect.top - foot) / Math.max(1, rect.bottom - rect.top),
    ),
  );
  return zoomAt(HOME_VIEW, zoom, rect.left, rect.top);
}

/** Room around the cards in Fit: under the bar, and over the zoom bar. */
const FIT_ROOM = { top: 96, side: 40, bottom: 88 } as const;

/** Fit: every card on the screen, in the middle of what the bars leave. Never larger than 100 %. */
export function fitAll(cards: BoardRect[], screen: { width: number; height: number }): BoardView {
  if (cards.length === 0) return HOME_VIEW;
  const left = Math.min(...cards.map((card) => card.left));
  const top = Math.min(...cards.map((card) => card.top));
  const right = Math.max(...cards.map((card) => card.right));
  const bottom = Math.max(...cards.map((card) => card.bottom));
  const width = screen.width - 2 * FIT_ROOM.side;
  const height = screen.height - FIT_ROOM.top - FIT_ROOM.bottom;
  const zoom = Math.max(0.05, Math.min(1, width / Math.max(1, right - left), height / Math.max(1, bottom - top)));
  return {
    zoom,
    x: FIT_ROOM.side + (width - (right - left) * zoom) / 2 - left * zoom,
    y: FIT_ROOM.top + (height - (bottom - top) * zoom) / 2 - top * zoom,
  };
}

/** The furthest out this board goes: 50 %, or as far as Fit needs to show every card. */
export function leastZoom(cards: BoardRect[], screen: { width: number; height: number }): number {
  return Math.min(MIN_ZOOM, fitAll(cards, screen).zoom);
}

// -- the view a board opens at -----------------

/** The opening view zooms out no further than this; past it, "N more below" pans. */
export const OPENING_MIN_ZOOM = 0.75;
/** Room left beside the cards when the opening view fits them. */
const OPENING_MARGIN = 24;
/** Room left under the cards when a view is fitted to them (the opening view,
 *  Tidy): the zoom readout (36 px off the foot, 34 tall) sits over the first
 *  column whenever the view isn't 100 %. */
export const BOARD_FOOT = 80;
/** Where "N more below" puts the first card it pans to: just under the bar. */
const BELOW_PAN_TOP = 96;

/**
 * The view a board opens at: 100 % when every card fits; else zoomed out
 * from the board's corner just enough to hold them, but never under 75 %
 * (the rest are "N more below", `cardsBelow`).
 */
export function openingView(cards: BoardRect[], screen: { width: number; height: number }): BoardView {
  if (cards.length === 0) return HOME_VIEW;
  const right = Math.max(...cards.map((card) => card.right));
  const bottom = Math.max(...cards.map((card) => card.bottom));
  const fit = Math.min(
    1,
    (screen.width - OPENING_MARGIN) / Math.max(1, right),
    (screen.height - BOARD_FOOT) / Math.max(1, bottom),
  );
  if (fit >= 1) return HOME_VIEW;
  return { zoom: Math.max(OPENING_MIN_ZOOM, fit), x: 0, y: 0 };
}

/** The cards that run past the screen's foot in this view. */
function below(view: BoardView, cards: BoardRect[], screen: { height: number }): BoardRect[] {
  return cards.filter((card) => card.bottom * view.zoom + view.y > screen.height);
}

/** How many cards run past the screen's foot: "N more below". */
export function cardsBelow(view: BoardView, cards: BoardRect[], screen: { width: number; height: number }): number {
  return below(view, cards, screen).length;
}

/** "N more below": the view panned up until the first of those cards sits under the bar. */
export function panBelow(view: BoardView, cards: BoardRect[], screen: { width: number; height: number }): BoardView {
  const hidden = below(view, cards, screen);
  if (hidden.length === 0) return view;
  const top = Math.min(...hidden.map((card) => card.top));
  return { ...view, y: BELOW_PAN_TOP - top * view.zoom };
}

// -- several places on one board (Filter's apps) ---------

/** What the board calls itself with places ticked: "Code", "Code + Word", "Code + 2 more". */
export function picksLabel(labels: string[]): string {
  return picksParts(labels).join(" ");
}

/** The same in two parts, "Code" and "+ Word", so the bar's chip can shorten a long name and still say there is more. */
export function picksParts(labels: string[]): string[] {
  const [first, ...rest] = labels;
  if (first === undefined) return [];
  if (rest.length === 0) return [first];
  return [first, rest.length === 1 ? `+ ${rest[0]}` : `+ ${rest.length} more`];
}

/**
 * The column a note goes under when Tidy lines the ticked places up: the
 * first, A–Z, of the ticked apps it is attached to, directly or by a tag
 * (as it goes under its first tag otherwise). `null` when it is only here
 * as one of the desktop's notes.
 */
export function pickedApp(note: Pick<Note, "attached_target">, tags: Pick<Tag, "attached_target">[], picked: FocusPlace[]): string | null {
  const own = [note, ...tags].flatMap(({ attached_target }) => (attached_target ? [`app:${attached_target}`.toLowerCase()] : []));
  const labels = picked.filter(({ place }) => own.includes(place.toLowerCase())).map(({ label }) => label);
  return labels.sort((a, b) => a.localeCompare(b))[0] ?? null;
}

// -- Tidy (focused-tidy-*, ÷ 1.5625) --------------------------------

/** A tidied card's size and the columns' rhythm, as drawn. */
export const TIDY = {
  left: 68,
  headerTop: 109,
  cardsTop: 148,
  card: { width: 240, height: 150 },
  columnStep: 300,
  rowStep: 164,
} as const;

/** The column for notes with no tag. */
export const OTHER_COLUMN = "Other desktop notes";
/** With places ticked, the column for the desktop's notes that are none of the ticked apps'. */
export const DESKTOP_COLUMN = "Desktop";

/** Room left round the tidied columns when the view fits them. */
export const TIDY_FIT_MARGIN = 40;
/** A tidied board fits at this zoom or more: its long columns wrap. */
export const TIDY_MIN_ZOOM = 0.75;

export interface TidyColumn {
  /** "#work" or `OTHER_COLUMN`; by app, "Code" or `DESKTOP_COLUMN`. */
  label: string;
  count: number;
  x: number;
  /** How many columns its cards take: a long one wraps. */
  span: number;
}

/**
 * How many cards a Tidy column holds before it wraps: the rows that still
 * fit this screen when the view is zoomed to `TIDY_MIN_ZOOM` (`fitView`'s
 * room, the headers kept where they are). 7 on a 1080-tall screen.
 */
export function tidyRows(screen: { width: number; height: number }): number {
  const room = (screen.height - TIDY.headerTop - BOARD_FOOT) / TIDY_MIN_ZOOM;
  const past = room + TIDY.headerTop - TIDY.cardsTop - TIDY.card.height;
  return Math.max(1, Math.floor(past / TIDY.rowStep) + 1);
}

export interface TidyLayout {
  columns: TidyColumn[];
  spots: { id: string; x: number; y: number }[];
  /** Board px around the headers and every card: what the view fits. */
  extent: BoardRect;
}

/**
 * Lines the board up into columns by tag: each note under its first tag A–Z,
 *  the columns A–Z, notes with no tag last in "Other desktop notes".
 */
export function tidyLayout(cards: { id: string; tags: { name: string }[] }[], rows = Infinity): TidyLayout {
  return columnsLayout(
    cards.map(({ id, tags }) => {
      const first = [...tags].sort((a, b) => a.name.localeCompare(b.name))[0];
      return { id, label: first ? `#${first.name}` : null };
    }),
    OTHER_COLUMN,
    rows,
  );
}

/**
 * Lines several ticked places up, a column for each: the
 * apps A–Z (`pickedApp`), then the desktop's own notes. A place with no note
 * to show has no column.
 */
export function tidyByApp(cards: { id: string; app: string | null }[], rows = Infinity): TidyLayout {
  return columnsLayout(
    cards.map(({ id, app }) => ({ id, label: app })),
    DESKTOP_COLUMN,
    rows,
  );
}

/**
 * Cards into columns by label, A–Z, those with none last under `rest`;
 * within a column, the board's own order. A column longer than `rows` wraps
 * on into the next, under its one header.
 */
function columnsLayout(cards: { id: string; label: string | null }[], rest: string, rows: number): TidyLayout {
  const groups = new Map<string, string[]>();
  for (const card of cards) {
    const label = card.label ?? rest;
    groups.set(label, [...(groups.get(label) ?? []), card.id]);
  }
  const labels = [...groups.keys()].filter((label) => label !== rest).sort((a, b) => a.localeCompare(b));
  if (groups.has(rest)) labels.push(rest);

  const perColumn = Math.max(1, rows);
  const columns: TidyColumn[] = [];
  const spots: TidyLayout["spots"] = [];
  let tallest = 0;
  let x = TIDY.left;
  for (const label of labels) {
    const ids = groups.get(label) ?? [];
    const span = Math.max(1, Math.ceil(ids.length / perColumn));
    columns.push({ label, count: ids.length, x, span });
    ids.forEach((id, index) =>
      spots.push({
        id,
        x: x + Math.floor(index / perColumn) * TIDY.columnStep,
        y: TIDY.cardsTop + (index % perColumn) * TIDY.rowStep,
      }),
    );
    tallest = Math.max(tallest, Math.min(ids.length, perColumn));
    x += span * TIDY.columnStep;
  }
  return {
    columns,
    spots,
    extent: {
      left: TIDY.left,
      top: TIDY.headerTop,
      right: Math.max(TIDY.left, x - TIDY.columnStep) + TIDY.card.width,
      bottom: TIDY.cardsTop + Math.max(0, tallest - 1) * TIDY.rowStep + TIDY.card.height,
    },
  };
}

/** "Tidied 10 notes into 4 groups by tag". */
export function tidyMessage(notes: number, groups: number, by: "tag" | "app" = "tag"): string {
  return `Tidied ${notes} ${notes === 1 ? "note" : "notes"} into ${groups} ${groups === 1 ? "group" : "groups"} by ${by}`;
}

/** The paper after (or, with `step` −1, before) `current` in the ramp's order, wrapping. */
export function cyclePaper(current: string, step: 1 | -1): string {
  const index = NOTE_COLORS.findIndex((paper) => paper.value.toLowerCase() === current.toLowerCase());
  const next = (Math.max(index, 0) + step + NOTE_COLORS.length) % NOTE_COLORS.length;
  return NOTE_COLORS[index === -1 ? 0 : next]?.value ?? current;
}
