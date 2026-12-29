import { useEffect, useMemo, useState } from "react";

import { appLabel } from "../../lib/notesView";
import { CURRENT_PLATFORM, isOwnApp } from "../../lib/platform";
import { attachChoices, tagAttachment, withAttachment } from "../../lib/tags";
import { platform } from "../../platform";
import { useForeground } from "../../store/foreground";
import { useNotes } from "../../store/notes";
import { useSettingsSave } from "../../store/settingsSave";
import { useTags } from "../../store/tags";
import type { Tag, TagId } from "../../types";
import TagEditor from "../overlay/TagEditor";
import { AppIcon, DotsIcon } from "../overlay/icons";
import { Button, Card, Glyph, GLYPHS, Section, Select, SmallCaps } from "./parts";

const ANY = "__any__";
const PICK = "__pick__";

type Editing = { tag: Tag | null; startAt?: "app" } | null;

/** "4 notes", "1 note", "No notes": how many active notes carry each tag. */
export function tagCounts(
  notes: readonly { id: string; trashed_at: number | null; archived_at: number | null }[],
  links: readonly { note_id: string; tag_id: TagId }[],
): Map<TagId, number> {
  const active = new Set(notes.filter((note) => note.trashed_at === null && note.archived_at === null).map((note) => note.id));
  const counts = new Map<TagId, number>();
  for (const link of links) {
    if (active.has(link.note_id)) counts.set(link.tag_id, (counts.get(link.tag_id) ?? 0) + 1);
  }
  return counts;
}

function countLabel(count: number): string {
  if (count === 0) return "No notes";
  return count === 1 ? "1 note" : `${count} notes`;
}

/**
 * Tags & apps: a row per tag with its note count and what
 * it floats with. The dropdown converts the tag either way — "Any app (not
 * bound)" makes it a normal tag, an app makes it an attachment tag for that
 * app — and "Choose an app…" opens the tag editor at its app picker; ⋯ and
 * + New tag open the editor too. Websites and AI sessions are not offered
 * until Pinlo can detect them. What a tag floats with
 * is desktop-only.
 */
