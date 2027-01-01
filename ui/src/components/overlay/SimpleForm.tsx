import { paperInk, paperInkAt, paperStrip, paperVar } from "../../lib/colors";
import EmojiField from "./EmojiField";
import { NoteImagesField } from "../NoteImages";
import type { NoteFields } from "../../store/overlay";
import { ChecklistField, px } from "./formParts";
import ShortcutHint, { useFocusWithin, useShortcutHints } from "../ShortcutHint";
import { useFloatingWindow } from "../../lib/floatingNote";

/** Focus in the checklist is the checklist's: it has its own hint. */
const outsideChecklist = (target: Element) => !target.closest("[data-checklist-field]");

/**
 * The paper of the Simple form — title, body, checklist — measured
 * out of the maintainer's `AddNote-OverlayFeature-SimpleFormUI-DarkMode.svg`: a 760.7px
 * wide sheet with 14px corners; the title on a 58.4px line closed by a 2.5px
 * rule in the paper's strip colour; the body under it in the body face at
 * 20.8px; then a dashed rule inset 36px and the checklist.
 *
 * The chrome around it (switch, header, swatches, buttons) belongs to
 * NoteForm, which the Complex form shares.
 */
export default function SimpleForm({
  fields,
  set,
  titleRef,
  hint = [],
}: {
  fields: NoteFields;
  set: (changes: Partial<NoteFields>) => void;
  titleRef?: React.Ref<HTMLInputElement>;
  /** The form's keys, for the paper's corner hint (NoteForm knows Add from Edit). */
  hint?: readonly string[];
}) {
  const paper = fields.color;
  const ink = {
    title: paperInk(paper),
    body: paperInkAt(paper, "body"),
    placeholder: paperInkAt(paper, "placeholder"),
    label: paperInkAt(paper, "label"),
  };
  const [focused, focusProps] = useFocusWithin(outsideChecklist);
  const hints = useShortcutHints() && hint.length > 0;
  const strip = paperStrip(paper);
  // In the floating New note window the body fills whatever the window
  // gives the paper, so its floor is lower: at the window's smallest the
  // paper's legible-size floors would otherwise push the checklist's Add
  // row under the fold.
  const floating = useFloatingWindow() !== null;
  const bodyFloor = floating ? (fields.checklist.length > 0 ? 130 : 200) : fields.checklist.length > 0 ? 200 : 300;

  return (
    <div
      {...focusProps}
      data-note-paper
      className="flex min-h-0 flex-1 flex-col overflow-hidden"
      style={{
        background: paperVar(paper),
        borderRadius: px(14),
        minHeight: px(464.2),
        ["--composer-placeholder" as string]: ink.placeholder,
      }}
    >
      <div
        className="flex shrink-0 items-center"
        style={{ height: px(58.4), paddingLeft: px(10), borderBottom: `max(2px, ${px(2.46)}) solid ${strip}` }}
      >
        <EmojiField value={fields.emoji} onChange={(emoji) => set({ emoji })} size={px(40)} ink={ink.title} placeholderInk={ink.placeholder} />
        <input
          ref={titleRef}
          value={fields.title}
          onChange={(event) => set({ title: event.target.value })}
          placeholder="Title"
          aria-label="Note title"
          data-contrast-accepted="placeholder step 45% by design"
          className="pinlo-composer-field h-full min-w-0 flex-1 bg-transparent placeholder:text-[var(--composer-placeholder)]"
          style={{
            padding: `0 ${px(20)} 0 ${px(10)}`,
            color: ink.title,
            fontFamily: "var(--font-display)",
            fontWeight: 400,
            fontSize: `max(18px, ${px(26)})`,
          }}
        />
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        {/* The note's pictures: Add image, or paste / drop on the form. */}
        <div className="shrink-0" style={{ padding: `${px(14)} ${px(20)} 0` }}>
          <NoteImagesField images={fields.images ?? []} onChange={(images) => set({ images })} ink={ink.body} />
        </div>
        <textarea
          value={fields.body_md}
          onChange={(event) => set({ body_md: event.target.value })}
          placeholder="Write something…"
          aria-label="Note body"
          data-contrast-accepted="placeholder step 45% by design"
          className="pinlo-composer-field w-full flex-1 resize-none bg-transparent placeholder:text-[var(--composer-placeholder)]"
          style={{
            minHeight: px(bodyFloor),
            padding: `${px(20)} ${px(20)} ${px(12)}`,
            color: ink.body,
            fontFamily: "var(--font-body)",
            fontSize: `max(14px, ${px(20.8)})`,
            lineHeight: 1.55,
          }}
        />
        {/* The corner hint, on a line of its own under the body. */}
        {hints && (
          <div className="flex shrink-0 justify-end" style={{ padding: `0 ${px(20)} ${px(10)}` }}>
            <ShortcutHint show={focused} keys={hint} ink={ink.label} />
          </div>
        )}

        <div className="shrink-0" style={{ padding: `0 ${px(35.7)} ${px(18)}` }}>
          <div aria-hidden="true" style={{ borderTop: `max(1px, ${px(1.7)}) dashed ${strip}`, marginBottom: px(14) }} />
          <ChecklistField
            items={fields.checklist}
            paper={paper}
            onChange={(checklist) => set({ checklist })}
            addLabel={fields.checklist.length > 0 ? "Add an item" : "Add a checklist item"}
            boxedPlus={fields.checklist.length === 0}
          />
        </div>
      </div>
    </div>
  );
}
