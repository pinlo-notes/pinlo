import { useEffect, useRef, useState, type DragEvent, type ReactNode } from "react";

import { NOTE_COLORS } from "../../lib/colors";
import { isAttachmentTag } from "../../lib/tags";
import {
  KINDS,
  KIND_LABELS,
  LIBRARIES,
  LIBRARY_LABELS,
  TIDIES,
  TIDY_LABELS,
  type KindFilter,
  type Library,
  type SidebarCounts,
  type Tidy,
} from "../../lib/notesView";
import { platform } from "../../platform";
import { useCompose } from "../../store/compose";
import { useNotes } from "../../store/notes";
import { useOverlay } from "../../store/overlay";
import { useTags } from "../../store/tags";
import TagEditor from "../overlay/TagEditor";
import type { NoteId, NoteKind, TagId } from "../../types";
import {
  AppIcon,
  ArchiveIcon,
  BellIcon,
  BlankIcon,
  ChecklistIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ClockIcon,
  CopyIcon,
  EyeIcon,
  EyeOffIcon,
  GridIcon,
  ImageIcon,
  MarkdownIcon,
  MonitorIcon,
  PinIcon,
  PlusIcon,
  SlidersIcon,
  TextLinesIcon,
  TitleIcon,
  TrashIcon,
} from "../overlay/icons";
import { droppedIds, isNotesDrag } from "./parts";

/**
 * Your Notes' sidebar, measured off
 * `References/YourNotes/wide-all-notes-*.webp` at 1440 wide (image px ÷
 * 1.389): 265 wide with a hairline at its right edge, 16 in from both sides;
 * the New note split button 49 tall; rows 33 tall on a 36 pitch.
 *
 * Round 3: the library, then **Kind** and
 * **Tidy up**, then **Apps · Colours** folded into one group,
 * closed by default (no "Not attached" row), then
 * **Tags** with New tag and Manage tags. On the desktop carries
 * the hide / show eye that left the toolbar; the detection card
 * went to Settings → Floating notes, which already shows it live.
 * Pinned, Archived, Trash and every tag take notes dropped on them.
 *  While more is below, the foot fades.
 */
export const SIDEBAR_WIDTH = 265;

const LIBRARY_ICONS: Record<Library, ReactNode> = {
  all: <GridIcon size={17} />,
  pinned: <PinIcon size={17} />,
  reminder: <BellIcon size={17} />,
  desktop: <MonitorIcon size={17} />,
  archived: <ArchiveIcon size={17} />,
  trash: <TrashIcon size={17} />,
};

const KIND_ICONS: Record<KindFilter, ReactNode> = {
  simple: <TextLinesIcon size={17} />,
  complex: <MarkdownIcon size={17} />,
  checklist: <ChecklistIcon size={17} />,
  pictures: <ImageIcon size={17} />,
};

const TIDY_ICONS: Record<Tidy, ReactNode> = {
  untitled: <TitleIcon size={17} />,
  empty: <BlankIcon size={17} />,
  stale: <ClockIcon size={17} />,
  same: <CopyIcon size={17} />,
};

/** Where notes can be dropped. */
export type DropTarget = { kind: "pinned" } | { kind: "archived" } | { kind: "trash" } | { kind: "tag"; tagId: TagId };

export function addNote(kind: NoteKind) {
  // The Add form, in the kind asked for. Nothing is written until Save.
  useOverlay.getState().add(useCompose.getState().color, { kind });
}

/** Settings' tag list: the tab, then its Tags card. */
export function manageTags() {
  void useNotes
    .getState()
    .setView("settings")
    .then(() => requestAnimationFrame(() => document.getElementById("settings-tags")?.scrollIntoView({ block: "start" })));
}

