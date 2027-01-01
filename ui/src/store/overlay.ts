import { create } from "zustand";

import { complexBody } from "../lib/checklist";
import { platform } from "../platform";
import { usePinSession } from "./pin";
import type { ChecklistItem, Note, NoteId, NoteKind, TagId, NoteImage } from "../types";

/**
 * Which note overlay is open.
 *
 * One overlay at a time, in one of three modes, all drawn over a blurred
 * main window:
 *
 *   view   read the note; the dock and E / P / A / Del act on it; the
 *          arrows (or ← →) step through the list it was opened from
 *   edit   the Simple or Complex editing form for an existing note
 *   add    the same forms for a note that does not exist yet — nothing is
 *          written until Save
 *
 * The note is held as a snapshot plus its id. Surfaces that show it re-read
 * the live copy from the notes store when they can (so an edit made in the
 * overlay shows everywhere), and fall back to the snapshot for a note outside
 * whatever slice that store currently holds (one opened from search, say).
 */
export type OverlayMode = "none" | "view" | "edit" | "add";

/** What the Add form starts with — Home's composer passes what was typed. */
export interface AddPrefill {
  kind?: NoteKind;
  title?: string;
  body_md?: string;
  color?: string;
}

/**
 * The fields a note form edits. The same shape for Add (held here, so Esc
 * can close the form without losing it — "Esc closes · draft is kept") and
 * for Edit (held by the form and saved as you type).
 */
export interface NoteFields {
  kind: NoteKind;
  title: string;
  body_md: string;
  checklist: ChecklistItem[];
  color: string;
  opacity: number;
  on_desktop: boolean;
  locked: boolean;
  /** The desktop square's emoji; null for the two letters. */
  emoji: string | null;
  /** The note's pictures, in order. */
  images: NoteImage[];
  /** Add only: a reminder to create alongside the note, as epoch ms. */
  reminder_at: number | null;
  /** Add only: the reminder repeats by this RRULE (null: once). */
  reminder_rrule: string | null;
  /**
   * Add only: the tags the note gets when it is saved. An
   * existing note's tags are written straight away by the tag picker.
   */
  tag_ids: TagId[];
}

export function fieldsOf(note: Note): NoteFields {
  return {
    kind: note.kind,
    title: note.title,
    // A Complex note's checklist is its Markdown tasks; one
    // still carrying a separate checklist from before has it folded in.
    body_md: note.kind === "complex" ? complexBody(note) : note.body_md,
    checklist: note.kind === "complex" ? [] : note.checklist,
    color: note.color,
    opacity: note.opacity,
    on_desktop: note.on_desktop,
    locked: note.locked,
    emoji: note.emoji ?? null,
    images: note.images ?? [],
    reminder_at: null,
    reminder_rrule: null,
    tag_ids: [],
  };
}

export function blankFields(color: string, prefill: AddPrefill = {}): NoteFields {
  return {
    kind: prefill.kind ?? "simple",
    title: prefill.title ?? "",
    body_md: prefill.body_md ?? "",
    checklist: [],
    color: prefill.color ?? color,
    opacity: 1,
    on_desktop: false,
    locked: false,
    emoji: null,
    images: [],
    reminder_at: null,
    reminder_rrule: null,
    tag_ids: [],
  };
}

/** True when a draft has nothing in it worth keeping. */
export function isEmptyDraft(fields: NoteFields): boolean {
  return (
    fields.title.trim() === "" &&
    fields.body_md.trim() === "" &&
    fields.checklist.length === 0 &&
    (fields.images ?? []).length === 0
  );
}

interface OverlayState {
  mode: OverlayMode;
  note: Note | null;
  /**
   * The list the note was opened from, in its on-screen order, for the View
   * overlay's previous / next. Empty when there is no list (search, a
   * reminder), in which case the arrows are not drawn.
   */
  siblings: Note[];
  /** The Add form's work in progress. Survives the form closing; cleared by Save or Discard. */
  addDraft: NoteFields | null;
  /**
   * Run on a note the Add form has just created, before it closes: the
   * Focused board attaches a note made on an app's board to that app.
   *  Set after `add`; cleared by `close`. Resolves to false when it
   * didn't take: the form then says so.
   */
  afterAdd: ((note: Note) => Promise<boolean>) | null;
  /** The app the note being added will stay with, as the form names it; null for none. Set with `afterAdd`. */
  addingFor: string | null;
  /**
   * The Edit form opens with its emoji field focused rather than the title
   * (Set emoji… from a desktop square's menu). Cleared by `close`.
   */
  focusEmoji: boolean;
  /**
   * One line the open form shows under its header: what didn't follow a Save,
   *  or the pictures that couldn't be added. Cleared by
   * `close`.
   */
  notice: string | null;

