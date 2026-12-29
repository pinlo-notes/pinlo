import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { DEFAULT_NOTE_COLOR } from "../../lib/colors";
import { cleanTagName, tagAttachment, tagNameTaken, withAttachment } from "../../lib/tags";
import { platform } from "../../platform";
import { useNotes } from "../../store/notes";
import { useTags } from "../../store/tags";
import type { Attachment, Tag } from "../../types";
import ConfirmDialog, { type ConfirmRequest } from "../notes/ConfirmDialog";
import AttachList from "./AttachList";
import { Kbd, PaperSwatches, Segmented, px } from "./formParts";
import { CloseIcon, TrashIcon } from "./icons";
import { FormButton, HeaderButton } from "./NoteForm";
import OverlayBackdrop from "./OverlayBackdrop";
import ShortcutHint, { useFocusWithin, useShortcutHints } from "../ShortcutHint";

type TagType = "normal" | "attachment";

export interface TagEditorProps {
  /** The tag to edit, or `null` to make a new one. */
  tag: Tag | null;
  /**
   * Open at the app picker (Settings' "Choose an app…", F1.6 session 2): the
   * type set to Attachment and the focus on the apps rather than the name.
   */
  startAt?: "app";
  /** A name to start a new tag with (typed into a picker, say). */
  initialName?: string;
  onClose: () => void;
  /** After a save, with what the store wrote — a new tag's caller puts it onto its notes. */
  onSaved?: (tag: Tag) => void;
  onDeleted?: (tag: Tag) => void;
}

