import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";

import { prefersReducedMotion } from "../../lib/motion";
import type { Section } from "../../lib/notesView";
import {
  IDLE_GESTURE,
  isNotch,
  WHEEL_BAND_HEIGHT,
  WHEEL_CARD_HEIGHT,
  WHEEL_HEIGHT,
  WHEEL_MS,
  WHEEL_PEEK,
  WHEEL_REDUCED_MS,
  cardPose,
  counterText,
  deltaPx,
  pickWheel,
  stepIndex,
  wheelGesture,
  type GestureState,
  type WheelSpot,
} from "../../lib/wheel";
import type { Note, NoteId, Tag } from "../../types";
import { usePeek } from "../RecentSheet";
import HoverPeek from "../overlay/HoverPeek";
import NoteContextMenu from "../overlay/NoteContextMenu";
import { noteName } from "../../lib/noteName";
import { paperVar } from "../../lib/colors";
import { ChevronDownIcon } from "../overlay/icons";
import { NoteCard } from "./NotesGrid";
import { SectionHeading, focusNoteSoon } from "./parts";

/**
 * Your Notes' grid in a narrow window: each section a wheel
 * of cards — the front card full size, the one before peeking above and the
 * one after below, smaller and dim (`lib/wheel.ts` has the numbers). A turn
 * of the wheel over it, or an arrow key with its card focused, moves one
 * card; a click on a dim card brings it to the front; a click on the front
 * card opens View, as everywhere. At a section's last card the wheel stops
 * taking the wheel and the page scrolls on to the next section, whose wheel
 * takes over once it is wholly in view (`pickWheel`); going up reverses it.
 *
 * Round 3: the front card starts right under its heading (the
 * card before no longer peeks above it, which left a blank band at the first
 * card); the counter opens the section's titles to jump to; the dots became a
 * track to drag. Sections fold. This is the narrow window's
 * "Stack" view now; Compact is its default.
 */

const ARROW_STEP: Record<string, 1 | -1> = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };

/** Transform on the curve, opacity linear, so both cards pass ~70 % together half-way (the maintainer's mid-step frame). */
const MOTION =
  "motion-safe:[transition:transform_380ms_cubic-bezier(0.32,0.72,0,1),opacity_380ms_linear] motion-reduce:[transition:opacity_120ms_linear]";

export interface NotesWheelsProps {
  /** False on the web build. */
  desktop?: boolean;
  sections: Section[];
  folded: readonly string[];
  onToggleFold: (key: string) => void;
  tagsOf: (id: NoteId) => Tag[];
  snippets: ReadonlyMap<NoteId, string> | null;
  selected: NoteId[];
  onActivate: (note: Note, siblings: Note[]) => void;
  onEdit: (note: Note) => void;
  onPin: (note: Note) => void;
  onArchive: (note: Note) => void;
  onTrash: (note: Note) => void;
  onRestore: (note: Note) => void;
  onDelete: (note: Note) => void;
  onTick: (id: NoteId, range: boolean, shownIds: NoteId[]) => void;
  /** Narrow: the menu's Details opens the note's details sheet. */
  onDetails?: ((note: Note) => void) | undefined;
}

/** Room under a wheel's front card for the next card's peek: the drawing's 340 less the band above that went. */
const STACK_HEIGHT = WHEEL_HEIGHT - WHEEL_PEEK;

interface Front {
  id: NoteId;
  index: number;
}

/** Where each section's wheel is: the front note, found again by id when the list changes under it. */
function frontIndex(section: Section, front: Front | undefined): number {
  if (!front) return 0;
  const byId = section.notes.findIndex((note) => note.id === front.id);
  if (byId >= 0) return byId;
  return Math.min(front.index, Math.max(section.notes.length - 1, 0));
}