export default function NotesSidebar({
  counts,
  desktop = true,
  onDropNotes,
}: {
  counts: SidebarCounts;
  desktop?: boolean;
  onDropNotes: (target: DropTarget, ids: NoteId[]) => void;
}) {
  const library = useNotes((s) => s.library);
  const attached = useNotes((s) => s.attached);
  const color = useNotes((s) => s.color);
  const tagId = useNotes((s) => s.tagId);
  const kind = useNotes((s) => s.kind);
  const tidy = useNotes((s) => s.tidy);
  const sidebarApps = useNotes((s) => s.sidebarApps);
  const setLibrary = useNotes((s) => s.setLibrary);
  const setAttached = useNotes((s) => s.setAttached);
  const setColor = useNotes((s) => s.setColor);
  const setTagId = useNotes((s) => s.setTagId);
  const setKind = useNotes((s) => s.setKind);
  const setTidy = useNotes((s) => s.setTidy);
  const setSidebarApps = useNotes((s) => s.setSidebarApps);
  const tags = useTags((s) => s.tags);
  const [making, setMaking] = useState(false);
  const [over, setOver] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const more = useMoreBelow(scroller);

  /** Drop-target props for a row or chip; `key` names it while a drag is over it. */
  const dropProps = (key: string, target: DropTarget) => ({
    onDragOver: (event: DragEvent) => {
      if (!isNotesDrag(event)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      if (over !== key) setOver(key);
    },
    onDragLeave: () => setOver((current) => (current === key ? null : current)),
    onDrop: (event: DragEvent) => {
      event.preventDefault();
      setOver(null);
      const ids = droppedIds(event);
      if (ids.length > 0) onDropNotes(target, ids);
    },
  });
  const libraryTarget: Partial<Record<Library, DropTarget>> = {
    pinned: { kind: "pinned" },
    archived: { kind: "archived" },
    trash: { kind: "trash" },
  };

  return (
    <aside
      aria-label="Your Notes filters"
      className="relative flex shrink-0 flex-col border-r border-[var(--color-home-panel-line)]"
      style={{ width: SIDEBAR_WIDTH }}
    >
      {/* No scroll bar drawn (the reference has none); the foot fades while more is below. */}
      <div
        ref={scroller}
        data-notes-sidebar-scroll
        className="flex min-h-0 flex-1 flex-col overflow-y-auto"
        style={{ padding: "19px 16px 20px", scrollbarWidth: "none" }}
      >
        <NewNoteButton />

        <nav aria-label="Notes views" className="flex shrink-0 flex-col" style={{ marginTop: 17, gap: 3 }}>
          {LIBRARIES.filter((key) => desktop || key !== "desktop").map((key) => {
            const target = libraryTarget[key];
            return (
              <Row
                key={key}
                icon={LIBRARY_ICONS[key]}
                label={LIBRARY_LABELS[key]}
                count={counts.library[key]}
                active={library === key}
                dropping={over === `library:${key}`}
                onClick={() => setLibrary(key)}
                extra={key === "desktop" ? <DesktopEye /> : undefined}
                drop={target ? dropProps(`library:${key}`, target) : undefined}
              />
            );
          })}
        </nav>

        <Group label="Kind">
          {KINDS.map((key) => (
            <Row
              key={key}
              icon={KIND_ICONS[key]}
              label={KIND_LABELS[key]}
              count={counts.kinds[key]}
              active={kind === key}
              onClick={() => setKind(kind === key ? null : key)}
            />
          ))}
        </Group>

        <Group label="Tidy up">
          {TIDIES.map((key) => (
            <Row
              key={key}
              icon={TIDY_ICONS[key]}
              label={TIDY_LABELS[key]}
              count={counts.tidy[key]}
              active={tidy === key}
              onClick={() => setTidy(tidy === key ? null : key)}
            />
          ))}
        </Group>

        <Group label={desktop ? "Apps · Colours" : "Colours"} open={sidebarApps} onToggle={() => setSidebarApps(!sidebarApps)}>
          {desktop &&
            counts.apps.map((app) => (
              <Row
                key={app.target}
                icon={<AppIcon size={17} />}
                label={app.label}
                title={app.target}
                count={app.count}
                active={attached === app.target}
                onClick={() => setAttached(attached === app.target ? null : app.target)}
              />
            ))}
          <div role="group" aria-label="Colour" className="flex flex-wrap" style={{ gap: 8, padding: "6px 0 2px 10px" }}>
            {NOTE_COLORS.map((paper) => {
              const active = color !== null && color.toLowerCase() === paper.value.toLowerCase();
              return (
                <button
                  key={paper.value}
                  type="button"
                  aria-label={paper.name}
                  aria-pressed={active}
                  title={paper.name}
                  onClick={() => setColor(active ? null : paper.value)}
                  className="shrink-0 rounded-full transition hover:scale-110"
                  style={{
                    width: 20,
                    height: 20,
                    background: paper.value,
                    boxShadow: active ? "0 0 0 2px var(--color-surface-raised), 0 0 0 3.5px var(--color-ink)" : undefined,
                  }}
                />
              );
            })}
          </div>
        </Group>

        <Group
          label="Tags"
          action={
            <span className="flex" style={{ gap: 2 }}>
              <IconButton label="New tag" onClick={() => setMaking(true)}>
                <PlusIcon size={15} />
              </IconButton>
              <IconButton label="Manage tags" onClick={manageTags}>
                <SlidersIcon size={15} />
              </IconButton>
            </span>
          }
        >
          {tags.length > 0 && (
            <div className="flex flex-wrap" style={{ gap: "9px 7px" }}>
              {tags.map((tag) => {
                const active = tagId === tag.id;
                const dropping = over === `tag:${tag.id}`;
                return (
                  <button
                    key={tag.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setTagId(active ? null : tag.id)}
                    {...dropProps(`tag:${tag.id}`, { kind: "tag", tagId: tag.id })}
                    className={`flex items-center rounded-full border transition-colors ${
                      dropping
                        ? "border-2 border-[var(--color-ink)] bg-[var(--color-surface-overlay)]"
                        : active
                          ? "border-[var(--color-ink)] bg-[var(--color-surface-overlay)]"
                          : "border-[var(--color-home-panel-line)] hover:bg-[var(--color-surface-overlay)]"
                    }`}
                    style={{ height: 27, padding: "0 11px", gap: 4, fontSize: 14 }}
                    title={isAttachmentTag(tag) ? `Floats with ${tag.attached_label || tag.attached_target}` : undefined}
                  >
                    {isAttachmentTag(tag) && (
                      <span aria-hidden="true" className="flex text-[var(--color-ink-muted)]">
                        <AppIcon size={13} />
                      </span>
                    )}
                    <span className="max-w-36 truncate">#{tag.name}</span>
                    <span className="text-[var(--color-ink-muted)]">{counts.tags[tag.id] ?? 0}</span>
                  </button>
                );
              })}
            </div>
          )}
        </Group>
      </div>

      {more && (
        <div
          aria-hidden="true"
          data-sidebar-fade
          className="pointer-events-none absolute inset-x-0 bottom-0"
          style={{ height: 44, background: "linear-gradient(to bottom, transparent, var(--color-surface-raised))" }}
        />
      )}
      {making && <TagEditor tag={null} onClose={() => setMaking(false)} />}
    </aside>
  );
}

/** Whether the scroll area has more below what shows. */
function useMoreBelow(ref: React.RefObject<HTMLDivElement | null>): boolean {
  const [more, setMore] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const check = () => setMore(element.scrollTop + element.clientHeight < element.scrollHeight - 2);
    check();
    element.addEventListener("scroll", check, { passive: true });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(check);
    observer?.observe(element);
    if (element.firstElementChild) observer?.observe(element.firstElementChild);
    const mutations = typeof MutationObserver === "undefined" ? null : new MutationObserver(check);
    mutations?.observe(element, { childList: true, subtree: true });
    return () => {
      element.removeEventListener("scroll", check);
      observer?.disconnect();
      mutations?.disconnect();
    };
  }, [ref]);
  return more;
}