  view: (note: Note, siblings?: Note[]) => void;
  /**
   * `made`: the note the Add form has just made, which opens its Edit at
   * once, even locked: what was typed is already on screen.
   */
  edit: (note: Note, options?: { emoji?: boolean; made?: boolean; notice?: string }) => void;
  /**
   * Opens the Add form. With a prefill (something typed in Home's composer)
   * it starts a fresh draft from it; without one it reopens the kept draft,
   * or starts a blank one on `defaultColor`.
   */
  add: (defaultColor: string, prefill?: AddPrefill) => void;
  setAddDraft: (fields: NoteFields | null) => void;
  setAfterAdd: (hook: ((note: Note) => Promise<boolean>) | null, addingFor?: string | null) => void;
  setNotice: (notice: string | null) => void;
  /** Moves the View overlay to the note `offset` places along `siblings`. */
  step: (offset: 1 | -1) => void;
  close: () => void;
}

export const useOverlay = create<OverlayState>((set, get) => ({
  mode: "none",
  note: null,
  siblings: [],
  addDraft: null,
  afterAdd: null,
  addingFor: null,
  focusEmoji: false,
  notice: null,

  view: (note, siblings = []) => {
    markOpened(note.id);
    set({ mode: "view", note, siblings });
  },
  edit: (note, options) => {
    markOpened(note.id);
    // A locked note opens on its View, whose PIN prompt guards it, until the
    // PIN is entered on it, there and then: the form shows the body, so every
    // way in (Edit, E, a double-click, a square's peek) asks first.
    if (
      note.locked &&
      !options?.made &&
      !(get().note?.id === note.id && usePinSession.getState().unlockedNote === note.id)
    ) {
      set({ mode: "view", note, focusEmoji: false, notice: null });
      return;
    }
    set({
      mode: "edit",
      note,
      focusEmoji: options?.emoji === true,
      notice: options?.notice ?? null,
      ...(options?.made ? { afterAdd: null, addingFor: null } : {}),
    });
  },
  add: (defaultColor, prefill) => {
    const hasPrefill = prefill !== undefined && Object.values(prefill).some((value) => value !== undefined && value !== "");
    const kept = get().addDraft;
    const draft = hasPrefill || !kept ? blankFields(defaultColor, prefill) : kept;
    set({ mode: "add", note: null, siblings: [], addDraft: draft });
  },
  setAddDraft: (addDraft) => set({ addDraft }),
  setAfterAdd: (afterAdd, addingFor = null) => set({ afterAdd, addingFor }),
  setNotice: (notice) => set({ notice }),

  step: (offset) => {
    const { note, siblings } = get();
    if (!note) return;
    const index = siblings.findIndex((candidate) => candidate.id === note.id);
    const next = index < 0 ? undefined : siblings[index + offset];
    if (next) {
      markOpened(next.id);
      set({ note: next });
    }
  },

  close: () => set({ mode: "none", note: null, siblings: [], afterAdd: null, addingFor: null, focusEmoji: false, notice: null }),
}));

// A locked note locks again the moment it stops being the open one:
// closed by any route (Esc, a click outside, Save, Archive), stepped past, or
// replaced. View to Edit on the same note keeps it open.
useOverlay.subscribe((state, before) => {
  if (state.note?.id !== before.note?.id) usePinSession.getState().lock();
});

/**
 * Records that a note was opened to read or edit — what Home's Rediscover
 *  asks "not opened in four weeks" of. Fire and forget: it is not an
 * edit, and a failure here must never get in the way of reading the note.
 */
function markOpened(id: NoteId): void {
  void platform()
    .then((host) => host.markNoteOpened(id))
    .catch(() => {});
}

/** The neighbours of `id` within `siblings`, for the arrows' labels. */
export function neighbours(
  siblings: Note[],
  id: NoteId | undefined,
): { prev: Note | undefined; next: Note | undefined } {
  const index = siblings.findIndex((candidate) => candidate.id === id);
  if (index < 0) return { prev: undefined, next: undefined };
  return { prev: siblings[index - 1], next: siblings[index + 1] };
}

