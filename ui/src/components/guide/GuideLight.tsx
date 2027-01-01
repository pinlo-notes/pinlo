import { useEffect, useState } from "react";

import example from "../../assets/guide/example.png";
import { isTypingTarget } from "../../lib/keyboard";
import { openNoteById } from "../../lib/openNote";
import { platform, type GuideMessage } from "../../platform";
import { useHome } from "../../store/home";
import { useNotes, type View } from "../../store/notes";
import { useOverlay } from "../../store/overlay";
import type { NoteId } from "../../types";
import { EXAMPLE_DRAG, type Phase } from "./steps";
import { button as named, TIPS, tipAt, type Tip } from "./tips";

const one = (selector: string): Element[] => {
  const found = document.querySelector(selector);
  return found ? [found] : [];
};
const button = (within: string, name: string): Element[] => {
  const found = named(within, name)();
  return found ? [found] : [];
};
const filled = (selector: string) =>
  (document.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)?.value ?? "").trim() !== "";

const COMPOSER = 'section[aria-label="New note"]';
const TITLE = `${COMPOSER} input[aria-label="New note title"]`;
const BODY = `${COMPOSER} textarea[aria-label="New note body"]`;
const EMOJI = '[role="dialog"] input[aria-label="Note emoji"]';
const SWITCH = '[role="dialog"] [role="switch"][aria-label="Show on desktop"]';
const SIDE = 'aside[aria-label="Note settings"]';
const TABS = 'nav[aria-label="Views"]';

const view = () => useNotes.getState().view;
const mode = () => useOverlay.getState().mode;
const go = async (to: View) => {
  useOverlay.getState().close();
  if (view() !== to) await useNotes.getState().setView(to);
};
const home = async () => {
  await go("home");
  if (useHome.getState().expanded) useHome.getState().collapse();
};
/** The note the next steps are about: the one just written, else the newest. */
const practice = (note: NoteId | null): NoteId | undefined => note ?? useNotes.getState().notes[0]?.id;
const editing = async (note: NoteId | null) => {
  const id = practice(note);
  // Another note is open when ← or → was tried: these steps are about this one.
  if (id && (mode() !== "edit" || useOverlay.getState().note?.id !== id)) await openNoteById(id, { edit: true });
};
/** What this window shows of a note now. */
const phase = (): Phase => {
  if (mode() === "view") return "view";
  const kind = document.querySelector('[role="dialog"] [role="radiogroup"][aria-label="Note kind"] [aria-checked="true"]');
  if (mode() !== "edit" || !kind) return "";
  return (kind.textContent ?? "").trim().toLowerCase() === "complex" ? "complex" : "simple";
};

interface Scene {
  /** What is lit, each with a ring of its own; a list shares one. */
  light: () => (Element | Element[])[];
  /** Whether it is done, `seen` boxes having been read. Left out where something else notices (steps.ts). */
  done?: (seen: number) => boolean;
  /** What to hold the mouse over, if anything. */
  tips?: () => readonly Tip[];
  /** Whether the page the step leads to is open, for the card's other words (`when.here`). */
  here?: () => boolean;
  /** A page that scrolls: the card keeps clear of what is lit, not of each thing in it, so it stays put. */
  still?: true;
  /** On the Focused board, not in Pinlo's own window. */
  board?: true;
  /** Puts the page where the step starts, for someone who skipped the one before. */
  ready?: (note: NoteId | null) => Promise<void>;
}

const KIND = '[role="dialog"] [role="radiogroup"][aria-label="Note kind"]';
/** The note's own part of its form, and the switch between the two forms. */
const paper = () => [...one(KIND), ...one("[data-note-paper]")];
const form = () => (phase() === "complex" ? TIPS.complex : TIPS.simple);