/**
 * Hide / Show desktop notes: the overlay's own hide and reveal,
 * on the On the desktop row since it left the toolbar — read back from the
 * shell and kept in step with the tray and the hotkey. Desktop only.
 */
function DesktopEye() {
  const [available, setAvailable] = useState(false);
  const [visible, setVisible] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let stop: (() => void) | undefined;
    let cancelled = false;
    void (async () => {
      const host = await platform();
      if (cancelled || !host.hasDesktopSurfaces) return;
      setAvailable(true);
      setVisible(await host.overlayVisible());
      stop = await host.onOverlayVisibility(setVisible);
    })().catch(() => setAvailable(false));
    return () => {
      cancelled = true;
      stop?.();
    };
  }, []);

  if (!available) return null;
  const label = visible ? "Hide desktop notes" : "Show desktop notes";
  return (
    <span
      role="button"
      tabIndex={0}
      aria-label={label}
      aria-pressed={!visible}
      aria-disabled={busy}
      title={`${label} (Ctrl+Shift+Alt+H)`}
      onClick={(event) => {
        event.stopPropagation();
        if (busy) return;
        setBusy(true);
        void platform()
          .then((host) => host.setOverlayVisible(!visible))
          .then(setVisible)
          .finally(() => setBusy(false));
      }}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        event.stopPropagation();
        (event.currentTarget as HTMLElement).click();
      }}
      className="flex shrink-0 items-center justify-center rounded-md border border-[var(--color-home-panel-line)] text-[var(--color-ink-muted)] hover:bg-[var(--color-surface-raised)] hover:text-[var(--color-ink)]"
      style={{ width: 24, height: 24 }}
    >
      {visible ? <EyeIcon size={14} /> : <EyeOffIcon size={14} />}
    </span>
  );
}

