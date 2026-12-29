import { useEffect, useRef, useState, type ReactNode } from "react";

import { NOTE_COLORS } from "../../lib/colors";
import { destinationOf, formatName } from "../../lib/exportDestinations";
import { appLabel, inverseBulkAction, type Library } from "../../lib/notesView";
import { CURRENT_PLATFORM } from "../../lib/platform";
import { useStageScale } from "../../lib/stage";
import { isAttachmentTag, sameApp } from "../../lib/tags";
import ShortcutHint from "../ShortcutHint";
import { platform } from "../../platform";
import { useNotes } from "../../store/notes";
import type { Attachment, BulkAction, ExportFormat, Note, NoteId, Tag, TagId } from "../../types";
import { reportFailure } from "../../store/undo";
import ExportList from "../ExportList";
import { quoted } from "../UndoToast";
import AttachList from "../overlay/AttachList";
import TagEditor from "../overlay/TagEditor";
import {
  AppIcon,
  ArchiveIcon,
  CheckIcon,
  DownloadIcon,
  PlusIcon,
  MonitorIcon,
  PaletteIcon,
  PinIcon,
  RestoreIcon,
  TagIcon,
  TrashIcon,
} from "../overlay/icons";

/**
 * Select mode's bulk bar, from
 * `References/YourNotes/wide-select-list-*.webp` at 1440 wide (image px ÷
 * 1.389): a 53px bar floating 22 above the bottom, centred on the page's
 * content; "N selected", Pin, Recolour, Tag, Attach to…, Show on desktop,
 * Export, Archive, Trash, a rule, Clear (it shows whenever a note is
 * ticked, and Clear drops the ticks; there is no Select mode). In Trash: Restore and Delete
 * forever. Where the bar would not fit with its words (a narrower window)
 * it keeps only the icons, each still named for a screen reader; in a
 * narrow window (F1.5 session 3, a content column under 600) it also closes
 * up, so the whole bar fits at 480 wide.
 *
 * Pin, Archive, Trash, Restore and Delete forever go through `bulk_apply`
 * (one transaction; undo is its inverse). Recolour, Tag, Attach to and Show
 * on desktop are one `update_note` / `set_note_tags` per note — no new IPC —
 * and undo writes each note's old value back.
 */
export const BAR_HEIGHT = 53;
export const BAR_BOTTOM = 22;

/**
 * Bottom padding for the page's scroll area. The bar floats over the content's
 * bottom, so in Select mode the last row or card must be able to scroll clear
 * of it — on the wide page as in a narrow window.
 */
export function scrollBottomPadding(manageMode: boolean): number {
  return manageMode ? BAR_BOTTOM + BAR_HEIGHT + 16 : 30;
}

/** What the page shows after an action: the toast's words and, when it can be undone, how. */
export type BulkResult = (message: string, undo?: () => void) => void;

type Panel = "recolour" | "tag" | "attach" | "export" | null;


function count(n: number): string {
  return `${n} note${n === 1 ? "" : "s"}`;
}