function newTagId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `tag-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

/**
 * The tag editor overlay. No drawing exists: it is built in
 * F1.2's note-overlay language — the same backdrop, panel, header, swatches,
 * segmented switch and footer buttons as the Add / Edit forms (NoteForm),
 * Esc and a click outside to cancel, Ctrl+Enter to save — and every choice
 * is reported for the maintainer's review.
 *
 *   Name        "#" then the name; a name another tag has is refused.
 *   Colour      the nine papers.
 *   Type        Normal | Attachment.
 *   Attached to (Attachment) the app, picked from apps seen in front or
 *               typed as an .exe (AttachList). Websites and AI sessions are
 *               not offered until Pinlo can detect them.
 *   Footer      Delete tag (editing; confirmed, with how many notes float by
 *               it) · Cancel · Save tag.
 *
 * Nothing is written until Save.
 */
export default function TagEditor({ tag, startAt, initialName, onClose, onSaved, onDeleted }: TagEditorProps) {
  const tags = useTags((state) => state.tags);
  const upsertTag = useTags((state) => state.upsertTag);
  const deleteTag = useTags((state) => state.deleteTag);

  const [name, setName] = useState(tag?.name ?? initialName ?? "");
  const [color, setColor] = useState(tag?.color ?? DEFAULT_NOTE_COLOR);
  const [attachment, setAttachment] = useState<Attachment | null>(tag ? tagAttachment(tag) : null);
  const [type, setType] = useState<TagType>(startAt === "app" || (tag && tagAttachment(tag)) ? "attachment" : "normal");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);
  const [focused, focusProps] = useFocusWithin();
  const hints = useShortcutHints();

  const nameRef = useRef<HTMLInputElement>(null);
  const appsRef = useRef<HTMLDivElement>(null);
  const editing = tag !== null;

  const cleaned = cleanTagName(name);
  const clash = tagNameTaken(tags, tag?.id ?? null, cleaned);
  const needsApp = type === "attachment" && attachment === null;
  const canSave = cleaned !== "" && !clash && !needsApp && !saving;

  useEffect(() => {
    if (startAt === "app") {
      appsRef.current?.querySelector<HTMLElement>("button, input")?.focus();
    } else {
      nameRef.current?.focus();
    }
  }, [startAt]);

  async function save() {
    if (!canSave) return;
    setSaving(true);
    const draft: Tag = withAttachment(
      { ...(tag ?? { kind: "manual" }), id: tag?.id ?? newTagId(), name: cleaned, color },
      type === "attachment" ? attachment : null,
    );
    const saved = await upsertTag(draft);
    setSaving(false);
    if (!saved) {
      setSaveError(useTags.getState().error ?? "The tag could not be saved.");
      return;
    }
    onSaved?.(saved);
    onClose();
  }

  async function askToDelete() {
    if (!tag) return;
    const host = await platform();
    const count = await host.countNotes({ state: "active", tag_id: tag.id });
    const notes = count === 1 ? "1 note" : `${count} notes`;
    const app = tagAttachment(tag);
    setConfirm({
      title: `Delete #${tag.name}?`,
      body:
        count === 0
          ? "No notes carry it."
          : app
            ? `${notes} ${count === 1 ? "floats" : "float"} with ${app.label || app.target} through this tag. The notes stay; they stop floating with it.`
            : `It comes off ${notes}. The notes stay.`,
      confirm: "Delete tag",
      onConfirm: () => {
        void deleteTag(tag.id).then(() => {
          void useNotes.getState().refreshNoteTags();
          onDeleted?.(tag);
          onClose();
        });
      },
    });
  }

  // Esc cancels and Ctrl+Enter saves — caught before a host overlay's own
  // keys (the Complex form behind, or Select mode's Esc), and left to the
  // confirm while it is open.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (confirm) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      } else if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        event.stopPropagation();
        void save();
      }
    }
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  });

  const title = editing ? "Edit tag" : "New tag";

  // Portalled, as ConfirmDialog is: a host such as the bulk bar is
  // transformed, which would make a `fixed` backdrop inside it relative to it.
  return createPortal(
    <OverlayBackdrop onDismiss={onClose} label={title}>
      <section
        {...focusProps}
        role="dialog"
        aria-modal="true"
        aria-label={tag ? `Editing tag #${tag.name}` : "New tag"}
        className="flex flex-col border bg-[var(--color-overlay-panel)] motion-safe:animate-[pinlo-zoom-in_var(--duration-base)_var(--ease-out)]"
        style={{
          width: `min(${px(600)}, calc(100vw - ${px(40)}))`,
          maxHeight: `calc(100vh - ${px(40)})`,
          padding: `${px(23.2)} ${px(23)} ${px(22.4)}`,
          borderColor: "var(--color-overlay-line)",
          borderWidth: `max(1px, ${px(1.7)})`,
          borderRadius: px(20),
          boxShadow: "0 30px 80px -30px rgb(0 0 0 / 0.6)",
        }}
      >
        <header className="flex shrink-0 items-center" style={{ height: px(41.9), gap: px(14) }}>
          <span
            className="min-w-0 flex-1 truncate text-[var(--color-home-greeting)]"
            style={{ fontFamily: "var(--font-display)", fontSize: `max(15px, ${px(19)})` }}
          >
            {title}
          </span>
          <HeaderButton label="Close" onClick={onClose}>
            <CloseIcon size={px(20)} />
          </HeaderButton>
        </header>

        <div className="flex min-h-0 flex-col overflow-y-auto" style={{ marginTop: px(16), gap: px(22) }}>
          <Field label="Name" htmlFor="pinlo-tag-name">
            <div
              className="flex items-center border bg-transparent focus-within:border-[var(--color-ink-muted)]"
              style={{
                height: px(46),
                borderRadius: px(10),
                padding: `0 ${px(14)}`,
                gap: px(4),
                borderColor: clash ? "var(--color-overlay-danger)" : "var(--color-overlay-line)",
              }}
            >
              <span aria-hidden="true" className="text-[var(--color-ink-muted)]" style={{ fontSize: `max(15px, ${px(18)})` }}>
                #
              </span>
              <input
                id="pinlo-tag-name"
                ref={nameRef}
                value={name}
                onChange={(event) => {
                  setName(event.target.value);
                  setSaveError(null);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.ctrlKey && !event.metaKey) {
                    event.preventDefault();
                    void save();
                  }
                }}
                placeholder="work"
                aria-invalid={clash}
                aria-describedby={clash || saveError ? "pinlo-tag-name-error" : undefined}
                className="min-w-0 flex-1 bg-transparent text-[var(--color-home-greeting)] outline-none placeholder:text-[var(--color-ink-muted)]"
                style={{ fontFamily: "var(--font-body)", fontSize: `max(15px, ${px(18)})` }}
              />
            </div>
            {(clash || saveError) && (
              <p
                id="pinlo-tag-name-error"
                role="alert"
                className="text-[var(--color-overlay-danger)]"
                style={{ marginTop: px(8), fontSize: `max(13px, ${px(14)})` }}
              >
                {clash ? `A tag called #${cleaned} already exists.` : saveError}
              </p>
            )}
          </Field>

          <Field label="Colour">
            <PaperSwatches color={color} onChange={setColor} />
          </Field>

          <Field label="Type">
            <Segmented
              label="Tag type"
              value={type}
              width={300}
              options={[
                { value: "normal", label: "Normal" },
                { value: "attachment", label: "Attachment" },
              ]}
              onChange={setType}
            />
            <p className="text-[var(--color-ink-muted)]" style={{ marginTop: px(10), fontSize: `max(13px, ${px(14.5)})`, lineHeight: 1.45 }}>
              {type === "normal"
                ? "For organising. It floats no note on its own."
                : "Notes with this tag float on the desktop while its app is in front."}
            </p>
          </Field>

          {type === "attachment" && (
            <Field label="Attached to">
              <div
                ref={appsRef}
                className="border border-[var(--color-overlay-line)]"
                style={{ borderRadius: px(12), padding: px(6) }}
              >
                <AttachList
                  current={attachment ? { target: attachment.target, label: attachment.label } : null}
                  detachLabel={null}
                  heading={false}
                  onAttach={(chosen) => setAttachment(chosen)}
                />
              </div>
              {needsApp && (
                <p className="text-[var(--color-ink-muted)]" style={{ marginTop: px(8), fontSize: `max(13px, ${px(14)})` }}>
                  Choose the app its notes float with.
                </p>
              )}
            </Field>
          )}
        </div>

        {/* The corner hint, on its own line over the buttons. */}
        {hints && (
          <div className="flex shrink-0 justify-end" style={{ marginTop: px(16) }}>
            <ShortcutHint show={focused} keys={["Ctrl+Enter to save", "Esc to cancel"]} />
          </div>
        )}
        <footer className="flex shrink-0 items-center justify-between" style={{ marginTop: px(hints ? 8 : 22), height: px(45.4), gap: px(10) }}>
          <span>
            {editing && (
              <FormButton danger onClick={() => void askToDelete()}>
                <TrashIcon size={px(18)} /> Delete tag
              </FormButton>
            )}
          </span>
          <span className="flex items-center" style={{ gap: px(4.6) }}>
            <FormButton onClick={onClose}>Cancel</FormButton>
            <FormButton primary disabled={!canSave} onClick={() => void save()}>
              Save tag <Kbd>Ctrl ↵</Kbd>
            </FormButton>
          </span>
        </footer>
      </section>
      <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
    </OverlayBackdrop>,
    document.body,
  );
}

/** A labelled block — SidePanel's small-caps label over its control. */
function Field({ label, htmlFor, children }: { label: string; htmlFor?: string; children: React.ReactNode }) {
  const Label = htmlFor ? "label" : "h3";
  return (
    <div className="flex flex-col">
      <Label
        htmlFor={htmlFor}
        className="text-[var(--color-ink-muted)] uppercase"
        style={{ marginBottom: px(10), fontSize: `max(11px, ${px(11.8)})`, fontWeight: 600, letterSpacing: "0.14em" }}
      >
        {label}
      </Label>
      {children}
    </div>
  );
}