/** "+ New note  N | ▾" — the button starts a Simple note; ▾ offers both kinds. */
function NewNoteButton() {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      if (!wrap.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.stopPropagation();
        setOpen(false);
      }
    }
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open]);

  const choose = (kind: NoteKind) => {
    setOpen(false);
    addNote(kind);
  };

  return (
    <div ref={wrap} className="relative shrink-0">
      <div
        className="flex overflow-hidden bg-[var(--color-home-button)] text-[var(--color-home-button-ink)]"
        style={{ height: 49, borderRadius: 10, boxShadow: "0 6px 16px -10px rgb(0 0 0 / 0.5)" }}
      >
        <button
          type="button"
          aria-label="New note"
          aria-keyshortcuts="N"
          title="New note (N)"
          onClick={() => addNote("simple")}
          className="flex flex-1 items-center transition hover:brightness-105"
          style={{ paddingLeft: 17, gap: 12, fontSize: 16, fontWeight: 600 }}
        >
          <PlusIcon size={18} />
          <span className="flex-1 text-left">New note</span>
          <kbd
            aria-hidden="true"
            className="flex items-center justify-center rounded-md"
            style={{ width: 22, height: 22, marginRight: 16, fontSize: 12, fontFamily: "var(--font-body)", background: "rgb(0 0 0 / 0.12)" }}
          >
            N
          </kbd>
        </button>
        <button
          type="button"
          aria-label="New note options"
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
          className="flex items-center justify-center border-l border-black/15 transition hover:brightness-105"
          style={{ width: 42 }}
        >
          <ChevronDownIcon size={18} />
        </button>
      </div>
      {open && (
        <div
          role="menu"
          aria-label="New note"
          className="absolute right-0 left-0 z-30 border border-[var(--color-overlay-line)] bg-[var(--color-overlay-panel)] motion-safe:animate-[pinlo-fade-in_var(--duration-fast)_var(--ease-out)]"
          style={{ top: 55, padding: 6, borderRadius: 10, boxShadow: "0 24px 60px -20px rgb(0 0 0 / 0.55)" }}
        >
          {(
            [
              ["simple", "Simple note", "Text and a checklist"],
              ["complex", "Complex note", "Formatted, Markdown"],
            ] as const
          ).map(([kind, label, hint]) => (
            <button
              key={kind}
              type="button"
              role="menuitem"
              onClick={() => choose(kind)}
              className="flex w-full flex-col items-start rounded-md text-left hover:bg-[var(--color-overlay-button)] focus-visible:bg-[var(--color-overlay-button)]"
              style={{ padding: "7px 10px" }}
            >
              <span style={{ fontSize: 15 }}>{label}</span>
              <span className="text-[var(--color-ink-muted)]" style={{ fontSize: 12.5 }}>
                {hint}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function IconButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className="flex items-center justify-center rounded-md text-[var(--color-ink-muted)] transition-colors hover:bg-[var(--color-surface-overlay)] hover:text-[var(--color-ink)]"
      style={{ width: 22, height: 22 }}
    >
      {children}
    </button>
  );
}

/**
 * A sidebar group: its small-caps heading (with an action at its right), or,
 * with `onToggle`, a heading that opens and closes the group.
 */
function Group({
  label,
  action,
  open = true,
  onToggle,
  children,
}: {
  label: string;
  action?: ReactNode;
  open?: boolean;
  onToggle?: () => void;
  children: ReactNode;
}) {
  const text = { fontSize: 11.5, letterSpacing: "0.14em", fontWeight: 600 } as const;
  const heading = onToggle ? (
    <h2 className="m-0">
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="flex items-center uppercase text-[var(--color-ink-muted)] hover:text-[var(--color-ink)]"
        style={{ ...text, padding: "0 0 5px 6px", gap: 4 }}
      >
        {open ? <ChevronDownIcon size={13} /> : <ChevronRightIcon size={13} />}
        {label}
      </button>
    </h2>
  ) : (
    <h2 className="uppercase text-[var(--color-ink-muted)]" style={{ ...text, padding: "0 0 5px 11px" }}>
      {label}
    </h2>
  );
  return (
    <div role="group" aria-label={label} className="flex shrink-0 flex-col" style={{ marginTop: 20, gap: 3 }}>
      {action ? (
        // The heading keeps its own box, so the group's rhythm is the
        // other groups'; the action sits at its right, centred on the label.
        <div className="flex items-start justify-between" style={{ paddingRight: 4 }}>
          {heading}
          <span className="flex" style={{ marginTop: -2.5 }}>
            {action}
          </span>
        </div>
      ) : (
        heading
      )}
      {open && children}
    </div>
  );
}

function Row({
  icon,
  label,
  title,
  count,
  active,
  dropping = false,
  extra,
  drop,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  title?: string;
  count: number;
  active: boolean;
  dropping?: boolean;
  extra?: ReactNode | undefined;
  drop?: { onDragOver: (event: DragEvent) => void; onDragLeave: () => void; onDrop: (event: DragEvent) => void } | undefined;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-current={active ? "true" : undefined}
      {...drop}
      className={`flex w-full shrink-0 items-center text-left transition-colors ${
        dropping
          ? "bg-[var(--color-surface-overlay)] shadow-[inset_0_0_0_2px_var(--color-ink)]"
          : active
            ? "bg-[var(--color-surface-overlay)]"
            : "hover:bg-[var(--color-surface-overlay)]"
      }`}
      style={{ height: 33, borderRadius: 8, padding: "0 12px 0 11px", gap: 12, fontSize: 15 }}
    >
      <span className={`flex shrink-0 ${active ? "" : "text-[var(--color-ink-muted)]"}`}>{icon}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {extra}
      <span className="shrink-0 text-[var(--color-ink-muted)] tabular-nums" style={{ fontSize: 13.5 }}>
        {count}
      </span>
    </button>
  );
}