export default function TagsCard({ id, narrow }: { id: string; narrow: boolean }) {
  const tags = useTags((state) => state.tags);
  const error = useTags((state) => state.error);
  const load = useTags((state) => state.load);
  const upsertTag = useTags((state) => state.upsertTag);
  const notes = useNotes((state) => state.notes);
  const links = useNotes((state) => state.noteTags);
  const seen = useForeground((state) => state.seen);
  const track = useSettingsSave((state) => state.track);

  const [hasDesktopSurfaces, setHasDesktopSurfaces] = useState(false);
  const [editing, setEditing] = useState<Editing>(null);

  useEffect(() => {
    void load();
    void platform()
      .then((host) => setHasDesktopSurfaces(host.hasDesktopSurfaces))
      .catch(() => {
        /* No host: no desktop surfaces to offer. */
      });
  }, [load]);

  const counts = useMemo(() => tagCounts(notes, links), [notes, links]);
  // A–Z, and never Pinlo itself.
  const apps = useMemo(
    () =>
      attachChoices(null, seen, notes, tags, appLabel)
        // Pinlo's own app is never a tag's app.
        .filter((app) => !isOwnApp(app.target))
        .sort((a, b) => (a.label || appLabel(a.target)).localeCompare(b.label || appLabel(b.target), undefined, { sensitivity: "base" })),
    [seen, notes, tags],
  );

  function convert(tag: Tag, value: string) {
    if (value === PICK) {
      setEditing({ tag, startAt: "app" });
      return;
    }
    const app = apps.find((choice) => choice.target === value);
    const next = withAttachment(
      tag,
      value === ANY || !app ? null : { platform: CURRENT_PLATFORM, target: app.target, label: app.label || appLabel(app.target) },
    );
    void track(async () => {
      const saved = await upsertTag(next);
      if (!saved) throw new Error(useTags.getState().error ?? "The tag was not saved.");
    });
  }

  return (
    <Section
      id={id}
      title="Tags & apps"
      description="Bind a tag to an app and its tagged notes float only while that app is in front. Notes set to Show on desktop always show."
      action={
        <Button icon={<Glyph d={GLYPHS.plus} size={14} strokeWidth={2.2} />} onClick={() => setEditing({ tag: null })}>
          New tag
        </Button>
      }
    >
      <Card>
        {error && (
          <p
            role="alert"
            data-rule
            className="text-[var(--color-danger)]"
            style={{ margin: 0, padding: "12px 20px", fontSize: 13 }}
          >
            {error}
          </p>
        )}
        {tags.length === 0 ? (
          <p className="text-[var(--color-ink-muted)]" style={{ margin: 0, padding: "18px 20px", fontSize: 13.5 }}>
            No tags yet.
          </p>
        ) : (
          <>
            {!narrow && (
              <div
                data-rule
                data-settings-tag-head
                className="flex items-center"
                style={{ height: 38, padding: "0 20px", gap: 12, boxSizing: "content-box" }}
              >
                <SmallCaps style={{ flexGrow: 1 }}>Tag</SmallCaps>
                {hasDesktopSurfaces && <SmallCaps style={{ width: 220 }}>Float while this is in front</SmallCaps>}
                <span style={{ width: 32 }} />
              </div>
            )}
            {tags.map((tag) => {
              const attachment = tagAttachment(tag);
              const value = attachment
                ? (apps.find((app) => app.target.toLowerCase() === attachment.target.toLowerCase())?.target ?? attachment.target)
                : ANY;
              const options = attachment && !apps.some((app) => app.target === value)
                ? [{ target: attachment.target, label: attachment.label || appLabel(attachment.target) }, ...apps]
                : apps;
              return (
                <div
                  key={tag.id}
                  data-rule
                  data-settings-tag-row
                  className="flex flex-wrap items-center"
                  style={{ minHeight: 60, padding: "10px 20px", gap: 12 }}
                >
                  <span className="flex flex-grow items-center" style={{ gap: 10, minWidth: 150 }}>
                    <span
                      data-settings-tag-chip
                      className="flex items-center bg-[var(--color-settings-line)] text-[var(--color-settings-label)]"
                      style={{ height: 26, padding: "0 10px", gap: 5, borderRadius: 13, fontSize: 13.5, fontWeight: 600 }}
                    >
                      {attachment && (
                        <span aria-hidden="true" className="flex">
                          <AppIcon size={13} />
                        </span>
                      )}
                      #{tag.name}
                    </span>
                    <span className="text-[var(--color-ink-muted)]" style={{ fontSize: 13 }}>
                      {countLabel(counts.get(tag.id) ?? 0)}
                    </span>
                  </span>
                  {hasDesktopSurfaces && (
                    // Narrow, the dropdown takes its own line and ⋯ stays by the chip.
                    <label className="flex items-center" style={{ width: narrow ? "100%" : 220, order: narrow ? 2 : undefined }}>
                      <span className="sr-only">Float #{tag.name} notes while</span>
                      <Select value={value} onChange={(event) => convert(tag, event.target.value)} style={{ width: "100%" }}>
                        <option value={ANY}>Any app (not bound)</option>
                        {options.map((app) => (
                          <option key={app.target} value={app.target}>
                            {app.label || appLabel(app.target)}
                          </option>
                        ))}
                        <option value={PICK}>Choose an app…</option>
                      </Select>
                    </label>
                  )}
                  <button
                    type="button"
                    aria-label={`More for #${tag.name}: rename or delete`}
                    onClick={() => setEditing({ tag })}
                    className="flex shrink-0 items-center justify-center text-[var(--color-ink-muted)] hover:bg-[var(--color-surface-overlay)]"
                    style={{ width: 32, height: 32, borderRadius: 8 }}
                  >
                    <DotsIcon size={16} />
                  </button>
                </div>
              );
            })}
          </>
        )}
      </Card>
      {editing && (
        <TagEditor tag={editing.tag} {...(editing.startAt ? { startAt: editing.startAt } : {})} onClose={() => setEditing(null)} />
      )}
    </Section>
  );
}