/** What each step lights, and when the page can tell it is done. */
export const SCENES: Record<string, Scene> = {
  welcome: { light: () => [], ready: home },
  write: { light: () => one(COMPOSER), done: () => filled(TITLE), ready: home },
  body: { light: () => one(COMPOSER), done: () => filled(BODY), ready: home },
  save: { light: () => one(COMPOSER), ready: home },
  open: {
    // The note, once it is open: then its light is on that, quick actions and all.
    light: () =>
      mode() === "view"
        ? [[...one('[role="dialog"]'), ...one('nav[aria-label="Note actions"]')]]
        : one('section[aria-label="Recent notes"] [data-card-open]').map((b) => b.parentElement ?? b),
    done: () => mode() === "view",
    tips: () => (phase() === "view" ? TIPS.view : []),
    ready: home,
  },
  edit: {
    light: () => button('nav[aria-label="Note actions"]', "Edit"),
    done: () => mode() === "edit",
    ready: async (note) => {
      const id = practice(note);
      if (id && (mode() === "none" || useOverlay.getState().note?.id !== id)) await openNoteById(id);
    },
  },
  simple: { light: paper, tips: form, done: (seen) => seen > 0, ready: editing },
  complex: {
    light: () => (phase() === "complex" ? paper() : one(KIND)),
    tips: () => (phase() === "complex" ? TIPS.complex : []),
    done: () => phase() === "complex",
    ready: editing,
  },
  emoji: { light: () => one(EMOJI), done: () => filled(EMOJI), ready: editing },
  picture: {
    light: () => one('[role="dialog"] button[aria-label="Add image"]'),
    done: () => (useOverlay.getState().note ? document.querySelector('[role="dialog"] [data-note-image]') !== null : false),
    ready: editing,
  },
  "desktop-on": {
    light: () =>
      phase() === "complex"
        ? [...one(SIDE), [...button('[role="dialog"]', "Archive"), ...button('[role="dialog"]', "Move to trash")]]
        : [
            [...one("[data-simple-strip]"), ...one('[role="dialog"] [role="radiogroup"][aria-label="Paper"]')],
            [...button('[role="dialog"]', "Archive"), ...button('[role="dialog"]', "Move to trash")],
          ],
    tips: () => (phase() === "complex" ? TIPS.complexExtras : TIPS.simpleExtras),
    done: () => document.querySelector(SWITCH)?.getAttribute("aria-checked") === "true",
    ready: editing,
  },
  finish: { light: () => button('[role="dialog"]', "Done"), done: () => mode() === "none", ready: editing },
  home: {
    // Opened, the rest of Home lies over the composer, which stays underneath.
    light: () => {
      if (mode() !== "none") return [];
      if (view() !== "home") return button(TABS, "Home");
      return useHome.getState().expanded
        ? [...button("#root", "Back to composer"), ...one(".pinlo-expanded-panel")]
        : [...one(COMPOSER), ...one('section[aria-label="Recent notes"]')];
    },
    tips: () => {
      if (mode() !== "none" || view() !== "home") return [];
      return useHome.getState().expanded ? TIPS.homeMore : TIPS.home;
    },
    done: (seen) => view() === "home" && useHome.getState().expanded && seen > 0,
    here: () => mode() === "none" && view() === "home" && useHome.getState().expanded,
    still: true,
    ready: home,
  },
  notes: {
    light: () => button(TABS, "Your Notes"),
    done: () => view() === "notes",
    ready: async () => useOverlay.getState().close(),
  },
  find: {
    light: () =>
      mode() === "none" ? ['aside[aria-label="Your Notes filters"]', "[data-notes-head]", "[data-notes-scroll]"].flatMap(one) : [],
    tips: () => (mode() === "none" ? TIPS.notes : []),
    done: (seen) => seen > 0,
    ready: () => go("notes"),
  },
  settings: {
    light: () =>
      view() === "settings" ? ["[data-settings-index]", "[data-settings-scroll]"].flatMap(one) : button(TABS, "Settings"),
    tips: () => (view() === "settings" ? TIPS.settings : []),
    done: (seen) => view() === "settings" && seen > 0,
    here: () => view() === "settings",
    still: true,
    ready: async () => {
      useOverlay.getState().close();
      // What was tried a step ago would go on hiding the other notes.
      useNotes.getState().clearSelection();
      useNotes.getState().clearFilter();
      await useNotes.getState().setQuery("");
    },
  },
  // On the Focused board, which has this light too.
  board: {
    board: true,
    light: () =>
      mode() === "none" ? [...one('[role="toolbar"][aria-label="Focus mode"]'), ...one("[data-focus-indicator]"), ...document.querySelectorAll("[data-board-card]")] : [],
    tips: () => (mode() === "none" ? TIPS.board : []),
    done: (seen) => seen > 0,
  },
  leave: { board: true, light: () => one(".focus-bar-hide") },
};

const MARGIN = 6;

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

const edge = (left: number, top: number, right: number, bottom: number, margin = MARGIN): Box => {
  const x = Math.max(left - margin, 2);
  const y = Math.max(top - margin, 2);
  return {
    left: x,
    top: y,
    width: Math.min(right + margin, window.innerWidth - 2) - x,
    height: Math.min(bottom + margin, window.innerHeight - 2) - y,
  };
};

/** The parts of a page that scroll, under a bar that doesn't. */
const SCROLLS = "[data-settings-scroll], .pinlo-expanded-panel";

/** Where it shows: what has scrolled out from under the page's top is not on screen. */
function inView(element: Element): { left: number; top: number; right: number; bottom: number } {
  const { left, top, right, bottom } = element.getBoundingClientRect();
  const scroller = element.parentElement?.closest(SCROLLS)?.getBoundingClientRect();
  if (!scroller) return { left, top, right, bottom };
  return {
    left: Math.max(left, scroller.left),
    top: Math.max(top, scroller.top),
    right: Math.min(right, scroller.right),
    bottom: Math.min(bottom, scroller.bottom),
  };
}

