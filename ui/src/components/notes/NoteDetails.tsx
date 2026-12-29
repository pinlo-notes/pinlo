import type { ReactNode } from "react";

import { depthOf } from "../../lib/checklist";
import { paperInk, paperInkAt, paperStrip, paperVar } from "../../lib/colors";
import { noteName } from "../../lib/noteName";
import { KIND_LABELS, checklistProgress, kindOf, previewLine } from "../../lib/notesView";
import { effectiveDueAt, remindersForNote, useReminders } from "../../store/reminders";
import type { Note, Tag } from "../../types";
import MarkdownThumb from "../MarkdownThumb";
import { ArchiveIcon, DotsIcon, PencilIcon, PinIcon, RestoreIcon, TrashIcon } from "../overlay/icons";

/**
 * A note's details: its paper with the top of what it
 * says, then Kind, Created, Last edited, Last opened, Tags, Floats with,
 * Reminder, On the desktop and Pictures, then its actions. The inspector on
 * the wide page and the sheet in a narrow window both draw this.
 */
export interface NoteDetailsActions {
  onEdit: (note: Note) => void;
  onPin: (note: Note) => void;
  /** Archive, or Unarchive an archived note. */
  onArchive: (note: Note) => void;
  onRestore: (note: Note) => void;
  onDelete: (note: Note) => void;
  /** The note's menu, by `anchor`. */
  onMore: (note: Note, anchor: DOMRect) => void;
}

function when(at: number): string {
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }).format(at);
}

