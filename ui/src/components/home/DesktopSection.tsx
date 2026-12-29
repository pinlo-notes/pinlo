import { useEffect, useMemo, useRef, useState } from "react";

import { paperInk, paperVar } from "../../lib/colors";
import { px } from "../../lib/stage";
import { platform } from "../../platform";
import { useForeground } from "../../store/foreground";
import { useNotes } from "../../store/notes";
import { useOverlay } from "../../store/overlay";
import { useTags } from "../../store/tags";
import type { LeftDesktop, Note } from "../../types";
import SectionHeading from "./SectionHeading";
import { desktopView, squareLetters, type DesktopRow } from "./desktopView";
import { ticketLines } from "./reminderView";

/** What a row calls a note: its title, else its first line of writing. */
function noteName(note: Note): string {
  if (note.title.trim()) return note.title.trim();
  return note.locked ? "Locked note" : ticketLines(note).title;
}

type Group = "desktop" | "apps" | "off";

/** How far a row's hover band reaches past its text on each side, artboard px. */
const ROW_BLEED = 12;

/**
 * Narrower than this (CSS px), a row's actions are icons, so its name keeps
 * room (every window size). The three-column row at about
 * 1366 wide and below, and the narrowest window, are under it.
 */
const COMPACT_BELOW = 440;

type ActionKind = "card" | "square" | "off" | "keep";

/** The action icons, drawn on a 16 box. */
const ACTION_ICON: Record<ActionKind, string> = {
  // Open as card: a square opening out into a card.
  card: "M3 6h6.5v6.5H3zM9.5 9.5H13V3H6.5v3",
  // Shrink to square: a card folding back into a square.
  square: "M3 3h10v6.5H3zM6 9.5V13h4V9.5",
  // Take off: a cross.
  off: "M4 4l8 8M12 4l-8 8",
  // Keep on desktop / Put back: a plus.
  keep: "M8 3v10M3 8h10",
};

/**
 * "On the desktop" on Expanded Home: what the overlay draws, as it draws
 * it. Each row shows the note's square (its emoji or two letters, on its
 * paper; an open card as a small card), says its true status, and opens the
 * note on a click. Its actions come up on hover or focus: Open as card or
 * Shrink to square, Take off; an attached note can be kept on the desktop; a
 * note recently taken off can be put back. Who shows when is the overlay's
 * own rule (`desktopView`): notes kept on the desktop always, notes attached
 * to an app only while it is in front.
 *
 * Hide all / Show all are the overlay's own (the drawer's and the tray's);
 * only the one that changes something is offered. A browser tab
 * has no desktop, so there the section is not drawn. The box keeps
 * its drawn height (Expanded-home-*.webp: 289 image px x 1.2); a longer list
 * scrolls inside it.
 */