/** One box round all of these that are on screen. */
function boxAround(elements: Element[], margin = MARGIN): Box | null {
  const on = elements.map(inView).filter((r) => r.right > r.left && r.bottom > r.top && r.bottom > 0 && r.top < window.innerHeight);
  if (on.length === 0) return null;
  return edge(
    Math.min(...on.map((r) => r.left)),
    Math.min(...on.map((r) => r.top)),
    Math.max(...on.map((r) => r.right)),
    Math.max(...on.map((r) => r.bottom)),
    margin,
  );
}

/** Drops the example picture on the open note, as the user's own hand would. */
export async function dropExample(): Promise<void> {
  const blob = await (await fetch(example)).blob();
  const data = new DataTransfer();
  data.items.add(new File([blob], "pinlo-cat.png", { type: "image/png" }));
  window.dispatchEvent(new DragEvent("drop", { dataTransfer: data }));
}

const TIP_WIDTH = 260;
/** Room for the longest of them, so a box never runs off the window. */
const TIP_HEIGHT = 120;

/** Beside the control, wherever there is room: above it, below it, else on its left or right. */
function tipPlace(box: Box): React.CSSProperties {
  const gap = 10;
  const left = Math.min(Math.max(box.left + box.width / 2 - TIP_WIDTH / 2, 8), Math.max(window.innerWidth - TIP_WIDTH - 8, 8));
  if (box.top > TIP_HEIGHT + gap) return { left, bottom: window.innerHeight - box.top + gap };
  const below = box.top + box.height + gap;
  if (below + TIP_HEIGHT < window.innerHeight) return { left, top: below };
  const top = Math.max(box.top, 8);
  const right = box.left + box.width + gap;
  if (right + TIP_WIDTH < window.innerWidth) return { left: right, top };
  return { left: Math.max(box.left - TIP_WIDTH - gap, 8), top };
}

interface Shown {
  boxes: Box[];
  tip: { name: string; text: string; box: Box } | null;
}
const NOTHING: Shown = { boxes: [], tip: null };

/** Keys that put an open note away, as the buttons the guide holds back do. */
const AWAY_KEYS = ["a", "delete"];

/**
 * The guide's light: while it runs, a ring round what its card is talking
 * about, with the rest of the window a little darker, and, on a step to look
 * around in, a small box saying what is under the mouse. Every click goes to
 * what is under it, but for the few that would end the step early (`hold`).
 * It also tells the guide when this page sees the step done. Nothing at all
 * while the guide isn't open.
 *
 * `own`: this is Pinlo's main window, where most of the steps happen. Without
 * it, a Focused board, which has the steps about the board.
 */
