import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";


import {
  boardHits,
  BOARD_FOOT,
  cardsBelow,
  cyclePaper,
  fitAll,
  fitView,
  HOME_VIEW,
  isHome,
  leastZoom,
  MAX_ZOOM,
  openSides,
  openingView,
  panBelow,
  pickedApp,
  picksLabel,
  picksParts,
  TIDY,
  TIDY_FIT_MARGIN,
  tidyByApp,
  tidyLayout,
  tidyMessage,
  tidyRows,
  visibleRect,
  zoomAt,
  zoomStop,
  type BoardRect,
  type BoardView,
  type TidyColumn,
} from "../lib/board";
import { appLabel } from "../lib/notesView";
import { isTypingTarget } from "../lib/keyboard";
import { CURRENT_PLATFORM } from "../lib/platform";
import { withAttachment } from "../lib/tags";
import { platform } from "../platform";
import { useCompose } from "../store/compose";
import { useForeground } from "../store/foreground";
import { useNotes } from "../store/notes";
import { useOverlay } from "../store/overlay";
import { remindersForNote, useReminders } from "../store/reminders";
import { useTags } from "../store/tags";
import type { Attachment, BoardGhost, BoardSpot, FocusNote, FocusNotesResponse, Note, NoteTag, SearchHit, Tag, TagId } from "../types";
import BoardCard, { type CardBox, type Grip } from "./focus/BoardCard";
import FilterPanel from "./focus/FilterPanel";
import SearchPanel from "./focus/SearchPanel";
import { useBoardView, type Canvas } from "./focus/useBoardView";
import {
  ArrowDownIcon,
  ChevronDownIcon,
  CloseIcon,
  CodeIcon,
  FilterIcon,
  GridIcon,
  MonitorIcon,
  PlusIcon,
  SearchIcon,
} from "./overlay/icons";
import NoteOverlay from "./overlay/NoteOverlay";
import { SharedUndoToast } from "./UndoToast";
import ShortcutHint, { useFocusWithin } from "./ShortcutHint";

interface FocusViewProps {
  monitor: number;
}

/**
 * Grace period after mount during which a click on the glass is ignored,
 * rather than treated as "close focus mode".
 *
 * Found on real hardware, not in a test: when a freshly-created window is
 * given OS focus/activation (which every focus window is, on purpose — see
 * `enter_focus_inner`), WebView2 can synthesise a click at the current
 * cursor position as part of that activation. `event.isTrusted` does not tell
 * this apart from a real click, so the guard is simply "a real user cannot
 * click this fast after the window appears".
 */
const BACKDROP_CLICK_GRACE_MS = 500;

/** Tidy's Undo lasts as long as Your Notes', or until the board changes. */
const UNDO_MS = 5_000;
/** How long a "couldn't save" line stays. */
const NOTICE_MS = 6_000;
/**
 * Below this window width (CSS px) the bar's New note, Filter and Tidy drop
 * their words: the whole bar, Hide notes in words, takes about
 * 1,030 px, and the "Focus is on" card the right 240.
 */
const BAR_NARROW_BELOW = 1600;
/** The bar's foot, from the window's top: where the indicator goes if it still meets the bar. */
const INDICATOR_LOW_TOP = 85;

/** Where every card was before Tidy: its spot, or none (the row). */
interface TidySnapshot {
  message: string;
  cards: { id: string; x: number; y: number; width: number; height: number; placed: boolean }[];
}

/** A board Tidy is on for: its columns' headers, and what turning it off puts back. */
interface Tidied {
  columns: TidyColumn[];
  before: TidySnapshot;
}

/** The board of the places ticked in Filter, beside the places' own names (`desktop`, `app:…`). */
const PICKED_BOARD = "picked";

/**
 * Focus mode, the Focused board: one window per covered screen,
 * created and destroyed by `enter_focus`/`exit_focus` in `surfaces.rs`.
 *
 * On the board's screen: the live glass (a translucent tint; the window is
 * rounded to 2.5 % of the screen by a region), the bar (the place chip, New
 * note, search, Filter, Tidy, ✕), the "Focus is on" card and the place's cards,
 * each where it was left on this board. On any other screen ("every screen"
 * on) the glass alone. Session 4 gives the bar's tools their drawn contents:
 * search doubles as create (`SearchPanel`), Filter, and Tidy with Undo.
 *
 * A separate webview, a separate JS context: like the New note window,
 * this talks to `platform()` directly. `useTags`/`useReminders` are self-contained
 * stores that load their own data on mount.
 */