export default function DesktopSection({ notes }: { notes: Note[] | null }) {
  const updateNote = useNotes((state) => state.updateNote);
  const noteTags = useNotes((state) => state.noteTags);
  const tags = useTags((state) => state.tags);
  const foreground = useForeground((state) => state.status.identifier);
  const openView = useOverlay((state) => state.view);
  const [left, setLeft] = useState<LeftDesktop[]>([]);
  // `null` until the platform says; `false` in the web build.
  const [surfaces, setSurfaces] = useState<boolean | null>(null);
  const [visible, setVisible] = useState(true);
  // More rows below the box's drawn height: its foot fades, so the list
  // reads as one that scrolls (keep the drawn height).
  const listRef = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  const [compact, setCompact] = useState(false);

  // The list changes whenever a note is put on or taken off, here or anywhere else.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const host = await platform();
      const list = await host.recentlyLeftDesktop();
      if (!cancelled) setLeft(list);
    })();
    return () => {
      cancelled = true;
    };
  }, [notes]);

  useEffect(() => {
    let unlisten: (() => void) | null = null;
    let cancelled = false;
    void (async () => {
      const host = await platform();
      if (!host.hasDesktopSurfaces) {
        if (!cancelled) setSurfaces(false);
        return;
      }
      const shown = await host.overlayVisible();
      const stop = await host.onOverlayVisibility(setVisible);
      if (cancelled) {
        stop();
        return;
      }
      unlisten = stop;
      setSurfaces(true);
      setVisible(shown);
    })();
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  const view = useMemo(
    () =>
      desktopView({
        notes: notes ?? [],
        left,
        tags,
        noteTags,
        foreground: foreground || null,
        overlayVisible: visible,
      }),
    [notes, left, tags, noteTags, foreground, visible],
  );
  const listed = [...view.desktop, ...view.apps, ...view.off].map((row) => row.note);

  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const check = () => {
      setMore(list.scrollTop + list.clientHeight < list.scrollHeight - 1);
      setCompact(list.clientWidth > 0 && list.clientWidth < COMPACT_BELOW);
    };
    check();
    list.addEventListener("scroll", check, { passive: true });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(check);
    observer?.observe(list);
    return () => {
      list.removeEventListener("scroll", check);
      observer?.disconnect();
    };
  }, [view, surfaces]);

  const setAll = (next: boolean) => {
    void (async () => setVisible(await (await platform()).setOverlayVisible(next)))();
  };

  if (!surfaces) return null;
  const hidden = !visible;
  const nothing = notes !== null && listed.length === 0;

  const row = (entry: DesktopRow, group: Group) => (
    <DesktopRowItem
      key={entry.note.id}
      row={entry}
      group={group}
      compact={compact}
      onOpen={() => openView(entry.note, listed)}
      onPatch={(patch) => void updateNote({ id: entry.note.id, ...patch })}
    />
  );

  return (
    <section aria-labelledby="home-desktop" className="flex flex-col">
      <SectionHeading id="home-desktop" title="On the desktop" meta={notes === null ? null : view.meta} />
      <div
        data-home-box="desktop"
        className="flex flex-col border border-[var(--color-home-card-line)] bg-[var(--color-home-card)]"
        style={{
          marginTop: px(18),
          height: px(346.8),
          borderRadius: px(17),
          padding: `${px(10.8)} ${px(22.8)} 0`,
          fontFamily: "var(--font-body)",
        }}
      >
        <div
          ref={listRef}
          data-desktop-list=""
          data-more={more || undefined}
          className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto"
          style={{
            // Room for a row's hover band, which reaches ROW_BLEED past the
            // text on each side: the list owns it, so nothing is clipped and
            // the actions keep a margin at every window size.
            margin: `0 ${px(-ROW_BLEED)}`,
            padding: `0 ${px(ROW_BLEED)}`,
            scrollbarWidth: "none",
            maskImage: more ? `linear-gradient(to bottom, black calc(100% - ${px(44)}), transparent)` : undefined,
          }}
        >
          {nothing && (
            <p className="text-[var(--color-ink-muted)]" style={{ paddingTop: px(22), fontSize: `max(13px, ${px(18)})` }}>
              No notes on the desktop. Put one there from its menu.
            </p>
          )}
          <ul>
            {view.desktop.map((entry) => row(entry, "desktop"))}
            {view.apps.map((entry) => row(entry, "apps"))}
          </ul>
          {view.off.length > 0 && (
            <>
              <p
                className="uppercase text-[var(--color-ink-muted)]"
                style={{ marginTop: px(14), fontSize: `max(11px, ${px(14)})`, letterSpacing: "0.08em" }}
              >
                Recently taken off
              </p>
              <ul>{view.off.map((entry) => row(entry, "off"))}</ul>
            </>
          )}
        </div>
        <div className="flex shrink-0 items-center justify-between" style={{ height: px(50.4), gap: px(12) }}>
          <button
            type="button"
            onClick={() => setAll(hidden)}
            className="text-[var(--color-ink)] transition-colors hover:text-[var(--color-home-heading)]"
            style={{ fontSize: `max(13px, ${px(18)})` }}
          >
            {hidden ? "Show all" : "Hide all"}
          </button>
          <span className="truncate text-[var(--color-ink-muted)]" style={{ fontSize: `max(12px, ${px(15)})` }}>
            Click a note to open it
          </span>
        </div>
      </div>
    </section>
  );
}