export default function NoteDetails({ note, tags, desktop = true, actions }: { note: Note; tags: Tag[]; desktop?: boolean; actions: NoteDetailsActions }) {
  const upcoming = useReminders((state) => state.upcoming);
  const due = remindersForNote(upcoming, note.id)
    .map(effectiveDueAt)
    .sort((a, b) => a - b)[0];
  const locked = note.locked;
  const name = noteName(note);
  const ink = paperInk(note.color);
  const kind = kindOf(note);
  const progress = checklistProgress(note);
  const kindWords = `${kind === "checklist" ? "Checklist" : KIND_LABELS[kind]}${progress ? ` · ${progress.left === 0 ? "All done" : `${progress.left}/${progress.total} left`}` : ""}`;
  const trashed = note.trashed_at !== null;
  const archived = note.archived_at !== null;
  const none = (words: string) => <span className="text-[var(--color-ink-muted)]">{words}</span>;

  const rows: [string, ReactNode][] = [
    ["Kind", kindWords],
    ["Created", when(note.created_at)],
    ["Last edited", when(note.updated_at)],
    ["Last opened", note.opened_at ? when(note.opened_at) : none("Never")],
    [
      "Tags",
      tags.length > 0 ? (
        <span className="flex flex-wrap" style={{ gap: 5 }}>
          {tags.map((tag) => (
            <span key={tag.id} className="inline-flex max-w-[150px] items-center rounded-full border border-[var(--color-home-panel-line)]" style={{ height: 22, padding: "0 8px", fontSize: 13 }}>
              <span className="truncate">#{tag.name}</span>
            </span>
          ))}
        </span>
      ) : (
        none("None")
      ),
    ],
    ...(desktop
      ? ([
          ["Floats with", note.attached_target ? note.attached_label || note.attached_target : none("No app")],
        ] as [string, ReactNode][])
      : []),
    ["Reminder", due !== undefined ? when(due) : none("None")],
    ...(desktop ? ([["On the desktop", note.on_desktop ? "Yes" : "No"]] as [string, ReactNode][]) : []),
    ["Pictures", String((note.images ?? []).length)],
  ];

  const button = (icon: ReactNode, label: string, onClick: (event: React.MouseEvent<HTMLButtonElement>) => void, primary = false, name?: string) => (
    <button
      type="button"
      aria-label={name}
      onClick={onClick}
      className={`inline-flex items-center rounded-lg font-semibold transition ${
        primary
          ? "bg-[var(--color-home-button)] text-[var(--color-home-button-ink)] hover:brightness-105"
          : "border border-[var(--color-home-panel-line)] hover:bg-[var(--color-surface-overlay)]"
      }`}
      style={{ height: 34, padding: "0 12px", gap: 6, fontSize: 14 }}
    >
      {icon}
      {label}
    </button>
  );

  return (
    <div data-note-details className="flex flex-col" style={{ gap: 16 }}>
      <div aria-hidden="true" className="overflow-hidden" style={{ borderRadius: 10, background: paperVar(note.color), color: ink }}>
        <div style={{ height: 26, background: paperStrip(note.color) }} />
        <div style={{ padding: "8px 16px 14px" }}>
          <p
            data-derived-name={name.derived || undefined}
            data-contrast-accepted={name.derived ? "preview step 71% by design (lib/colors.ts INK_STEPS)" : undefined}
            style={{ fontFamily: "var(--font-display)", fontSize: 21, lineHeight: "27px", ...(name.derived ? { color: paperInkAt(note.color, "preview") } : {}) }}
          >
            {note.emoji && <span style={{ marginRight: "0.35em" }}>{note.emoji}</span>}
            {name.text}
          </p>
          <div style={{ fontSize: 14, lineHeight: "20px", marginTop: 6 }}>
            {locked ? (
              <p>Locked</p>
            ) : note.kind === "complex" ? (
              <div className="flex flex-col" style={{ height: 150 }}>
                <MarkdownThumb note={note} fontSize="17px" edgeFade />
              </div>
            ) : note.checklist.length > 0 ? (
              <ul className="flex flex-col" style={{ gap: 3 }}>
                {note.checklist.slice(0, 8).map((item) => (
                  <li key={item.id} className="flex items-center" style={{ gap: 7, paddingLeft: 12 * depthOf(item) }}>
                    <span className="inline-block shrink-0 rounded-full border border-current" style={{ width: 8, height: 8, background: item.done ? "currentColor" : "transparent" }} />
                    <span className={item.done ? "line-through" : ""}>{item.text}</span>
                  </li>
                ))}
                {note.checklist.length > 8 && <li>+{note.checklist.length - 8} more</li>}
              </ul>
            ) : (
              <p className="line-clamp-6 whitespace-pre-wrap">{previewLine(note, name.derived) || (name.derived ? "" : "No text")}</p>
            )}
          </div>
        </div>
      </div>

      <dl className="flex flex-col" style={{ gap: 2 }}>
        {rows.map(([term, value]) => (
          <div key={term} className="grid items-center" style={{ gridTemplateColumns: "112px 1fr", gap: 10, minHeight: 28, fontSize: 14 }}>
            <dt className="text-[var(--color-ink-muted)]">{term}</dt>
            <dd className="m-0 min-w-0">{value}</dd>
          </div>
        ))}
      </dl>

      <div className="flex flex-wrap" style={{ gap: 8 }}>
        {trashed ? (
          <>
            {button(<RestoreIcon size={15} />, "Restore", () => actions.onRestore(note), true)}
            {button(<TrashIcon size={15} />, "Delete forever", () => actions.onDelete(note))}
          </>
        ) : (
          <>
            {button(<PencilIcon size={15} />, "Edit", () => actions.onEdit(note), true)}
            {!archived && button(<PinIcon size={15} />, note.pinned ? "Unpin" : "Pin", () => actions.onPin(note))}
            {button(archived ? <RestoreIcon size={15} /> : <ArchiveIcon size={15} />, archived ? "Unarchive" : "Archive", () => actions.onArchive(note))}
            {button(<DotsIcon size={15} />, "More", (event) => actions.onMore(note, event.currentTarget.getBoundingClientRect()), false, `More actions for ${name.text}`)}
          </>
        )}
      </div>
    </div>
  );
}
