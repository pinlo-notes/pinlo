import type { Attachment, Note, Tag, TagId } from "../types";

/**
 * Normal and attachment tags, as pure functions over the
 * tag rows. A normal tag (`kind` "manual") has no attachment; an attachment
 * tag (`kind` "app") has exactly one app, written on the tag itself.
 */

/** The tag's one attachment, or `null` for a normal tag. */
export function tagAttachment(tag: Tag): Attachment | null {
  if (!tag.attached_platform || !tag.attached_target) return null;
  return { platform: tag.attached_platform, target: tag.attached_target, label: tag.attached_label ?? "" };
}

export function isAttachmentTag(tag: Tag): boolean {
  return tagAttachment(tag) !== null;
}

/** `tag` with its attachment set, or cleared with `null` — the kind follows. */
export function withAttachment(tag: Tag, attachment: Attachment | null): Tag {
  return attachment && attachment.target.trim() !== ""
    ? {
        ...tag,
        kind: "app",
        attached_platform: attachment.platform,
        attached_target: attachment.target,
        attached_label: attachment.label,
      }
    : { ...tag, kind: "manual", attached_platform: null, attached_target: null, attached_label: null };
}

/**
 * Whether another tag already has `name` — trimmed, without regard to case.
 * The store refuses such a write; the editor says so
 * before trying.
 */
export function tagNameTaken(tags: readonly Tag[], id: TagId | null, name: string): boolean {
  const wanted = name.trim().toLowerCase();
  return wanted !== "" && tags.some((tag) => tag.id !== id && tag.name.trim().toLowerCase() === wanted);
}

/** A tag's name as typed into the editor: no leading `#`, no outer spaces. */
export function cleanTagName(name: string): string {
  return name.trim().replace(/^#+/, "").trim();
}

/**
 * Whether two app targets name the same app: Windows does not care how an
 * .exe name is cased, and detection reports it as the file is named on disk
 * (`Code.exe`) while a typed attachment keeps what was typed.
 */
export function sameApp(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

export interface NoteApp {
  target: string;
  label: string;
}

/**
 * Every app `note` floats with: its own attachment first, then each
 * attachment tag it carries, once per app. What Your Notes' "Attached to"
 * counts, filters and groups by.
 */
export function noteApps(
  note: Note,
  tagIds: readonly TagId[],
  tagsById: ReadonlyMap<TagId, Tag>,
  fallbackLabel: (target: string) => string,
): NoteApp[] {
  const apps: NoteApp[] = [];
  const add = (target: string, label: string) => {
    if (!apps.some((app) => sameApp(app.target, target))) apps.push({ target, label: label || fallbackLabel(target) });
  };
  if (note.attached_target) add(note.attached_target, note.attached_label ?? "");
  for (const id of tagIds) {
    const tag = tagsById.get(id);
    const attachment = tag ? tagAttachment(tag) : null;
    if (attachment) add(attachment.target, attachment.label);
  }
  return apps;
}

/**
 * The apps a note or tag can be attached to, as "Attach to…" lists them:
 *  the current one first, then apps seen in front this session,
 * then apps notes and tags are already attached to — each once, matched
 * without regard to case. Shared by AttachList and Settings' tag dropdown.
 */
export function attachChoices(
  current: NoteApp | null,
  seen: readonly NoteApp[],
  notes: readonly Note[],
  tags: readonly Tag[],
  fallbackLabel: (target: string) => string,
): NoteApp[] {
  const choices: NoteApp[] = [];
  const add = (target: string, label: string) => {
    if (!choices.some((choice) => choice.target.toLowerCase() === target.toLowerCase())) {
      choices.push({ target, label });
    }
  };
  if (current) add(current.target, current.label);
  for (const app of seen) add(app.target, app.label);
  for (const note of notes) {
    if (note.attached_target) add(note.attached_target, note.attached_label || fallbackLabel(note.attached_target));
  }
  for (const tag of tags) {
    if (tag.attached_target) add(tag.attached_target, tag.attached_label || fallbackLabel(tag.attached_target));
  }
  return choices;
}

/**
 * The tags a tag selector lists: those `ticked` first, then the rest,
 * each group A–Z without regard to case. `ticked` is what was ticked when the
 * list opened, so ticking a row never moves it under the pointer.
 */
export function orderForPicking(tags: readonly Tag[], ticked: ReadonlySet<TagId>): Tag[] {
  const byName = (a: Tag, b: Tag) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  return [...tags.filter((tag) => ticked.has(tag.id)).sort(byName), ...tags.filter((tag) => !ticked.has(tag.id)).sort(byName)];
}

/**
 * The tags whose name — or, for an attachment tag, whose app — contains
 * `query`, without regard to case or a leading `#`. Order is kept.
 */
export function matchTags(tags: readonly Tag[], query: string): Tag[] {
  const wanted = cleanTagName(query).toLowerCase();
  if (wanted === "") return [...tags];
  return tags.filter((tag) => {
    const app = tagAttachment(tag);
    return (
      tag.name.toLowerCase().includes(wanted) ||
      (app !== null && (app.label || app.target).toLowerCase().includes(wanted))
    );
  });
}