/** One row: the note's face, its name and status (a click opens it), and its actions. */
function DesktopRowItem({
  row,
  group,
  compact,
  onOpen,
  onPatch,
}: {
  row: DesktopRow;
  group: Group;
  /** A narrow box: the actions are icons (named, with a tooltip). */
  compact: boolean;
  onOpen: () => void;
  onPatch: (patch: { on_desktop?: boolean; overlay_open?: boolean }) => void;
}) {
  const { note, status, live } = row;
  const name = noteName(note);
  const off = group === "off";
  const actions: { label: string; kind: ActionKind; patch: { on_desktop?: boolean; overlay_open?: boolean } }[] =
    group === "desktop"
      ? [
          note.overlay_open
            ? { label: "Shrink to square", kind: "square", patch: { overlay_open: false } }
            : { label: "Open as card", kind: "card", patch: { overlay_open: true } },
          { label: "Take off", kind: "off", patch: { on_desktop: false } },
        ]
      : group === "apps"
        ? [{ label: "Keep on desktop", kind: "keep", patch: { on_desktop: true } }]
        : [{ label: "Put back", kind: "keep", patch: { on_desktop: true } }];

  return (
    <li
      className="group/row flex items-center border-b border-[var(--color-home-card-rule)] transition-colors hover:bg-[var(--color-surface-overlay)] focus-within:bg-[var(--color-surface-overlay)]"
      style={{
        minHeight: px(70.8),
        gap: px(12),
        margin: `0 ${px(-ROW_BLEED)}`,
        padding: `0 ${px(ROW_BLEED)}`,
        borderRadius: px(8),
      }}
    >
      <button
        type="button"
        onClick={onOpen}
        aria-label={`Open ${name}, ${status}`}
        className="flex min-w-0 flex-1 items-center text-left"
        style={{ gap: px(18), minHeight: px(70.8) }}
      >
        <Face note={note} dim={off || !live} />
        <span className="flex min-w-0 flex-col" style={{ gap: px(2) }}>
          <span
            className={`truncate ${off ? "text-[var(--color-ink-muted)]" : "text-[var(--color-ink)]"}`}
            style={{ fontSize: `max(13px, ${px(19.2)})` }}
          >
            {name}
          </span>
          <span
            className="flex items-center text-[var(--color-ink-muted)]"
            style={{ gap: px(7), fontSize: `max(12px, ${px(15)})` }}
          >
            {live && (
              <span
                aria-hidden="true"
                className="shrink-0 rounded-full bg-[var(--color-home-switch-on)]"
                style={{ width: px(8), height: px(8) }}
              />
            )}
            <span className="truncate">{status}</span>
          </span>
        </span>
      </button>
      <span
        className={`flex shrink-0 transition-opacity ${
          off ? "" : "opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100"
        }`}
        style={{ gap: px(8) }}
      >
        {actions.map((action) => (
          <button
            key={action.label}
            type="button"
            onClick={() => onPatch(action.patch)}
            aria-label={action.label}
            title={compact ? action.label : undefined}
            className="flex items-center justify-center rounded-full border border-[var(--color-home-card-line)] text-[var(--color-ink)] transition-colors hover:bg-[var(--color-surface-overlay)]"
            style={
              compact
                ? { width: "max(28px, calc(32px * var(--k, 1)))", height: "max(28px, calc(32px * var(--k, 1)))" }
                : { fontSize: `max(12px, ${px(16)})`, padding: `${px(5)} ${px(12)}`, whiteSpace: "nowrap" }
            }
          >
            {compact ? (
              <svg
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth={1.4}
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                style={{ width: "55%", height: "55%" }}
              >
                <path d={ACTION_ICON[action.kind]} />
              </svg>
            ) : (
              action.label
            )}
          </button>
        ))}
      </span>
    </li>
  );
}

/**
 * The note as the overlay draws it: a square with its emoji or two letters on
 * its paper, or, kept open, a small card with its glue strip. Decorative: the
 * row's name says the same.
 */
function Face({ note, dim }: { note: Note; dim: boolean }) {
  const card = note.overlay_open;
  const letters = squareLetters(note.title, note.locked ? "" : note.body_md);
  return (
    <span className="flex shrink-0 justify-center" style={{ width: px(52) }}>
      <span
        aria-hidden="true"
        data-face={card ? "card" : "square"}
        className={`relative flex overflow-hidden transition-opacity ${card ? "items-start justify-start" : "items-center justify-center"} ${
          dim ? "opacity-45" : ""
        }`}
        style={{
          width: px(card ? 52 : 38),
          height: px(38),
          borderRadius: px(card ? 5 : 7),
          background: paperVar(note.color),
          boxShadow: "0 1px 3px rgb(0 0 0 / 0.25)",
          padding: card ? `${px(9)} ${px(6)} 0` : undefined,
        }}
      >
        {card && (
          <span className="absolute inset-x-0 top-0" style={{ height: px(7), background: "rgb(0 0 0 / 0.12)" }} />
        )}
        {note.emoji ? (
          <span style={{ fontSize: px(card ? 18 : 20), lineHeight: 1 }}>{note.emoji}</span>
        ) : (
          <span style={{ fontFamily: "var(--font-display)", fontSize: px(card ? 15 : 17), color: paperInk(note.color) }}>
            {letters}
          </span>
        )}
      </span>
    </span>
  );
}