export default function BulkBar({
  notes,
  visibleIds,
  library,
  tags,
  tagsOf,
  onResult,
  onDeleteForever,
  onDone,
}: {
  /** The ticked notes. */
  notes: Note[];
  /** Every note the page shows, for Ctrl+A. */
  visibleIds: NoteId[];
  library: Library;
  tags: Tag[];
  tagsOf: (id: NoteId) => TagId[];
  onResult: BulkResult;
  /** Delete forever cannot be undone: the page asks first. */
  onDeleteForever: (ids: NoteId[]) => void;
  onDone: () => void;
}) {
  const k = useStageScale();
  const bulkIds = useNotes((s) => s.bulkIds);
  const patchMany = useNotes((s) => s.patchMany);
  const setTagsMany = useNotes((s) => s.setTagsMany);
  const selectAll = useNotes((s) => s.selectAll);
  const [panel, setPanel] = useState<Panel>(null);
  const [makingTag, setMakingTag] = useState(false);
  const [desktop, setDesktop] = useState(false);
  const bar = useRef<HTMLDivElement>(null);

  const ids = notes.map((note) => note.id);
  const none = notes.length === 0;
  const trash = library === "trash";
  const allPinned = !none && notes.every((note) => note.pinned);
  const allOnDesktop = !none && notes.every((note) => note.on_desktop);
  const allArchived = !none && notes.every((note) => note.archived_at !== null);

  useEffect(() => {
    let cancelled = false;
    void platform()
      .then((host) => !cancelled && setDesktop(host.hasDesktopSurfaces))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  // Esc closes an open panel before it leaves Select mode; Ctrl+A ticks every note shown.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && panel) {
        event.preventDefault();
        event.stopPropagation();
        setPanel(null);
        return;
      }
      const typing = event.target instanceof HTMLElement && event.target.closest("input, textarea, [contenteditable]");
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "a" && !typing) {
        event.preventDefault();
        selectAll(visibleIds);
      }
    }
    function onPointerDown(event: PointerEvent) {
      if (panel && !bar.current?.contains(event.target as Node)) setPanel(null);
    }
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [panel, selectAll, visibleIds]);

  /** A `bulk_apply` action on `targets`, undone by its inverse. */
  async function lifecycle(action: BulkAction, targets: NoteId[], message: string, keepSelection: boolean) {
    setPanel(null);
    if (targets.length === 0) return;
    const written = await bulkIds(targets, action);
    if (said()) return;
    if (written === 0) return;
    // The store drops the selection after a lifecycle change; notes that stay
    // on the page (pinned, unpinned) stay ticked so the next action can follow.
    if (keepSelection) selectAll(ids);
    const inverse = inverseBulkAction(action);
    onResult(message, inverse ? () => void bulkIds(targets, inverse) : undefined);
  }

  /** One patch per note, undone by writing each note's old values back. */
  async function patch(patches: Parameters<typeof patchMany>[0], undo: Parameters<typeof patchMany>[0], message: string) {
    setPanel(null);
    const written = await patchMany(patches);
    // Say what was written, not what was asked for.
    if (written === 0) {
      said();
      return;
    }
    const partly = written < patches.length ? message.replace(/^(\S+) (\d+) notes?/, (_, verb) => `${verb} ${written} of ${count(patches.length)}`) : message;
    onResult(partly, () => void patchMany(undo));
  }

  function pin() {
    const targets = notes.filter((note) => note.pinned === allPinned).map((note) => note.id);
    void lifecycle(allPinned ? "unpin" : "pin", targets, `${allPinned ? "Unpinned" : "Pinned"} ${count(targets.length)}`, true);
  }

  function recolour(color: string) {
    void patch(
      notes.map((note) => ({ id: note.id, color })),
      notes.map((note) => ({ id: note.id, color: note.color })),
      `Recoloured ${count(notes.length)}`,
    );
  }

  function attach(attachment: Attachment | null) {
    void patch(
      notes.map((note) => ({ id: note.id, attach: attachment })),
      notes.map((note) => ({
        id: note.id,
        attach: note.attached_target
          ? { platform: note.attached_platform ?? CURRENT_PLATFORM, target: note.attached_target, label: note.attached_label ?? appLabel(note.attached_target) }
          : null,
      })),
      attachment ? `Attached ${count(notes.length)} to ${attachment.label}` : `Detached ${count(notes.length)}`,
    );
  }

  function showOnDesktop() {
    const on = !allOnDesktop;
    const targets = notes.filter((note) => note.on_desktop !== on);
    void patch(
      targets.map((note) => ({ id: note.id, on_desktop: on })),
      targets.map((note) => ({ id: note.id, on_desktop: !on })),
      on ? `Put ${count(targets.length)} on the desktop` : `Took ${count(targets.length)} off the desktop`,
    );
  }

  function toggleTag(tag: Tag) {
    setPanel(null);
    const before = notes.map((note) => ({ id: note.id, tagIds: tagsOf(note.id) }));
    const everyHas = before.every((entry) => entry.tagIds.includes(tag.id));
    const after = before.map((entry) => ({
      id: entry.id,
      tagIds: everyHas ? entry.tagIds.filter((id) => id !== tag.id) : [...new Set([...entry.tagIds, tag.id])],
    }));
    const message = everyHas ? `Removed #${tag.name} from ${count(notes.length)}` : `Added #${tag.name} to ${count(notes.length)}`;
    void setTagsMany(after).then(() => {
      if (!said()) onResult(message, () => void setTagsMany(before));
    });
  }

  /** A tag just made from the Tag panel goes onto every ticked note; undo takes it off again (the tag stays). */
  function addNewTag(tag: Tag) {
    const before = notes.map((note) => ({ id: note.id, tagIds: tagsOf(note.id) }));
    const after = before.map((entry) => ({ id: entry.id, tagIds: [...new Set([...entry.tagIds, tag.id])] }));
    const message = `Added #${tag.name} to ${count(notes.length)}`;
    void setTagsMany(after).then(() => {
      if (!said()) onResult(message, () => void setTagsMany(before));
    });
  }

  async function exportAs(format: ExportFormat) {
    setPanel(null);
    // A locked note's body must not leave it, not even with others.
    const readable = notes.filter((note) => !note.locked).map((note) => note.id);
    const left = ids.length - readable.length;
    if (readable.length === 0) {
      onResult("Locked notes aren't exported");
      return;
    }
    const host = await platform();
    const folder = await host.pickFolder();
    if (!folder) return;
    try {
      const written = await host.exportNotes(readable, format, folder);
      const to = destinationOf(format) ? ` to ${formatName(format)}` : "";
      onResult(left > 0 ? `Exported ${count(written)}${to}, left out ${left} locked` : `Exported ${count(written)}${to}`);
    } catch (error) {
      reportFailure(`export ${count(readable.length)}`, error);
    }
  }

  /**
   * If the last write failed, says so in the shared toast (as an
   * error, with no Undo) instead of its success message, and returns true.
   */
  function said(): boolean {
    const error = useNotes.getState().error;
    if (error === null) return false;
    reportFailure(`change ${count(ids.length)}`, error);
    return true;
  }

  const toggle = (next: Panel) => setPanel((open) => (open === next ? null : next));

  return (
    <>
    <div
      ref={bar}
      role="toolbar"
      aria-label="Bulk actions"
      data-bulk-bar
      className="absolute z-30 flex items-center gap-1 border border-[var(--color-overlay-line)] bg-[var(--color-overlay-panel)] pr-1.5 pl-[19px] text-[var(--color-home-greeting)] motion-safe:animate-[pinlo-rise-in_var(--duration-base)_var(--ease-out)] @max-[600px]:gap-0.5 @max-[600px]:pl-[13px]"
      style={{
        ["--k" as string]: k,
        left: "50%",
        transform: "translateX(-50%)",
        bottom: BAR_BOTTOM,
        height: BAR_HEIGHT,
        maxWidth: "calc(100% - 40px)",
        borderRadius: 12,
        boxShadow: "0 22px 50px -24px rgb(0 0 0 / 0.6)",
      }}
    >
      <span className="mr-3.5 shrink-0 whitespace-nowrap font-semibold @max-[600px]:mr-1.5" style={{ fontSize: 15 }} aria-live="polite">
        {notes.length} selected
      </span>

      {trash ? (
        <>
          <Action icon={<RestoreIcon size={17} />} label="Restore" disabled={none} onClick={() => void lifecycle("restore", ids, `Restored ${count(ids.length)}`, false)} />
          <Action icon={<TrashIcon size={17} />} label="Delete forever" danger disabled={none} onClick={() => onDeleteForever(ids)} />
        </>
      ) : (
        <>
          <Action icon={<PinIcon size={17} />} label={allPinned ? "Unpin" : "Pin"} disabled={none} onClick={pin} />
          <span className="relative flex">
            <Action icon={<PaletteIcon size={17} />} label="Recolour" disabled={none} expanded={panel === "recolour"} onClick={() => toggle("recolour")} />
            {panel === "recolour" && (
              <Popover label="Recolour">
                <div className="flex items-center" style={{ gap: 7, padding: 6 }}>
                  {NOTE_COLORS.map((option) => {
                    const every = notes.every((note) => note.color.toLowerCase() === option.value.toLowerCase());
                    return (
                      <button
                        key={option.value}
                        type="button"
                        role="menuitemradio"
                        aria-checked={every}
                        aria-label={option.name}
                        title={option.name}
                        onClick={() => recolour(option.value)}
                        className="shrink-0 rounded-full transition hover:scale-110"
                        style={{
                          width: 24,
                          height: 24,
                          background: option.value,
                          boxShadow: every ? "0 0 0 2px var(--color-overlay-panel), 0 0 0 3.5px var(--color-home-greeting)" : undefined,
                        }}
                      />
                    );
                  })}
                </div>
              </Popover>
            )}
          </span>
          <span className="relative flex">
            <Action icon={<TagIcon size={17} />} label="Tag" disabled={none} expanded={panel === "tag"} onClick={() => toggle("tag")} />
            {panel === "tag" && (
              <Popover label="Tag">
                {tags.length === 0 ? (
                  <p className="text-[var(--color-ink-muted)]" style={{ padding: "8px 12px", fontSize: 14, width: 220 }}>
                    No tags yet.
                  </p>
                ) : (
                  <div className="flex flex-col" style={{ minWidth: 200, maxHeight: 280, overflowY: "auto" }}>
                    {tags.map((tag) => {
                      const having = notes.filter((note) => tagsOf(note.id).includes(tag.id)).length;
                      const state = having === notes.length ? "true" : having === 0 ? "false" : "mixed";
                      return (
                        <button
                          key={tag.id}
                          type="button"
                          role="menuitemcheckbox"
                          aria-checked={state}
                          onClick={() => toggleTag(tag)}
                          className="flex items-center text-left hover:bg-[var(--color-overlay-button)]"
                          style={{ height: 38, gap: 10, padding: "0 12px", borderRadius: 8, fontSize: 15 }}
                        >
                          <span
                            aria-hidden="true"
                            className="flex shrink-0 items-center justify-center border border-[var(--color-overlay-line)]"
                            style={{ width: 18, height: 18, borderRadius: 4 }}
                          >
                            {state === "true" ? <CheckIcon size={14} /> : state === "mixed" ? "–" : null}
                          </span>
                          {isAttachmentTag(tag) && (
                            <span aria-hidden="true" className="flex shrink-0 text-[var(--color-overlay-icon)]">
                              <AppIcon size={14} />
                            </span>
                          )}
                          <span className="flex-1 truncate">#{tag.name}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
                <div aria-hidden="true" className="bg-[var(--color-overlay-line)]" style={{ height: 1, margin: "4px 6px" }} />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setPanel(null);
                    setMakingTag(true);
                  }}
                  className="flex w-full items-center text-left hover:bg-[var(--color-overlay-button)]"
                  style={{ height: 38, gap: 10, padding: "0 12px", borderRadius: 8, fontSize: 15 }}
                >
                  <span aria-hidden="true" className="flex shrink-0 items-center justify-center text-[var(--color-overlay-icon)]" style={{ width: 18 }}>
                    <PlusIcon size={15} />
                  </span>
                  <span className="flex-1">New tag…</span>
                </button>
              </Popover>
            )}
          </span>
          {desktop && (
            <span className="relative flex">
              <Action icon={<AppIcon size={17} />} label="Attach to…" disabled={none} expanded={panel === "attach"} onClick={() => toggle("attach")} />
              {panel === "attach" && (
                <Popover label="Attach to" wide>
                  <AttachList current={sharedAttachment(notes)} detachLabel={notes.some((note) => note.attached_target) ? "Detach" : null} onAttach={attach} />
                </Popover>
              )}
            </span>
          )}
          <Action
            icon={<MonitorIcon size={17} />}
            label={allOnDesktop ? "Take off desktop" : "Show on desktop"}
            disabled={none}
            onClick={showOnDesktop}
          />
          {desktop && (
            <span className="relative flex">
              <Action icon={<DownloadIcon size={17} />} label="Export" disabled={none} expanded={panel === "export"} onClick={() => toggle("export")} />
              {panel === "export" && (
                <Popover label="Export">
                  <div style={{ width: 340, padding: "4px 2px" }}>
                    <ExportList mode="menu" many onPick={(format) => void exportAs(format)} />
                  </div>
                </Popover>
              )}
            </span>
          )}
          {allArchived ? (
            <Action icon={<ArchiveIcon size={17} />} label="Unarchive" disabled={none} onClick={() => void lifecycle("unarchive", ids, `Unarchived ${count(ids.length)}`, false)} />
          ) : (
            <Action icon={<ArchiveIcon size={17} />} label="Archive" disabled={none} onClick={() => void lifecycle("archive", ids, `Archived ${count(ids.length)}`, false)} />
          )}
          <Action
            icon={<TrashIcon size={17} />}
            label="Trash"
            danger
            disabled={none}
            onClick={() =>
              void lifecycle("trash", ids, notes.length === 1 && notes[0] ? `Moved ${quoted(notes[0])} to Trash` : `Moved ${count(ids.length)} to Trash`, false)
            }
          />
        </>
      )}

      <span aria-hidden="true" className="shrink-0 self-stretch bg-[var(--color-overlay-line)]" style={{ width: 1, margin: "11px 6px" }} />
      <button
        type="button"
        aria-label="Clear the selection"
        onClick={onDone}
        className="shrink-0 bg-[var(--color-overlay-primary)] font-semibold text-[var(--color-overlay-primary-ink)] hover:brightness-95"
        style={{ height: 39, padding: "0 13px", borderRadius: 8, fontSize: 15 }}
      >
        Clear
      </button>
      {/*
       * The corner hint, under the bar's right end in the gap
       * above the window's foot: shown the whole time a selection is on.
       */}
      <ShortcutHint show keys={["Ctrl+A all", "Esc clear"]} className="absolute" style={{ right: 6, top: "calc(100% + 3px)" }} />
    </div>
    {makingTag && <TagEditor tag={null} onClose={() => setMakingTag(false)} onSaved={addNewTag} />}
    </>
  );
}

/** The one attachment every ticked note shares, for Attach to…'s tick. */
function sharedAttachment(notes: Note[]): { target: string; label: string } | null {
  const first = notes[0]?.attached_target;
  if (!first || !notes.every((note) => note.attached_target !== null && sameApp(note.attached_target, first))) return null;
  return { target: first, label: notes[0]?.attached_label || appLabel(first) };
}

function Action({
  icon,
  label,
  danger,
  disabled,
  expanded,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  danger?: boolean;
  disabled?: boolean;
  expanded?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-expanded={expanded}
      aria-haspopup={expanded === undefined ? undefined : "menu"}
      className={`flex shrink-0 items-center whitespace-nowrap rounded-lg px-[7px] transition hover:bg-[var(--color-overlay-button)] @max-[600px]:px-[5px] disabled:text-[var(--color-ink-muted)] disabled:hover:bg-transparent ${
        danger ? "text-[var(--color-overlay-danger)]" : ""
      } ${expanded ? "bg-[var(--color-overlay-button)]" : ""}`}
      style={{ height: 37, gap: 8, fontSize: 15 }}
    >
      <span className={danger ? "" : "text-[var(--color-overlay-icon)]"} style={{ display: "flex" }}>
        {icon}
      </span>
      {/* Words go (still read out) when the bar runs out of room. */}
      <span data-bulk-label className="@max-[1040px]:sr-only">
        {label}
      </span>
    </button>
  );
}

function Popover({ label, wide, children }: { label: string; wide?: boolean; children: ReactNode }) {
  return (
    <div
      role="menu"
      aria-label={label}
      className="absolute bottom-full left-0 z-40 border border-[var(--color-overlay-line)] bg-[var(--color-overlay-panel)] motion-safe:animate-[pinlo-fade-in_var(--duration-fast)_var(--ease-out)]"
      style={{
        marginBottom: 12,
        padding: 6,
        borderRadius: 13,
        width: wide ? 314 : undefined,
        fontFamily: "var(--font-body)",
        boxShadow: "0 24px 60px -20px rgb(0 0 0 / 0.55)",
      }}
    >
      {children}
    </div>
  );
}