export default function GuideLight({ own = false }: { own?: boolean }) {
  const [now, setNow] = useState<GuideMessage | null>(null);
  const [shown, setShown] = useState<Shown>(NOTHING);

  useEffect(() => {
    let stop: (() => void) | undefined;
    let live = true;
    void platform()
      .then(async ({ guide }) => {
        if (!guide) return;
        const hear = (message: GuideMessage) => {
          if (message.kind === "step") setNow(message.value ? message : null);
          else if (own && message.kind === "ask" && message.value === "picture") void dropExample();
        };
        const unlisten = await guide.onMessage(hear);
        if (!live) return unlisten();
        stop = unlisten;
        hear({ ...(await guide.now()), kind: "step" });
      })
      .catch(() => {
        /* No guide here: nothing to light. */
      });
    return () => {
      live = false;
      stop?.();
    };
  }, [own]);

  const step = now?.value ?? "";
  const note = now?.note ?? null;

  // The card's picture, dragged onto the note. Caught before the note's own
  // drop, so the picture can't go in twice.
  useEffect(() => {
    if (!own || step !== "picture") return;
    const over = (event: DragEvent) => {
      if (!event.dataTransfer?.types.includes(EXAMPLE_DRAG)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.type === "drop") void dropExample();
      else event.dataTransfer.dropEffect = "copy";
    };
    const types = ["dragenter", "dragover", "drop"] as const;
    for (const type of types) window.addEventListener(type, over, true);
    return () => {
      for (const type of types) window.removeEventListener(type, over, true);
    };
  }, [own, step]);

  useEffect(() => {
    const scene = SCENES[step];
    if (!scene || own === (scene.board ?? false)) return;
    let told = false;
    let page = "";
    let clear = "";
    let timer: number | undefined;
    let live = true;
    /** Where the mouse is, or null while the keyboard is moving the focus. */
    let mouse: { x: number; y: number } | null = null;
    let keys = false;
    const seen = new Set<string>();
    const tell = (kind: "did" | "page", value: string) => void platform().then(({ guide }) => guide?.tell(kind, value)).catch(() => undefined);

    const tips = () => scene.tips?.() ?? [];
    const under = (): Element | null =>
      keys ? document.activeElement : mouse ? (document.elementFromPoint?.(mouse.x, mouse.y) ?? null) : null;

    const tick = () => {
      const all = tips();
      const found = tipAt(all, under());
      const at = found && boxAround([found.element], 3);
      if (found && at) seen.add(found.tip.name);
      const boxes = scene.light().flatMap((lit) => boxAround([lit].flat()) ?? []);
      const next: Shown = { boxes, tip: found && at ? { name: found.tip.name, text: found.tip.text, box: at } : null };
      setShown((was) => (JSON.stringify(was) === JSON.stringify(next) ? was : next));

      const spots = all.flatMap((tip) => {
        const element = tip.at();
        return (element && boxAround([element], 0)) ?? [];
      });
      // Of those on screen now, and only when it changed.
      const names = all.filter((tip) => tip.at()).map((tip) => tip.name);
      const says = JSON.stringify({ step, phase: scene.here?.() ? "here" : phase(), seen: names.filter((name) => seen.has(name)).length, of: names.length });
      if (says !== page) tell("page", (page = says));
      // The card moves out of the way of what it is about.
      const keep = JSON.stringify(spots.length > 0 && !scene.still ? spots : boxes);
      if (keep !== clear) {
        clear = keep;
        void platform().then(({ guide }) => guide?.keepClear(JSON.parse(keep) as Box[])).catch(() => undefined);
      }
      if (!told && scene.done?.(seen.size)) {
        told = true;
        tell("did", step);
      }
    };

    const onMove = (event: PointerEvent) => {
      mouse = { x: event.clientX, y: event.clientY };
      keys = false;
    };
    const onLeave = () => (mouse = null);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Tab") keys = true;
      // The same keys work on a card on Home.
      const away = phase() === "view" || (event.target as Element | null)?.closest?.("[data-card-open]");
      if (!away || event.ctrlKey || event.altKey || event.metaKey || isTypingTarget(event.target)) return;
      if (AWAY_KEYS.includes(event.key.toLowerCase())) hold(event);
    };
    const hold = (event: Event) => {
      event.preventDefault();
      event.stopPropagation();
    };
    const onClick = (event: MouseEvent) => {
      const target = event.target as Element | null;
      // Empty glass closes the board, unless a panel is open: then it closes that.
      const glass = scene.board && scene.tips && target?.matches('[data-testid="focus-backdrop"]');
      if (glass && !document.querySelector('[role="menu"], [data-focus-filter]')) hold(event);
      else if (tipAt(tips(), target)?.tip.hold) hold(event);
    };

    void Promise.resolve(own ? scene.ready?.(note) : undefined)
      .catch(() => undefined)
      .then(() => {
        if (!live) return;
        window.addEventListener("pointermove", onMove, true);
        document.documentElement.addEventListener("pointerleave", onLeave);
        window.addEventListener("keydown", onKey, true);
        window.addEventListener("click", onClick, true);
        tick();
        timer = window.setInterval(tick, 120);
      });
    return () => {
      live = false;
      window.clearInterval(timer);
      window.removeEventListener("pointermove", onMove, true);
      document.documentElement.removeEventListener("pointerleave", onLeave);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("click", onClick, true);
      setShown(NOTHING);
    };
  }, [step, note, own]);

  const { boxes, tip } = shown;
  if (boxes.length === 0 && !tip) return null;
  return (
    <>
      <svg aria-hidden="true" data-guide-light={step} className="pinlo-guide-light">
        <mask id="pinlo-guide-holes">
          <rect width="100%" height="100%" fill="#fff" />
          {boxes.map((box, index) => (
            <rect key={index} className="pinlo-guide-ring" style={ring(box)} rx={14} fill="#000" />
          ))}
        </mask>
        {boxes.length > 0 && <rect width="100%" height="100%" className="pinlo-guide-dim" mask="url(#pinlo-guide-holes)" />}
        {boxes.map((box, index) => (
          <rect key={index} className="pinlo-guide-ring is-line" style={ring(box)} rx={14} />
        ))}
        {tip && <rect className="is-line is-tip" style={ring(tip.box)} rx={8} />}
      </svg>
      {tip && (
        <div role="status" data-guide-tip={tip.name} className="pinlo-guide-tip" style={{ width: TIP_WIDTH, ...tipPlace(tip.box) }}>
          <strong>{tip.name}</strong>
          <span>{tip.text}</span>
        </div>
      )}
    </>
  );
}

const ring = ({ left, top, width, height }: Box): React.CSSProperties => ({ x: left, y: top, width: Math.max(width, 0), height: Math.max(height, 0) });