export default function FocusView({ monitor }: FocusViewProps) {
  const [data, setData] = useState<FocusNotesResponse | null>(null);
  const [notes, setNotes] = useState<FocusNote[]>([]);
  const [noteTags, setNoteTags] = useState<NoteTag[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [filterOpen, setFilterOpen] = useState(false);
  // The latest screen and cards, for the wheel's listener (outside React).
  const canvasRef = useRef<Canvas>({
    screen: { width: 1, height: 1 },
    cards: [],
  });
  // The board as a canvas: zoomed and panned, never saved.
  const { view, setView, glideTo, settle, markMoved, justMoved, holdCard } = useBoardView(canvasRef);
  // Space held: the board can be grabbed, with a trackpad as with a mouse.
  const [grabbing, setGrabbing] = useState(false);
  /** A drag with Space held has begun: its click opens and closes nothing, and its Space presses no button. */
  const grabbedRef = useRef({ click: false, key: false });
  // A drag of the board in progress, by the middle button or with Space: it pans along.
  const panRef = useRef<{ pointerId: number; x: number; y: number; origin: BoardView; moved: boolean } | null>(null);
  const [panning, setPanning] = useState(false);
  /** The cards the board shows, for Fit. */
  const shownRef = useRef<BoardRect[]>([]);
  // Tidy is on or off per board (its button
  // turns it off again): on while the tidied layout stands, also while
  // another board is looked at. The toast's Undo, for 5 s, does the same.
  const [tidied, setTidied] = useState<Readonly<Record<string, Tidied>>>({});
  const [undo, setUndo] = useState<TidySnapshot | null>(null);
  const undoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (undoTimer.current) clearTimeout(undoTimer.current);
    },
    [],
  );
  const [placesOpen, setPlacesOpen] = useState(false);
  const placesChipRef = useRef<HTMLButtonElement>(null);
  const placesMenuRef = useRef<HTMLDivElement>(null);
  // A save that didn't take: said in a line at the foot.
  const [notice, setNotice] = useState<string | null>(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (noticeTimer.current) clearTimeout(noticeTimer.current);
    },
    [],
  );
  // The view the board opens at: set once its cards are in.
  const fitPendingRef = useRef(true);
  // The "Focus is on" card drops under the bar if the two still meet.
  const barRef = useRef<HTMLDivElement>(null);
  const indicatorRef = useRef<HTMLElement>(null);
  const [indicatorLow, setIndicatorLow] = useState(false);
  // Filter's Show only and its ticked tags.
  const [alsoInAppOnly, setAlsoInAppOnly] = useState(false);
  const [hasReminderOnly, setHasReminderOnly] = useState(false);
  const [tagIds, setTagIds] = useState<ReadonlySet<TagId>>(() => new Set());
  // Its ticked apps are the session's (`data.picks`), as the cards come from
  // the shell: this is only whether the host has them.
  const [canPick, setCanPick] = useState(false);
  // The create row's paper and switch, until the user changes them: the
  // composer's paper (`compose.color`), and Show on desktop on on the
  // Desktop board, off on an app's (its note is attached there instead).
  const [createPaper, setCreatePaper] = useState<string | null>(null);
  const [createOnDesktop, setCreateOnDesktop] = useState<boolean | null>(null);

  const searchRef = useRef<HTMLInputElement>(null);
  const [searchFocused, searchFocusProps] = useFocusWithin();
  const boardFocused = useBoardFocused();
  const autoOpenedRef = useRef(false);
  // `null` until the layout effect below runs, so a click that somehow
  // arrives before that is treated as still within the grace period.
  const mountedAtRef = useRef<number | null>(null);
  useLayoutEffect(() => {
    mountedAtRef.current = Date.now();
  }, []);

  const tags = useTags((state) => state.tags);
  const loadTags = useTags((state) => state.load);
  const upsertTag = useTags((state) => state.upsertTag);
  const upcomingReminders = useReminders((state) => state.upcoming);
  const loadReminders = useReminders((state) => state.load);
  const snoozeReminder = useReminders((state) => state.snoozeReminder);
  const completeReminder = useReminders((state) => state.completeReminder);
  // The main app's note overlays, drawn over the board:
  //  a card opens View, E there opens Edit, New note opens Add.
  const overlayMode = useOverlay((state) => state.mode);
  const viewNote = useOverlay((state) => state.view);
  const editNote = useOverlay((state) => state.edit);
  const composeColor = useCompose((state) => state.color);
  const loadCompose = useCompose((state) => state.load);

  const loadNotes = useCallback(async () => {
    const host = await platform();
    const response = await host.focusNotes(monitor);
    setCanPick(host.pickFocusPlace !== undefined);
    setData(response);
    setNotes(response.notes);
    if (fitPendingRef.current && response.board) {
      fitPendingRef.current = false;
      const screen = { width: response.monitor.width / response.scale, height: response.monitor.height / response.scale };
      setView(openingView(response.notes.map(cardRect), screen));
    }
    useNotes.setState((state) => {
      const ids = new Set(response.notes.map((note) => note.id));
      return { notes: [...response.notes, ...state.notes.filter((note) => !ids.has(note.id))] };
    });
    if (response.board) setNoteTags(await host.listNoteTags());

    if (response.open_note_id && !autoOpenedRef.current) {
      const match = response.notes.find((note) => note.id === response.open_note_id);
      if (match) useOverlay.getState().view(match, response.notes);
    }
    autoOpenedRef.current = true;
  }, [monitor, setView]);

  useEffect(() => {
    void loadTags();
    void loadReminders();
    void loadCompose();
  }, [loadTags, loadReminders, loadCompose]);

  // Reminder wording ("Today, 6:30 pm") follows the clock while the board is up.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        await loadNotes();
        if (cancelled) return;
        const host = await platform();
        await host.focusReady(monitor);
      } catch (cause) {
        if (!cancelled) setError(String(cause));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadNotes, monitor]);

  // Live filtering, not a replaced view: the board stays up, narrowed.
  useEffect(() => {
    let cancelled = false;
    const trimmed = query.trim();
    void (async () => {
      const host = await platform();
      if (trimmed === "") {
        if (!cancelled) setHits(null);
        return;
      }
      const results = await host.search(trimmed);
      if (!cancelled) setHits(results);
    })();
    return () => {
      cancelled = true;
    };
  }, [query]);

  // "Attach to…" lists the apps seen in front this session: this webview's
  // own session starts with focus mode, so it is given the app that was in
  // front when the board opened and every place's app (the apps notes and
  // tags are attached to), then follows the foreground from there.
  useEffect(() => {
    if (!data) return;
    const known = data.places
      .filter((place) => place.place.startsWith("app:"))
      .map((place) => ({ target: place.place.slice(4), label: place.label }));
    if (data.foreground_app) known.unshift({ target: data.foreground_app, label: appLabel(data.foreground_app) });
    const seen = [...useForeground.getState().seen];
    for (const app of known) {
      if (!seen.some((other) => other.target.toLowerCase() === app.target.toLowerCase())) seen.push(app);
    }
    useForeground.setState({ seen });
    void useForeground.getState().start();
  }, [data]);

  /** Zooms around the middle of the screen, in a glide. */
  const zoomTo = useCallback(
    (next: (zoom: number, least: number) => number) => {
      const { screen, cards } = canvasRef.current;
      const least = leastZoom(cards, screen);
      glideTo((from) => settle(zoomAt(from, next(from.zoom, least), screen.width / 2, screen.height / 2, least)));
    },
    [glideTo, settle],
  );

  /** Fit: every card the board shows (what Filter hides is not counted). */
  const showAll = useCallback(() => {
    glideTo(() => settle(fitAll(shownRef.current, canvasRef.current.screen)));
  }, [glideTo, settle]);

  async function exit() {
    await (await platform()).exitFocus();
  }

  async function leave(overlay: boolean) {
    await (await platform()).leaveFocus(overlay);
  }

  useEffect(() => {
    // While a note overlay is open, its keys are its own (Esc, E, the arrows).
    if (overlayMode !== "none") return;
    function onKeyDown(event: KeyboardEvent) {
      // Esc steps back and stops there: a menu or Filter
      // closes, but Esc never leaves focus mode, so a second press can't close
      // the board by accident. Ctrl Shift Alt G, ✕, the "Focus is on" card's ×
      // or a click on empty glass leave it. (The search field's own Esc clears it.)
      if (event.key === "Escape") {
        if (placesOpen) setPlacesOpen(false);
        else if (filterOpen) setFilterOpen(false);
      } else if (event.key === "/" && !isTypingTarget(event.target)) {
        event.preventDefault();
        searchRef.current?.focus();
      } else if (event.ctrlKey && (event.key === "0" || event.key === "=" || event.key === "+" || event.key === "-")) {
        event.preventDefault();
        if (event.key === "0") glideTo(() => HOME_VIEW);
        else zoomTo((zoom) => zoom * (event.key === "-" ? 1 / 1.1 : 1.1));
      } else if (event.ctrlKey && event.key === "9") {
        event.preventDefault();
        showAll();
      } else if (event.key === " " && !event.ctrlKey && !event.altKey && !event.metaKey && !isTypingTarget(event.target)) {
        // A focused button still gets its Space, unless the board is dragged with it.
        if (onBoard(event.target) && !(event.target instanceof Element && event.target.closest("button"))) event.preventDefault();
        if (event.repeat) return;
        grabbedRef.current.key = false;
        setGrabbing(true);
      }
    }
    function onKeyUp(event: KeyboardEvent) {
      if (event.key !== " ") return;
      if (grabbedRef.current.key) event.preventDefault();
      grabbedRef.current.key = false;
      setGrabbing(false);
    }
    const letGo = () => setGrabbing(false);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", letGo);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", letGo);
      letGo();
    };
  }, [overlayMode, placesOpen, filterOpen, glideTo, showAll, zoomTo]);

  /** The places ticked in Filter, in the drop-down's order: the board is theirs while there are any. */
  const picked = data ? data.places.filter((place) => data.picks.includes(place.place)) : [];
  const boardKey = picked.length > 0 ? PICKED_BOARD : (data?.place ?? "");
  const boardLabel = picked.length > 0 ? picksLabel(picked.map((place) => place.label)) : (data?.place_label ?? "");
  const tidyColumns = tidied[boardKey]?.columns ?? null;
  /** Several ticked: Tidy makes a column for each, not for each tag. */
  const tidiesByApp = picked.length > 1;

  // Where a note made or added here goes: the drop-down's place; but one
  // that isn't ticked would not show it, so then the first ticked.
  const home =
    picked.find((place) => place.place === data?.place) ?? picked[0] ?? { place: data?.place ?? "", label: data?.place_label ?? "" };

  /** The app this board belongs to, when it is an app's board. */
  const boardApp = home.place.startsWith("app:") ? home.place.slice(4) : null;

  /** This board's app as an attachment, on an app's board. */
  const boardAttachment = boardApp
    ? { platform: CURRENT_PLATFORM, target: boardApp, label: home.label || appLabel(boardApp) }
    : null;
  const paper = createPaper ?? composeColor;
  const showOnDesktop = createOnDesktop ?? boardApp === null;

  // New note: placed where it is made: on the Desktop board it is shown
  // on desktop; on an app's board it is attached to that app. From the search
  // field it carries the typed title, the row's paper and its switch.
  function dismissUndo() {
    if (undoTimer.current) clearTimeout(undoTimer.current);
    undoTimer.current = null;
    setUndo(null);
  }

  /** A line at the foot for a few seconds: a save that didn't take. */
  function say(message: string) {
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    setNotice(message);
    noticeTimer.current = setTimeout(() => setNotice(null), NOTICE_MS);
  }

  function setTidiedBoard(key: string, on: Tidied | null) {
    setTidied((current) => {
      const others = Object.fromEntries(Object.entries(current).filter(([other]) => other !== key));
      return on ? { ...others, [key]: on } : others;
    });
  }

  /** Any other change to the board ends Tidy's columns and its Undo. */
  function boardChanged() {
    setTidiedBoard(boardKey, null);
    dismissUndo();
  }

  // Tidy: every card on this board into columns by its first tag, or by app
  // with several ticked in Filter, saved at once (V12, `set_board_layout`),
  // the view zoomed out to show them all if they run past the screen; the
  // toast offers Undo for 5 s, the button turns it off for as long as it is on.
  async function tidy() {
    if (!data || notes.length === 0) return;
    // A long column wraps after the rows that fit at 75 %.
    const rows = tidyRows(canvasRef.current.screen);
    const layout = tidiesByApp
      ? tidyByApp(
          notes.map((note) => ({ id: note.id, app: pickedApp(note, tagsByNote.get(note.id) ?? [], picked) })),
          rows,
        )
      : tidyLayout(
          notes.map((note) => ({ id: note.id, tags: tagsByNote.get(note.id) ?? [] })),
          rows,
        );
    const message = tidyMessage(notes.length, layout.columns.length, tidiesByApp ? "app" : "tag");
    const snapshot: TidySnapshot = {
      message,
      cards: notes.map((note) => ({
        id: note.id,
        x: note.card.x,
        y: note.card.y,
        width: note.card.width,
        height: note.card.height,
        placed: note.placed,
      })),
    };
    const spots: BoardSpot[] = layout.spots.map((spot) => ({
      noteId: spot.id,
      x: spot.x,
      y: spot.y,
      width: TIDY.card.width,
      height: TIDY.card.height,
    }));
    try {
      await (await platform()).setBoardLayout(monitor, spots, []);
    } catch {
      say("Pinlo couldn't tidy the board. Nothing moved.");
      return;
    }
    await loadNotes();
    setView(fitView(layout.extent, canvasRef.current.screen, TIDY_FIT_MARGIN, BOARD_FOOT));
    setTidiedBoard(boardKey, { columns: layout.columns, before: snapshot });
    dismissUndo();
    setUndo(snapshot);
    undoTimer.current = setTimeout(() => setUndo(null), UNDO_MS);
  }

  // Every card back where it was before Tidy: one that had a spot gets it
  // back, size and all; one that had none goes back to the row. A note that
  // has left the board since is passed over (the shell refuses a layout with
  // one in it). `exact`: those keep the row's spots too, or the row would
  // close up where a card was dragged out of it.
  async function putBack(snapshot: TidySnapshot, exact = false) {
    const cards = snapshot.cards.filter((card) => boardIds.has(card.id)).map((card) => ({ ...card, placed: card.placed || exact }));
    const positions: BoardSpot[] = cards
      .filter((card) => card.placed)
      .map((card) => ({ noteId: card.id, x: card.x, y: card.y, width: card.width, height: card.height }));
    const cleared = cards.filter((card) => !card.placed).map((card) => card.id);
    await (await platform()).setBoardLayout(monitor, positions, cleared);
  }

  // Undo, and Tidy's button while it is on.
  async function undoTidy(snapshot: TidySnapshot) {
    dismissUndo();
    try {
      // With places ticked no spot is saved, so every card can have one.
      await putBack(snapshot, picked.length > 0);
    } catch {
      say("Pinlo couldn't undo Tidy. The cards stay where Tidy put them.");
      return;
    }
    boardChanged();
    fitPendingRef.current = true;
    await loadNotes();
  }

  // New note (the bar's button too since F1.8, which retired the board's
  // small paper): the main app's Add overlay, Simple or
  // Complex, placed where it is made: Show on desktop on on the Desktop board;
  // on an app's board the saved note is attached to that app.
  function openAddForm() {
    boardChanged();
    setPlacesOpen(false);
    setFilterOpen(false);
    const overlay = useOverlay.getState();
    overlay.add(composeColor);
    const draft = useOverlay.getState().addDraft;
    if (draft) overlay.setAddDraft({ ...draft, on_desktop: boardApp === null });
    const attachment = boardAttachment;
    overlay.setAfterAdd(
      attachment
        ? async (created) => (await useNotes.getState().updateNote({ id: created.id, attach: attachment })) !== null
        : null,
      attachment?.label,
    );
  }

  // Search's create row makes the note at once (Enter), then opens it in the
  // Edit overlay.
  async function createNamed(options: { title: string; color: string; onDesktop: boolean }) {
    boardChanged();
    const host = await platform();
    const created = await host.createNote({
      kind: "simple",
      title: options.title,
      body_md: "",
      color: options.color,
      on_desktop: options.onDesktop,
    });
    const placed = boardAttachment ? await host.updateNote({ id: created.id, attach: boardAttachment }) : created;
    useNotes.setState((state) => ({ notes: [placed, ...state.notes] }));
    editNote(placed);
    await loadNotes();
  }

  function clearSearch() {
    setQuery("");
    setHits(null);
    setCreatePaper(null);
    setCreateOnDesktop(null);
  }

  async function createFromSearch() {
    const title = query.trim();
    if (title === "") return;
    clearSearch();
    await createNamed({ title, color: paper, onDesktop: showOnDesktop });
  }

  // Enter makes the note when nothing on this board matches, and opens the
  // first match when something does; Tab cycles the create row's paper; Esc
  // clears the field (and, like every Esc here, never leaves focus mode).
  function handleSearchKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    const searching = query.trim() !== "";
    if (event.key === "Escape" && searching) {
      event.preventDefault();
      event.stopPropagation();
      clearSearch();
    } else if (event.key === "Enter" && searching && hits !== null) {
      event.preventDefault();
      const first = notes.find((note) => onBoardMatches.has(note.id));
      if (first) viewNote(first, visibleNotes);
      else void createFromSearch();
    } else if (event.key === "Tab" && searching && hits !== null && onBoardMatches.size === 0) {
      event.preventDefault();
      setCreatePaper(cyclePaper(paper, event.shiftKey ? -1 : 1));
    }
  }

  // Add here: on an app's board the note is attached to the app; on
  // the Desktop board it is shown on desktop. Either way it floats here now.
  async function addHere(note: Note) {
    boardChanged();
    const host = await platform();
    await host.updateNote(boardAttachment ? { id: note.id, attach: boardAttachment } : { id: note.id, on_desktop: true });
    await loadNotes();
  }

  // The drop-down shows one place, so choosing in it lets go of the places
  // ticked in Filter (and so does Filter's Clear, back to the drop-down's).
  async function switchPlace(place: string) {
    setPlacesOpen(false);
    if (place === data?.place && picked.length === 0) return;
    dismissUndo();
    if (picked.length > 0) setTidiedBoard(PICKED_BOARD, null);
    setCreateOnDesktop(null);
    fitPendingRef.current = true;
    await (await platform()).setFocusPlace(place);
    await loadNotes();
  }

  // Filter's Apps: the ticked places' notes together. Another tick turns
  // Tidy off for them, so its columns aren't left with other cards among
  // them; what it did to a place's own board stands.
  async function pickPlace(place: string, on: boolean) {
    const tidy = tidied[PICKED_BOARD];
    dismissUndo();
    setTidiedBoard(PICKED_BOARD, null);
    setCreateOnDesktop(null);
    // Not put back, the cards only stay where Tidy left them.
    if (tidy) await putBack(tidy.before).catch(() => undefined);
    fitPendingRef.current = true;
    await (await platform()).pickFocusPlace?.(place, on);
    await loadNotes();
  }

  // Ctrl Shift Alt N while the board is open: its own New note.
  const openAddRef = useRef(openAddForm);
  useLayoutEffect(() => {
    openAddRef.current = openAddForm;
  });
  useEffect(() => {
    let unsubscribe: (() => void) | null = null;
    let cancelled = false;
    void platform()
      .then((host) => host.onNewNoteRequested(() => openAddRef.current()))
      .then((off) => {
        if (cancelled) off();
        else unsubscribe = off;
      });
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, []);

  // ---- Focus mode on every screen ----
  // Each screen is a board with its own cards. A card dragged off this
  // window lands on the screen under the pointer: that window draws its
  // outline while it is held there, then takes it where it is let go.
  const [ghost, setGhost] = useState<(BoardGhost & { at?: { left: number; top: number } }) | null>(null);
  const viewRef = useRef(view);
  /** What the other screens are being told: one call at a time, then the latest. */
  const hoverRef = useRef<{ busy: Promise<void> | null; next?: BoardGhost | null }>({ busy: null });
  const sayRef = useRef(say);
  useLayoutEffect(() => {
    viewRef.current = view;
    sayRef.current = say;
  });

  useEffect(() => {
    const offs: Array<() => void> = [];
    let cancelled = false;
    const keep = (off: (() => void) | undefined) => {
      if (!off) return;
      if (cancelled) off();
      else offs.push(off);
    };
    void platform().then(async (host) => {
      // The place changed, a card changed screens, or a note, tag or
      // reminder was written elsewhere while the board is open.
      keep(
        await host.onBoardChanged?.(() => {
          void loadNotes();
          void loadTags();
          void loadReminders();
        }),
      );
      keep(await host.onBoardGhost?.((next) => setGhost(next)));
      keep(
        await host.onBoardCardArrived?.((arrival) => {
          // Whole on this screen, and drawn there until the board has it.
          const shown = visibleRect(viewRef.current, canvasRef.current.screen);
          const corner = cardCorner(arrival, viewRef.current);
          const left = Math.round(Math.max(shown.left, Math.min(corner.left, shown.right - arrival.width)));
          const top = Math.round(Math.max(shown.top, Math.min(corner.top, shown.bottom - arrival.height)));
          setGhost({ ...arrival, at: { left, top } });
          // Saving it here moves it to this screen; the shell then tells
          // every window, this one included, to reload.
          host
            .moveBoardCard(monitor, arrival.noteId, left, top, null, null)
            .catch(() => sayRef.current("Pinlo couldn't move that card to this screen. It's back where it was."))
            .then(loadNotes)
            .finally(() => setGhost(null));
        }),
      );
    });
    return () => {
      cancelled = true;
      offs.forEach((off) => off());
    };
  }, [loadNotes, loadTags, loadReminders, monitor]);

  const dragOutside = useCallback(
    (ghost: BoardGhost | null) => {
      const hover = hoverRef.current;
      hover.next = ghost;
      if (hover.busy) return;
      const send = async () => {
        const host = await platform();
        while (hover.next !== undefined) {
          const next = hover.next;
          delete hover.next;
          await Promise.resolve(host.boardDragHover?.(monitor, next)).catch(() => undefined);
        }
      };
      hover.busy = send().finally(() => {
        hover.busy = null;
      });
    },
    [monitor],
  );

  const dropOutside = useCallback(
    async (ghost: BoardGhost): Promise<boolean> => {
      // Nothing said about the drag may arrive after the drop.
      const hover = hoverRef.current;
      delete hover.next;
      await hover.busy;
      const host = await platform();
      return (await host.boardDragDrop?.(monitor, ghost)) ?? false;
    },
    [monitor],
  );

  // The board catches up when an overlay closes: an edit, a new note, a
  // card trashed or archived from View.
  const previousMode = useRef(overlayMode);
  useEffect(() => {
    if (previousMode.current !== "none" && overlayMode === "none") void loadNotes();
    previousMode.current = overlayMode;
  }, [overlayMode, loadNotes]);

  // A card's spot is its own on this board (V12), never the note's square.
  // A save that doesn't take puts the card back and says so.
  async function persistCard(note: FocusNote, box: CardBox, resized: boolean) {
    boardChanged();
    const setCard = (card: FocusNote["card"], placed: boolean) =>
      setNotes((current) => current.map((n) => (n.id === note.id ? { ...n, card, placed } : n)));
    // It has a spot of its own from here on: without `placed`, Tidy's undo
    // sent a card dragged just before it back to the row.
    setCard({ x: box.left, y: box.top, width: box.width, height: box.height }, true);
    try {
      await (await platform()).moveBoardCard(
        monitor,
        note.id,
        box.left,
        box.top,
        resized ? box.width : null,
        resized ? box.height : null,
      );
    } catch {
      setCard(note.card, note.placed);
      say(
        resized
          ? "Pinlo couldn't save that card's size. It's back as it was."
          : "Pinlo couldn't save where that card went. It's back where it was.",
      );
    }
  }

  // Attach to app…: a tag carries one attachment,
  // so choosing an app makes it that app's attachment tag; Detach makes it a
  // normal tag again. Its notes may now float on another board: reloaded.
  async function attachTag(tag: Tag, attachment: Attachment | null) {
    boardChanged();
    await upsertTag(withAttachment(tag, attachment));
    await loadNotes();
  }

  // The Places menu: it opens on the current place; the arrows,
  // Home and End move through it, a letter goes to the next place starting
  // with it, Esc closes it back onto the chip, Tab closes it and moves on.
  useEffect(() => {
    if (!placesOpen) return;
    const menu = placesMenuRef.current;
    const current = menu?.querySelector<HTMLElement>('[aria-checked="true"]') ?? menu?.querySelector<HTMLElement>('[role="menuitemradio"]');
    current?.focus();
  }, [placesOpen]);

  function onPlacesKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    const items = Array.from(placesMenuRef.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"]') ?? []);
    if (items.length === 0) return;
    const at = items.indexOf(document.activeElement as HTMLElement);
    let next = -1;
    if (event.key === "ArrowDown") next = (at + 1) % items.length;
    else if (event.key === "ArrowUp") next = (at - 1 + items.length) % items.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = items.length - 1;
    else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setPlacesOpen(false);
      placesChipRef.current?.focus();
      return;
    } else if (event.key === "Tab") {
      setPlacesOpen(false);
      return;
    } else if (event.key.length === 1 && event.key.trim() !== "" && !event.ctrlKey && !event.altKey && !event.metaKey) {
      const letter = event.key.toLowerCase();
      for (let step = 1; step <= items.length; step++) {
        const candidate = items[(at + step) % items.length];
        if (candidate?.dataset.placeLabel?.toLowerCase().startsWith(letter)) {
          next = (at + step) % items.length;
          break;
        }
      }
    }
    if (next < 0) return;
    event.preventDefault();
    items[next]?.focus();
  }

  function clearFilter() {
    setAlsoInAppOnly(false);
    setHasReminderOnly(false);
    setTagIds(new Set());
    if (data && picked.length > 0) void switchPlace(data.place);
  }

  const tagsByNote = useTagsByNote(tags, noteTags);

  // Search doubles as create: the board's cards that match stay
  // bright and the rest dim; matches that don't float here are listed apart.
  const matchedNotes = hits ? boardHits(hits, query) : [];
  const boardIds = new Set(notes.map((note) => note.id));
  const onBoardMatches = new Set(matchedNotes.filter((note) => boardIds.has(note.id)).map((note) => note.id));
  const offBoardMatches = matchedNotes
    .filter((note) => !boardIds.has(note.id))
    .map((note) => ({ note, tags: tagsByNote.get(note.id) ?? [] }));
  const searching = query.trim() !== "" && hits !== null;

  // Filter shows only the cards that pass every ticked Show only, and, when
  // tags are ticked, carry one of them.
  const hasReminder = (note: FocusNote) => remindersForNote(upcomingReminders, note.id).length > 0;
  const visibleNotes = notes.filter((note) => {
    if (alsoInAppOnly && !note.also_in) return false;
    if (hasReminderOnly && !hasReminder(note)) return false;
    if (tagIds.size > 0 && !(tagsByNote.get(note.id) ?? []).some((tag) => tagIds.has(tag.id))) return false;
    return true;
  });
  const filtering = alsoInAppOnly || hasReminderOnly || tagIds.size > 0 || picked.length > 0;

  // Below BAR_NARROW_BELOW the bar's words go; if it still meets
  // the "Focus is on" card (a long place name), the card drops under the bar.
  // Its left edge is the same either way, so the measure holds when it has.
  useLayoutEffect(() => {
    const bar = barRef.current?.getBoundingClientRect();
    const card = indicatorRef.current?.getBoundingClientRect();
    if (!bar || !card || bar.width === 0 || card.width === 0) return;
    setIndicatorLow(bar.right + 8 > card.left);
  }, [data]);

  // What the wheel, the zoom bar and Fit go by: the board as last drawn.
  useLayoutEffect(() => {
    if (data) {
      canvasRef.current = {
        screen: { width: data.monitor.width / data.scale, height: data.monitor.height / data.scale },
        cards: notes.map(cardRect),
      };
    }
    shownRef.current = visibleNotes.map(cardRect);
  });

  if (error) {
    // The window is transparent, so a solid box keeps this readable.
    return (
      <p role="alert" className="m-4 w-fit rounded-lg bg-black/80 p-4 text-sm text-white backdrop-blur-sm">
        {error}
      </p>
    );
  }
  if (!data) return null;

  /** The board goes with the pointer from here. */
  function startPan(event: ReactPointerEvent<HTMLDivElement>) {
    panRef.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, origin: view, moved: false };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }

  const screenSize = { width: data.monitor.width / data.scale, height: data.monitor.height / data.scale };
  const furthestOut = leastZoom(notes.map(cardRect), screenSize);
  const bounds = visibleRect(view, screenSize);
  const placeIsApp = data.place.startsWith("app:");
  // The places Filter lists: none where the host can't show several, or
  // where no app has a note yet.
  const pickable = canPick && data.places.some((place) => place.place.startsWith("app:")) ? data.places : [];
  const narrowBar = screenSize.width < BAR_NARROW_BELOW;
  // "N more below": the cards past the screen's foot in this view.
  const shownRects = visibleNotes.map(cardRect);
  const below = data.board && overlayMode === "none" ? cardsBelow(view, shownRects, screenSize) : 0;

  return (
    <div
      role="presentation"
      // The middle button (the wheel) pans, from anywhere on the board, a card
      // included; not over the bar, its sheets or a note
      // overlay. The left button keeps its meanings: a card drags, a click
      // on the glass closes.
      onPointerDown={(event) => {
        if (event.button !== 1 || !data.board || overlayMode !== "none") return;
        const target = event.target as Element;
        if (target.closest('[role="toolbar"], [data-focus-search], [data-focus-filter]')) return;
        event.preventDefault();
        startPan(event);
      }}
      // With Space held the main button pans too, before a card or a button
      // under it hears of the press.
      onPointerDownCapture={(event) => {
        grabbedRef.current.click = false;
        if (!grabbing || event.button !== 0 || !data.board || overlayMode !== "none") return;
        const target = event.target as Element;
        if (target.closest(NOT_GRABBED)) return;
        event.preventDefault();
        event.stopPropagation();
        grabbedRef.current = { click: true, key: true };
        startPan(event);
      }}
      onClickCapture={(event) => {
        if (!grabbedRef.current.click) return;
        grabbedRef.current.click = false;
        event.preventDefault();
        event.stopPropagation();
      }}
      // No browser autoscroll on a middle press.
      onMouseDown={(event) => {
        if (event.button === 1) event.preventDefault();
      }}
      onPointerMove={(event) => {
        const pan = panRef.current;
        if (!pan || pan.pointerId !== event.pointerId) return;
        const dx = event.clientX - pan.x;
        const dy = event.clientY - pan.y;
        if (!pan.moved && Math.abs(dx) <= 3 && Math.abs(dy) <= 3) return;
        pan.moved = true;
        setPanning(true);
        markMoved();
        setView(settle({ ...pan.origin, x: pan.origin.x + dx, y: pan.origin.y + dy }));
      }}
      onPointerUp={(event) => {
        if (!panRef.current || panRef.current.pointerId !== event.pointerId) return;
        panRef.current = null;
        setPanning(false);
        event.currentTarget.releasePointerCapture?.(event.pointerId);
      }}
      onPointerCancel={() => {
        panRef.current = null;
        setPanning(false);
      }}
      onClick={(event) => {
        if (event.target !== event.currentTarget) return;
        if (placesOpen || filterOpen) {
          setPlacesOpen(false);
          setFilterOpen(false);
          return;
        }
        // The tap that ends a scroll or a pinch is not a click on the glass.
        if (justMoved()) return;
        const mountedAt = mountedAtRef.current;
        if (mountedAt === null || Date.now() - mountedAt < BACKDROP_CLICK_GRACE_MS) return;
        void exit();
      }}
      data-testid="focus-backdrop"
      className={`relative h-screen w-screen overflow-hidden ${panning ? "focus-grabbing" : grabbing ? "focus-grab" : ""}`}
      // Rounded corners, 2.5 % of the screen's shorter side:
      //  27 px on a 1080-tall screen, 40 px on a 1600-tall one.
      // The window is transparent, so the desktop shows live in the corners.
      // The window itself is rounded to the same radius by a region,
      // so a click in a corner reaches whatever is behind.
      style={{ background: "var(--color-focus-glass)", borderRadius: "2.5vmin" }}
    >
      {/*
       * The board's corner hint while the board itself has
       * focus. First in the page and on no layer of its own, so a card that
       * sits in the corner is drawn over it, never under it.
       */}
      {data.board && (
        <ShortcutHint
          show={boardFocused && overlayMode === "none"}
          keys={["/ search", "Space drag to move", "Ctrl+0 reset zoom"]}
          ink="var(--color-focus-hint)"
          className="absolute"
          style={{ right: "3.5vmin", bottom: "2.5vmin" }}
        />
      )}
      {(data.bar ?? data.board) && (
        <div
          ref={barRef}
          role="toolbar"
          aria-label="Focus mode"
          className="focus-bar absolute left-1/2 z-40 flex -translate-x-1/2 items-center"
        >
          <div className="relative">
            <BarButton
              buttonRef={placesChipRef}
              label={`Place: ${boardLabel}. Switch place`}
              haspopup
              expanded={placesOpen}
              onClick={() => {
                setFilterOpen(false);
                setPlacesOpen((open) => !open);
              }}
              style={{ minWidth: 119, maxWidth: 200, justifyContent: "flex-start", padding: "0 10px 0 12px", gap: 7, fontWeight: 700 }}
            >
              {picked.length > 0 ? (
                // Filter's doing, not the drop-down's: its icon.
                <FilterIcon size={16} className="shrink-0" />
              ) : placeIsApp ? (
                <CodeIcon size={16} className="shrink-0" />
              ) : (
                <MonitorIcon size={16} className="shrink-0" />
              )}
              {picked.length > 1 ? (
                // The first name gives way, so "+ Word" or "+ 2 more" is read.
                <span className="flex min-w-0 flex-1 gap-1 text-left">
                  {picksParts(picked.map((place) => place.label)).map((part, index) => (
                    <span key={part} className={`truncate ${index === 0 ? "min-w-0" : "shrink-0"}`} style={index === 0 ? undefined : { maxWidth: "55%" }}>
                      {part}
                    </span>
                  ))}
                </span>
              ) : (
                <span className="min-w-0 flex-1 truncate text-left">{boardLabel}</span>
              )}
              <ChevronDownIcon size={13} className="shrink-0" />
            </BarButton>
            {placesOpen && (
              <div
                ref={placesMenuRef}
                role="menu"
                aria-label="Places"
                onKeyDown={onPlacesKeyDown}
                className="focus-panel absolute top-full left-0 mt-2 w-60"
              >
                {data.places.map((place) => {
                  const current = place.place === data.place && picked.length === 0;
                  return (
                    <button
                      key={place.place}
                      type="button"
                      role="menuitemradio"
                      tabIndex={current ? 0 : -1}
                      aria-checked={current}
                      // Each place says how many notes it holds.
                      aria-label={`${place.label}, ${place.count === 1 ? "1 note" : `${place.count} notes`}`}
                      data-place-label={place.label}
                      onClick={() => void switchPlace(place.place)}
                      className="focus-menu-item"
                    >
                      {place.icon ? (
                        <img src={place.icon} alt="" width={18} height={18} className="focus-menu-icon shrink-0" />
                      ) : place.place.startsWith("app:") ? (
                        <CodeIcon size={15} />
                      ) : (
                        <MonitorIcon size={15} />
                      )}
                      <span className="min-w-0 flex-1 truncate text-left">{place.label}</span>
                      {current && <span aria-hidden="true">•</span>}
                      <span aria-hidden="true" className="focus-menu-count">
                        {place.count}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="focus-tip-host relative">
            <button
              type="button"
              onClick={() => openAddForm()}
              className={`focus-bar-primary ${narrowBar ? "focus-bar-icon" : ""}`}
              aria-label={boardApp ? `New note attached to ${home.label}` : "New note on the desktop"}
              aria-haspopup="dialog"
            >
              <PlusIcon size={17} />
              {!narrowBar && "New note"}
            </button>
            {narrowBar && <BarTip>New note</BarTip>}
          </div>

          <div className="relative">
            <label {...searchFocusProps} title="Search notes (/)" className="focus-bar-field" style={narrowBar ? { width: 300 } : undefined}>
              <SearchIcon size={17} className="shrink-0" />
              <input
                ref={searchRef}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={handleSearchKeyDown}
                placeholder={narrowBar ? "Search or create" : "Search, or type and press Enter to create"}
                aria-label="Search notes"
                type="text"
                className="min-w-0 flex-1 bg-transparent outline-none"
              />
              <kbd className="focus-keycap">/</kbd>
            </label>
            {searching && (
              <SearchPanel
                onBoard={onBoardMatches.size}
                query={query}
                paper={paper}
                showOnDesktop={showOnDesktop}
                onToggleShowOnDesktop={() => setCreateOnDesktop(!showOnDesktop)}
                onCreate={() => void createFromSearch()}
                offBoard={offBoardMatches}
                boardApp={boardApp ? home.label : null}
                onAddHere={(note) => void addHere(note)}
                fieldFocused={searchFocused}
              />
            )}
          </div>

          <div className="focus-tip-host relative">
            <BarButton
              label="Filter notes"
              pressed={filterOpen || filtering}
              onClick={() => {
                setPlacesOpen(false);
                setFilterOpen((open) => !open);
              }}
              style={{ width: narrowBar ? 40 : 81, padding: narrowBar ? 0 : undefined }}
            >
              <FilterIcon size={16} />
              {!narrowBar && "Filter"}
            </BarButton>
            {narrowBar && !filterOpen && <BarTip>Filter</BarTip>}
            {filterOpen && (
              <FilterPanel
                alsoInApp={alsoInAppOnly}
                hasReminder={hasReminderOnly}
                alsoInAppCount={notes.filter((note) => note.also_in).length}
                hasReminderCount={notes.filter(hasReminder).length}
                onAlsoInApp={setAlsoInAppOnly}
                onHasReminder={setHasReminderOnly}
                places={pickable}
                picks={data.picks}
                onPick={(place, on) => void pickPlace(place, on)}
                tags={[...tags].sort((a, b) => a.name.localeCompare(b.name))}
                tagIds={tagIds}
                onTag={(id, on) =>
                  setTagIds((current) => {
                    const next = new Set(current);
                    if (on) next.add(id);
                    else next.delete(id);
                    return next;
                  })
                }
                onClear={clearFilter}
                onAttach={(tag, attachment) => void attachTag(tag, attachment)}
              />
            )}
          </div>

          <div className="focus-tip-host relative">
            <BarButton
              label={`Tidy: line the board up into columns by ${tidiesByApp ? "app" : "tag"}`}
              pressed={tidyColumns !== null}
              onClick={() => {
                setPlacesOpen(false);
                setFilterOpen(false);
                const on = tidied[boardKey];
                void (on ? undoTidy(on.before) : tidy());
              }}
              style={{ width: narrowBar ? 40 : 73, padding: narrowBar ? 0 : undefined }}
            >
              <GridIcon size={16} />
              {!narrowBar && "Tidy"}
            </BarButton>
            {narrowBar && <BarTip>Tidy</BarTip>}
          </div>

          {/* The ✕ says what it does (the maintainer's choice of 2026-10-06
              stands: it leaves focus mode and turns the desktop notes off),
              and its tooltip shows to the keyboard as well as the mouse. */}
          <div className="focus-tip-host relative">
            <button
              type="button"
              onClick={() => void leave(false)}
              aria-describedby="focus-hide-notes-tip"
              className="focus-bar-button focus-bar-hide"
            >
              <CloseIcon size={18} />
              Hide notes
            </button>
            <span id="focus-hide-notes-tip" role="tooltip" className="focus-tip focus-tip-wide">
              Leaves focus mode and hides the desktop notes. The Drawer shows them again.
            </span>
          </div>
        </div>
      )}

      {(data.bar ?? data.board) && (
        <FocusIndicator
          innerRef={indicatorRef}
          low={indicatorLow}
          place={boardLabel}
          count={notes.length}
          onOff={() => void leave(true)}
        />
      )}

      {data.board && (
        // The canvas: the cards, drawn at the view's zoom and pan. It takes
        // no clicks itself, so empty glass under it still pans and exits.
        <div
          data-board-canvas
          className="pointer-events-none absolute top-0 left-0"
          style={{
            width: 0,
            height: 0,
            transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`,
            transformOrigin: "0 0",
          }}
        >
        {tidyColumns?.map((column) => (
          <div key={column.label}>
            <p className="focus-tidy-head absolute" style={{ left: column.x, top: TIDY.headerTop }}>
              <span>{column.label}</span>
              <span className="focus-tidy-count"> · {column.count}</span>
            </p>
            {column.span > 1 && (
              // A wrapped column's cards, under its one header.
              <div
                aria-hidden="true"
                className="focus-tidy-rule absolute"
                style={{
                  left: column.x,
                  top: TIDY.headerTop + 27,
                  width: column.span * TIDY.columnStep - (TIDY.columnStep - TIDY.card.width),
                }}
              />
            )}
          </div>
        ))}
        {visibleNotes.map((note) => {
          const reminder = remindersForNote(upcomingReminders, note.id)[0] ?? null;
          return (
            <BoardCard
              key={note.id}
              note={note}
              tags={tagsByNote.get(note.id) ?? []}
              bounds={bounds}
              zoom={view.zoom}
              onHold={holdCard}
              upright={tidyColumns !== null}
              dimmed={searching && !onBoardMatches.has(note.id)}
              reminder={reminder}
              now={now}
              onOpen={() => viewNote(note, visibleNotes)}
              onMove={(left, top) =>
                void persistCard(note, { left, top, width: note.card.width, height: note.card.height }, false)
              }
              onResize={(width, height) =>
                void persistCard(note, { left: note.card.x, top: note.card.y, width, height }, true)
              }
              onSnooze={(preset) => {
                if (reminder) void snoozeReminder(reminder.id, preset);
              }}
              onComplete={() => {
                if (reminder) void completeReminder(reminder.id);
              }}
              sidesAt={data.all_screens ? (x, y) => openSides(x, y, screenSize, data.others ?? []) : undefined}
              onDragOutside={
                data.all_screens ? (at) => dragOutside(at && ghostOf(note, tagsByNote.get(note.id) ?? [], at)) : undefined
              }
              onDropOutside={
                data.all_screens ? (at) => dropOutside(ghostOf(note, tagsByNote.get(note.id) ?? [], at)) : undefined
              }
            />
          );
        })}
        {ghost?.face && (
          // A card being dragged in from another screen: the card itself, as
          // much of it as is over this one.
          <div
            data-board-ghost={ghost.noteId}
            aria-hidden="true"
            className="focus-board-ghost absolute"
            style={ghost.at ?? cardCorner(ghost, view)}
          >
            <BoardCard
              note={{ ...ghost.face.note, card: { ...ghost.face.note.card, x: 0, y: 0 } }}
              tags={ghost.face.tags}
              bounds={bounds}
              zoom={view.zoom}
              carried
              reminder={null}
              now={now}
              onOpen={NOTHING}
              onMove={NOTHING}
              onResize={NOTHING}
              onSnooze={NOTHING}
              onComplete={NOTHING}
            />
          </div>
        )}
        </div>
      )}

      {data.board && notes.length === 0 && (
        // An empty board says so, on a sheet the glass can't wash out.
        <div data-focus-empty className="focus-empty absolute">
          <p className="focus-empty-title">Nothing on this board yet</p>
          <p className="focus-empty-line">New note puts one here.</p>
        </div>
      )}

      {below > 0 && (
        <button
          type="button"
          data-more-below
          onClick={() => glideTo((from) => settle(panBelow(from, shownRects, screenSize)))}
          className="focus-more-below absolute left-1/2 -translate-x-1/2"
        >
          <ArrowDownIcon size={17} />
          {below} more below
        </button>
      )}

      {data.board && notice && (
        <div role="alert" data-board-notice className="focus-toast focus-notice absolute left-1/2 -translate-x-1/2">
          <span>{notice}</span>
        </div>
      )}

      {data.board && undo && (
        <div role="status" data-tidy-toast className="focus-toast absolute left-1/2 -translate-x-1/2">
          <span className="truncate">{undo.message}</span>
          <button type="button" onClick={() => void undoTidy(undo)}>
            Undo
          </button>
        </div>
      )}

      {data.board && (
        <div role="group" aria-label="Board view" className="focus-zoom absolute">
          <ZoomButton
            label="Zoom out"
            tip="Zoom out (Ctrl −)"
            off={view.zoom <= furthestOut + 0.001}
            onClick={() => zoomTo((zoom, least) => zoomStop(zoom, -1, least))}
          >
            −
          </ZoomButton>
          <ZoomButton
            label={`Reset the view to 100 % (now ${Math.round(view.zoom * 100)} %)`}
            tip="Back to 100 % (Ctrl 0)"
            off={isHome(view)}
            onClick={() => glideTo(() => HOME_VIEW)}
            wide
          >
            <span aria-live="polite">{Math.round(view.zoom * 100)} %</span>
          </ZoomButton>
          <ZoomButton
            label="Zoom in"
            tip="Zoom in (Ctrl +)"
            off={view.zoom >= MAX_ZOOM}
            onClick={() => zoomTo((zoom, least) => zoomStop(zoom, 1, least))}
          >
            +
          </ZoomButton>
          <span aria-hidden="true" className="focus-zoom-line" />
          <ZoomButton label="Fit every note on the screen" tip="Fit every note on the screen (Ctrl 9)" onClick={showAll}>
            Fit
          </ZoomButton>
        </div>
      )}

      {data.board && <NoteOverlay />}
      {/* Archive / Move to trash from a card's View or Edit: the shared Undo. */}
      {data.board && !undo && <SharedUndoToast />}
    </div>
  );
}

/**
 * "Focus is on" (in place of the bar's Focused / Unfocused
 * switch): a card in the status card's place and measures — the one the
 * Unfocused overlay shows when an app comes to the front (220 wide, 24 in
 * from the top, 20 from the right, radius 9, a bold heading over a muted
 * line) — that stays while focus mode is on. Its × turns focus off as
 * Unfocused did: the glass drops and the squares stay (`leaveFocus(true)`).
 * The bar's ✕ still closes focus mode and hides the desktop notes.
 */
function FocusIndicator({
  place,
  count,
  onOff,
  low,
  innerRef,
}: {
  place: string;
  count: number;
  onOff: () => void;
  /** Under the bar, where the two would still meet on a narrow screen. */
  low: boolean;
  innerRef: React.RefObject<HTMLElement | null>;
}) {
  return (
    <section
      ref={innerRef}
      aria-label="Focus is on"
      data-focus-indicator
      className="focus-indicator absolute z-40"
      style={low ? { top: INDICATOR_LOW_TOP } : undefined}
    >
      <span aria-hidden="true" className="focus-indicator-dot" />
      <div className="min-w-0 flex-1">
        <p className="focus-indicator-title">Focus is on</p>
        <p className="focus-indicator-line break-words">
          {place} board · <span className="whitespace-nowrap">{count === 1 ? "1 note" : `${count} notes`}</span>
        </p>
      </div>
      <button
        type="button"
        onClick={onOff}
        aria-label="Turn focus off"
        title="Turn focus off (the desktop notes stay)"
        className="focus-indicator-close"
      >
        <CloseIcon size={14} />
      </button>
    </section>
  );
}

/**
 * A plain button of the bar (40 tall, as drawn). It used to have a greyed
 * "Coming soon" state; nothing used it, and the free Windows release shows
 * no unfinished features, so it was taken out.
 */
function BarButton({
  buttonRef,
  label,
  pressed,
  haspopup,
  expanded,
  onClick,
  style,
  children,
}: {
  buttonRef?: React.Ref<HTMLButtonElement>;
  label: string;
  pressed?: boolean;
  haspopup?: boolean;
  expanded?: boolean;
  onClick?: () => void;
  style?: React.CSSProperties;
  children: ReactNode;
}) {
  return (
    <button
      ref={buttonRef}
      type="button"
      aria-label={label}
      aria-pressed={pressed}
      aria-haspopup={haspopup ? "menu" : undefined}
      aria-expanded={haspopup ? expanded : undefined}
      onClick={onClick}
      className={`focus-bar-button ${pressed ? "focus-bar-button-on" : ""}`}
      style={style}
    >
      {children}
    </button>
  );
}

/**
 * An icon-only bar button's name, shown under it on hover and to the
 * keyboard. The button carries the same name itself.
 */
function BarTip({ children }: { children: ReactNode }) {
  return (
    <span aria-hidden="true" className="focus-tip">
      {children}
    </span>
  );
}

/** One of the zoom bar's buttons. At its end it goes quiet but keeps the keyboard's place (not `disabled`). */
function ZoomButton({
  label,
  tip,
  off = false,
  wide = false,
  onClick,
  children,
}: {
  label: string;
  tip: string;
  off?: boolean;
  wide?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <div className="focus-tip-host relative">
      <button
        type="button"
        aria-label={label}
        aria-disabled={off || undefined}
        onClick={off ? undefined : onClick}
        className={wide ? "focus-zoom-wide" : undefined}
      >
        {children}
      </button>
      <span aria-hidden="true" className="focus-tip focus-tip-above">
        {tip}
      </span>
    </div>
  );
}

/** As much of a note's words as a card can show: a drag sends them many times a second. */
const FACE_WORDS = 1000;

/** A card on its way to another screen. */
function ghostOf(note: FocusNote, tags: Tag[], at: Grip): BoardGhost {
  const face = { note: { ...note, body_md: note.body_md.slice(0, FACE_WORDS) }, tags };
  return { noteId: note.id, ...at, width: note.card.width, height: note.card.height, face };
}

/** A card another screen is dragging answers nothing here. */
const NOTHING = () => undefined;

/** Each note's tags, A–Z. */
function groupTags(tags: Tag[], noteTags: NoteTag[]): Map<string, Tag[]> {
  const byId = new Map(tags.map((tag) => [tag.id, tag]));
  const map = new Map<string, Tag[]>();
  for (const link of noteTags) {
    const tag = byId.get(link.tag_id);
    if (!tag) continue;
    map.set(link.note_id, [...(map.get(link.note_id) ?? []), tag]);
  }
  for (const list of map.values()) list.sort((a, b) => a.name.localeCompare(b.name));
  return map;
}

function useTagsByNote(tags: Tag[], noteTags: NoteTag[]): Map<string, Tag[]> {
  return useMemo(() => groupTags(tags, noteTags), [tags, noteTags]);
}

/** Where a card held `grab` in, under a pointer at client x, y, sits on a board seen in `view`. */
function cardCorner(arrival: BoardGhost, view: BoardView): { left: number; top: number } {
  return {
    left: Math.round(((arrival.x ?? 0) - view.x) / view.zoom - arrival.grabX),
    top: Math.round(((arrival.y ?? 0) - view.y) / view.zoom - arrival.grabY),
  };
}

/** A card's place on the board, as a rectangle. */
function cardRect(note: FocusNote): BoardRect {
  return { left: note.card.x, top: note.card.y, right: note.card.x + note.card.width, bottom: note.card.y + note.card.height };
}

/** What keeps its own presses while Space is held: the bars, the sheets and the cards outside the board. */
const NOT_GRABBED =
  '[role="toolbar"], [role="group"][aria-label="Board view"], [data-focus-search], [data-focus-filter], [data-focus-indicator], [data-tidy-toast], [data-more-below]';

/** Where focus is not "on the board": its bar, a sheet, a panel, a menu, a dialog or a field. */
const OFF_BOARD = '[role="toolbar"], [data-focus-search], [data-focus-filter], [role="menu"], [role="dialog"], [role="alertdialog"], input, textarea';

function onBoard(node: EventTarget | null): boolean {
  if (!(node instanceof Element) || node === document.body) return true;
  return node.closest(OFF_BOARD) === null;
}

/**
 * Whether the board itself has focus — nothing focused, or a card on it — for
 * its corner hint: the board's keys (/ and Ctrl+0) are heard at the window.
 */
function useBoardFocused(): boolean {
  const [on, setOn] = useState(() => onBoard(document.activeElement));
  useEffect(() => {
    const onIn = (event: FocusEvent) => setOn(onBoard(event.target));
    // Focus leaving for nothing (the body) is the board's again.
    const onOut = (event: FocusEvent) => setOn(onBoard(event.relatedTarget));
    document.addEventListener("focusin", onIn);
    document.addEventListener("focusout", onOut);
    return () => {
      document.removeEventListener("focusin", onIn);
      document.removeEventListener("focusout", onOut);
    };
  }, []);
  return on;
}