export default function NotesWheels({
  desktop = true,
  sections,
  folded,
  onToggleFold,
  tagsOf,
  snippets,
  selected,
  onActivate,
  onEdit,
  onPin,
  onArchive,
  onTrash,
  onRestore,
  onDelete,
  onTick,
  onDetails,
}: NotesWheelsProps) {
  const all = sections.flatMap((section) => section.notes);
  const [jumpFor, setJumpFor] = useState<string | null>(null);
  const peek = usePeek(all, onPin);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const menuNote = menu ? (all.find((note) => note.id === menu.id) ?? null) : null;

  const [fronts, setFronts] = useState<Record<string, Front>>({});
  /** A step that is still running: the section's card it left. */
  const [stepping, setStepping] = useState<Record<string, number>>({});
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const frontButtons = useRef(new Map<string, HTMLButtonElement>());
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const pending = timers.current;
    return () => pending.forEach(clearTimeout);
  }, []);

  /** Brings card `to` (an index, clamped by the caller) to the front. */
  const go = useCallback(
    (section: Section, to: number) => {
      const from = frontIndex(section, fronts[section.key]);
      const target = section.notes[to];
      if (to === from || !target) return false;
      peek.stop();
      setFronts((current) => ({ ...current, [section.key]: { id: target.id, index: to } }));
      setStepping((current) => ({ ...current, [section.key]: from }));
      clearTimeout(timers.current.get(section.key));
      timers.current.set(
        section.key,
        setTimeout(
          () =>
            setStepping((current) => {
              const rest = { ...current };
              delete rest[section.key];
              return rest;
            }),
          prefersReducedMotion() ? WHEEL_REDUCED_MS : WHEEL_MS,
        ),
      );
      return true;
    },
    [fronts, peek],
  );

  const step = useCallback(
    (section: Section, direction: 1 | -1) =>
      go(section, stepIndex(frontIndex(section, fronts[section.key]), direction, section.notes.length)),
    [fronts, go],
  );

  // The wheel, claimed only sometimes: not React's onWheel, which is passive
  // and cannot stop the page scrolling (the Recent card's pattern). One
  // listener for the whole page of wheels, so a gesture is followed from
  // wheel to gap to wheel and keeps the owner it started with.
  const latest = useRef({ sections, fronts, step });
  useEffect(() => {
    latest.current = { sections, fronts, step };
  });
  const gesture = useRef<GestureState>(IDLE_GESTURE);
  useEffect(() => {
    const element = root.current;
    if (!element) return;
    const listener = (event: WheelEvent) => {
      if (event.ctrlKey) return; // pinch / zoom
      const { sections: current, fronts: at, step: stepTo } = latest.current;
      const scroller = element.closest("[data-notes-scroll]") ?? document.documentElement;
      const view = scroller.getBoundingClientRect();
      const spots = (): WheelSpot[] =>
        [...element.querySelectorAll<HTMLElement>("[data-wheel]")].flatMap((wheelEl) => {
          const section = current.find((s) => s.key === wheelEl.dataset.wheel);
          if (!section) return [];
          const box = wheelEl.getBoundingClientRect();
          return [{ key: section.key, top: box.top, bottom: box.bottom, index: frontIndex(section, at[section.key]), count: section.notes.length }];
        });
      const result = wheelGesture(gesture.current, {
        time: event.timeStamp,
        dy: deltaPx(event.deltaY, event.deltaMode, view.height),
        notch: event.deltaMode !== 0 || isNotch(event.deltaY, (event as WheelEvent & { wheelDeltaY?: number }).wheelDeltaY),
        pick: (direction) => pickWheel(spots(), event.clientY, view, direction),
      });
      gesture.current = result.state;
      if (result.action === "pass") return;
      event.preventDefault();
      if (result.action === "step") {
        const owner = current.find((s) => s.key === result.state.owner);
        if (owner) stepTo(owner, result.direction);
      }
    };
    element.addEventListener("wheel", listener, { passive: false });
    return () => element.removeEventListener("wheel", listener);
  }, []);

  function onFrontKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>, section: Section) {
    // Home and End jump to the ends: a long section is many notches.
    if (event.key === "Home" || event.key === "End") {
      if (go(section, event.key === "Home" ? 0 : section.notes.length - 1)) event.preventDefault();
      return;
    }
    const direction = ARROW_STEP[event.key];
    if (!direction) return;
    if (step(section, direction)) event.preventDefault();
  }

  // The new front card takes the focus when the keyboard moved the wheel.
  const refocus = useRef<string | null>(null);
  useEffect(() => {
    if (!refocus.current) return;
    frontButtons.current.get(refocus.current)?.focus({ preventScroll: true });
    refocus.current = null;
  });

  if (all.length === 0) {
    return <p className="text-sm text-[var(--color-ink-muted)]">Nothing here.</p>;
  }

  return (
    <>
      <div ref={root} data-wheels className="flex flex-col" style={{ gap: 37 }}>
        {sections.map((section) => {
          const count = section.notes.length;
          const index = frontIndex(section, fronts[section.key]);
          const from = stepping[section.key] ?? null;
          const single = count === 1;
          const isFolded = folded.includes(section.key);
          const shownIds = section.notes.map((note) => note.id);
          return (
            <section key={section.key} aria-label={`${section.label}, ${count}`}>
              <SectionHeading label={section.label} count={count} folded={isFolded} onToggle={() => onToggleFold(section.key)}>
                {!single && (
                  <div className="relative flex shrink-0 items-center" style={{ gap: 10 }}>
                    {/* The track: drag, click or arrow along the section. */}
                    <input
                      type="range"
                      data-wheel-track
                      aria-label={`Move through ${section.label}`}
                      min={1}
                      max={count}
                      value={index + 1}
                      onChange={(event) => go(section, Number(event.target.value) - 1)}
                      className="pinlo-wheel-track"
                      style={{ width: Math.min(140, 20 + count * 8) }}
                    />
                    {/* The counter opens the section's titles to jump to. */}
                    <button
                      type="button"
                      data-wheel-counter
                      aria-haspopup="listbox"
                      aria-expanded={jumpFor === section.key}
                      onClick={() => setJumpFor(jumpFor === section.key ? null : section.key)}
                      className="flex items-center rounded-full border border-[var(--color-home-panel-line)] tabular-nums hover:bg-[var(--color-surface-overlay)]"
                      style={{ height: 22, padding: "0 6px 0 10px", gap: 4, fontSize: 13.5 }}
                    >
                      <span aria-live="polite">{counterText(index, count, from)}</span>
                      <ChevronDownIcon size={13} />
                    </button>
                    {jumpFor === section.key && (
                      <JumpList
                        notes={section.notes}
                        index={index}
                        onPick={(to) => {
                          setJumpFor(null);
                          go(section, to);
                        }}
                        onClose={() => setJumpFor(null)}
                      />
                    )}
                  </div>
                )}
              </SectionHeading>

              {!isFolded && (
              <div
                data-wheel={section.key}
                role={single ? undefined : "group"}
                aria-roledescription={single ? undefined : "wheel"}
                aria-label={single ? undefined : `${section.label}: ${counterText(index, count, null)}`}
                className="relative"
                // The card leaving upwards fades out under the heading, never over it.
                style={{ height: single ? WHEEL_CARD_HEIGHT : STACK_HEIGHT, clipPath: "inset(0 -40px -80px -40px)" }}
              >
                {section.notes.map((note, i) => {
                  const offset = i - index;
                  if (Math.abs(offset) > 2) return null;
                  const pose = cardPose(offset);
                  const front = offset === 0;
                  // The two cards crossing while a step runs, both ~70 % half-way by design.
                  const crossing = from !== null && (i === index || i === from);
                  const card = (
                    <NoteCard
                      desktop={desktop}
                      height={WHEEL_CARD_HEIGHT}
                      bandHeight={WHEEL_BAND_HEIGHT}
                      note={note}
                      tags={tagsOf(note.id)}
                      snippet={snippets?.get(note.id) ?? null}
                      checked={selected.includes(note.id)}
                      anyTicked={selected.length > 0}
                      tabbable={front}
                      dropTarget={false}
                      buttonRef={(el) => {
                        if (front && el) frontButtons.current.set(section.key, el);
                      }}
                      onKeyDown={(event) => {
                        if (ARROW_STEP[event.key] || event.key === "Home" || event.key === "End") refocus.current = section.key;
                        onFrontKeyDown(event, section);
                      }}
                      onActivate={() => onActivate(note, all)}
                      onEdit={() => onEdit(note)}
                      onTick={(range) => onTick(note.id, range, shownIds)}
                      onPin={() => onPin(note)}
                      onUnarchive={() => onArchive(note)}
                      onRestore={() => onRestore(note)}
                      onDelete={() => onDelete(note)}
                      onPeek={(element) => front && peek.start(note.id, element)}
                      onUnpeek={peek.stop}
                      onMenu={(x, y) => {
                        peek.stop();
                        setMenu({ id: note.id, x, y });
                      }}
                      onDragStart={() => {}}
                      onDragOver={() => {}}
                      onDrop={() => {}}
                      onDragEnd={() => {}}
                    />
                  );
                  return (
                    <div
                      key={note.id}
                      data-wheel-card={offset}
                      data-note-id={note.id}
                      data-contrast-accepted={crossing ? "mid-step: the cards cross-fade for 380 ms by design (F1.5 s3)" : undefined}
                      className={`absolute inset-x-0 ${MOTION}`}
                      style={{
                        top: 0,
                        height: WHEEL_CARD_HEIGHT,
                        transform: `translateY(${pose.y}px) scale(${pose.scale})`,
                        // The card before no longer shows: it fades as it leaves.
                        opacity: offset < 0 ? 0 : pose.opacity,
                        zIndex: pose.z,
                        // The drawing's shadow under a card, falling on the one behind it.
                        borderRadius: 10,
                        boxShadow: "0 22px 36px -14px rgb(0 0 0 / 0.5)",
                        pointerEvents: pose.opacity === 0 || offset < 0 ? "none" : undefined,
                      }}
                    >
                      {front ? (
                        card
                      ) : (
                        <>
                          {/* Behind the front card and dim: shown, not used. */}
                          <div aria-hidden="true" inert className="h-full">
                            {card}
                          </div>
                          {offset === 1 && (
                            <button
                              type="button"
                              tabIndex={-1}
                              aria-label={`Bring ${note.title || "Untitled"} to the front`}
                              onClick={() => step(section, 1)}
                              className="absolute inset-0 cursor-pointer"
                              style={{ borderRadius: 10 }}
                            />
                          )}
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
              )}
            </section>
          );
        })}
      </div>

      {peek.note && peek.anchor && !menu && <HoverPeek
          note={peek.note}
          anchor={peek.anchor}
          onHold={peek.hold}
          onLeave={peek.stop}
          onEdit={peek.edit}
        />}
      {menu && menuNote && (
        <NoteContextMenu
          note={menuNote}
          x={menu.x}
          y={menu.y}
          siblings={all}
          onPin={onPin}
          onArchive={onArchive}
          onTrash={onTrash}
          onDetails={onDetails}
          onClose={() => {
            setMenu(null);
            focusNoteSoon(menu.id);
          }}
        />
      )}
    </>
  );
}

/** The counter's list: every note in the section, the front one marked; a click jumps there. */
function JumpList({ notes, index, onPick, onClose }: { notes: Note[]; index: number; onPick: (to: number) => void; onClose: () => void }) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    list.current?.querySelector<HTMLElement>("[aria-selected=true]")?.focus();
    function onDown(event: PointerEvent) {
      if (!list.current?.contains(event.target as Node)) onClose();
    }
    window.addEventListener("pointerdown", onDown, true);
    return () => window.removeEventListener("pointerdown", onDown, true);
  }, [onClose]);
  return (
    <div
      ref={list}
      role="listbox"
      aria-label="Jump to a note"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          onClose();
          return;
        }
        if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
        event.preventDefault();
        const items = [...(list.current?.querySelectorAll<HTMLElement>("[role=option]") ?? [])];
        const at = items.indexOf(document.activeElement as HTMLElement);
        items[Math.max(0, Math.min(items.length - 1, at + (event.key === "ArrowDown" ? 1 : -1)))]?.focus();
      }}
      className="absolute right-0 z-30 overflow-y-auto border border-[var(--color-overlay-line)] bg-[var(--color-overlay-panel)] text-[var(--color-home-greeting)]"
      style={{ top: 28, width: 260, maxHeight: 330, padding: 6, borderRadius: 10, boxShadow: "0 24px 60px -20px rgb(0 0 0 / 0.55)", scrollbarWidth: "thin" }}
    >
      {notes.map((note, i) => (
        <button
          key={note.id}
          type="button"
          role="option"
          aria-selected={i === index}
          onClick={() => onPick(i)}
          className={`flex w-full items-center rounded-md text-left hover:bg-[var(--color-overlay-button)] focus-visible:bg-[var(--color-overlay-button)] ${i === index ? "bg-[var(--color-overlay-button)]" : ""}`}
          style={{ height: 34, padding: "0 9px", gap: 9, fontSize: 14 }}
        >
          <span aria-hidden="true" className="shrink-0" style={{ width: 12, height: 12, borderRadius: 3, background: paperVar(note.color) }} />
          {(() => {
            const name = noteName(note);
            return <span className={`min-w-0 flex-1 truncate ${name.derived ? "text-[var(--color-ink-muted)]" : ""}`}>{name.text}</span>;
          })()}
          <span className="shrink-0 tabular-nums" style={{ fontSize: 12 }}>
            {i + 1}
          </span>
        </button>
      ))}
    </div>
  );
}
