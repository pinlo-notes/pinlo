import { Suspense, createElement, lazy, useRef, useState } from "react";
import EmojiField from "./EmojiField";
import { NoteImagesField } from "../NoteImages";

import { markdownInkVars, paperInk, paperInkAt, paperShade, paperStrip, paperVar } from "../../lib/colors";
import type { NoteFields } from "../../store/overlay";
import EditorBoundary from "../EditorBoundary";
import type { FormatCommand } from "../editor/commands";
import type { RichEditorHandle } from "../RichEditor";
import { loadRichEditor, loadedRichEditor } from "../../lib/richEditor";
import { useFloatingWindow } from "../../lib/floatingNote";
import { px } from "./formParts";
import { CodeIcon, LinkIcon, ListBulletIcon, ListNumberIcon, TaskIcon } from "./icons";

/** Fetched on demand (lib/richEditor): a simple note never evaluates the import. */
const LazyRichEditor = lazy(loadRichEditor);

type Mode = "rich" | "markdown";

/**
 * The paper of the Complex form: title, the formatting toolbar with
 * its Rich text | Markdown switch, then the body. Measured
 * off `Add note - Complex@2x.png` / `Edit note — Complex@2x.png` (display
 * pixels × 0.8): a 799 × 699 sheet, a 72px title band closed by a 3px rule
 * in the strip colour, a 57.6px toolbar with a hairline under it, the body
 * 27px in.
 *
 * There is no separate checklist: a Complex note's
 * checklist is its Markdown task lines ("- [ ] …"), nested by indenting, and
 * every surface shows those as its checklist.
 *
 * "Rich text" is the Live Preview editor (RichEditor.tsx) — Markdown drawn
 * formatted, its marks shown only where the cursor is. "Markdown" is the
 * same text raw, in a plain field: what is stored, exactly.
 */
export default function ComplexForm({
  fields,
  set,
  titleRef,
}: {
  fields: NoteFields;
  set: (changes: Partial<NoteFields>) => void;
  titleRef?: React.Ref<HTMLInputElement>;
}) {
  const [mode, setMode] = useState<Mode>("rich");
  const editor = useRef<RichEditorHandle>(null);
  const source = useRef<HTMLTextAreaElement>(null);
  const paper = fields.color;
  // The editor drawn straight away if it was fetched before this form
  // opened (lib/richEditor); read once, so it is never swapped for the
  // other kind mid-note, which would start it afresh under the caret.
  const [fetchedEditor] = useState(loadedRichEditor);
  // In the floating New note window the editor fills whatever the window
  // gives the paper, so its floor is lower: the 560 under the picture field
  // and toolbar is taller than the paper's 699 row, and an empty note
  // scrolled by some 77 px at every size.
  const editorFloor = useFloatingWindow() !== null ? 440 : 560;
  const ink = {
    title: paperInk(paper),
    body: paperInkAt(paper, "body"),
    label: paperInkAt(paper, "label"),
    placeholder: paperInkAt(paper, "placeholder"),
    rule: paperInkAt(paper, "rule"),
  };
  const strip = paperStrip(paper);
  // The toolbar's and the view switch's tint (a light film washed the
  // switch out on Ink paper, 3.56 / 4.17:1).
  const tint = `color-mix(in srgb, ${paperShade(paper)} 9%, transparent)`;

  function run(command: FormatCommand) {
    if (mode === "rich") editor.current?.run(command);
    else if (source.current) formatSource(source.current, command, (body_md) => set({ body_md }));
  }

  const tools: {
    command: FormatCommand;
    label: string;
    glyph: React.ReactNode;
  }[] = [
    {
      command: "bold",
      label: "Bold (Ctrl+B)",
      glyph: <span style={{ fontWeight: 700 }}>B</span>,
    },
    {
      command: "italic",
      label: "Italic (Ctrl+I)",
      glyph: (
        <span
          style={{
            fontStyle: "italic",
            fontFamily: "Georgia, serif",
            fontSize: "1.15em",
          }}
        >
          I
        </span>
      ),
    },
    { command: "h1", label: "Heading 1", glyph: <span>H1</span> },
    { command: "h2", label: "Heading 2", glyph: <span>H2</span> },
    {
      command: "bullet",
      label: "Bulleted list",
      glyph: <ListBulletIcon size={px(19)} />,
    },
    {
      command: "numbered",
      label: "Numbered list",
      glyph: <ListNumberIcon size={px(19)} />,
    },
    {
      command: "task",
      label: "Checklist item",
      glyph: <TaskIcon size={px(19)} />,
    },
    {
      command: "link",
      label: "Link (Ctrl+K)",
      glyph: <LinkIcon size={px(18)} />,
    },
    { command: "code", label: "Code", glyph: <CodeIcon size={px(19)} /> },
  ];

  return (
    <div
      data-note-paper
      className="flex min-h-0 flex-1 flex-col overflow-hidden"
      style={{
        background: paperVar(paper),
        borderRadius: px(16),
        ["--composer-placeholder" as string]: ink.placeholder,
      }}
    >
      <div
        className="flex shrink-0 items-center"
        style={{ height: px(72), paddingLeft: px(14), borderBottom: `max(2px, ${px(3)}) solid ${strip}` }}
      >
        <EmojiField value={fields.emoji} onChange={(emoji) => set({ emoji })} size={px(48)} ink={ink.title} placeholderInk={ink.placeholder} />
        <input
          ref={titleRef}
          value={fields.title}
          onChange={(event) => set({ title: event.target.value })}
          placeholder="Title"
          aria-label="Note title"
          data-contrast-accepted="placeholder step 45% by design"
          className="pinlo-composer-field h-full min-w-0 flex-1 bg-transparent placeholder:text-[var(--composer-placeholder)]"
          style={{
            padding: `0 ${px(27)} 0 ${px(13)}`,
            color: ink.title,
            fontFamily: "var(--font-display)",
            fontSize: `max(20px, ${px(31)})`,
          }}
        />
      </div>

      <div
        role="toolbar"
        aria-label="Formatting"
        className="flex shrink-0 items-center"
        style={{
          height: px(57.6),
          padding: `0 ${px(17)} 0 ${px(19)}`,
          borderBottom: `1px solid ${ink.rule}`,
          color: ink.title,
        }}
      >
        {tools.map((tool, index) => (
          <span key={tool.command} className="flex items-center">
            {index === 4 && (
              <span
                aria-hidden="true"
                style={{
                  width: 1,
                  height: px(22),
                  background: ink.rule,
                  margin: `0 ${px(10)} 0 ${px(6)}`,
                }}
              />
            )}
            <button
              type="button"
              aria-label={tool.label}
              title={tool.label}
              // Keep the editor's selection: the command acts on it.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => run(tool.command)}
              className="flex items-center justify-center rounded-md transition hover:bg-black/10"
              style={{
                width: px(38),
                height: px(34),
                marginRight: px(4.4),
                fontFamily: "var(--font-body)",
                fontSize: `max(13px, ${px(15)})`,
              }}
            >
              {tool.glyph}
            </button>
          </span>
        ))}

        <div
          role="radiogroup"
          aria-label="Editor view"
          className="ml-auto flex"
          style={{
            height: px(35.2),
            padding: px(2.4),
            borderRadius: px(9),
            background: tint,
          }}
        >
          {(
            [
              ["rich", "Rich text"],
              ["markdown", "Markdown"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={mode === value}
              onClick={() => setMode(value)}
              className="transition-colors"
              style={{
                padding: `0 ${px(13.6)}`,
                borderRadius: px(7),
                background: mode === value ? tint : "transparent",
                color: ink.title,
                fontFamily: "var(--font-body)",
                fontWeight: mode === value ? 600 : 400,
                fontSize: `max(12px, ${px(14.2)})`,
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto" style={{ scrollbarWidth: "thin" }}>
        {/* The note's pictures: Add image, or paste / drop on the form. */}
        <div className="shrink-0" style={{ padding: `${px(18)} ${px(27)} 0` }}>
          <NoteImagesField images={fields.images ?? []} onChange={(images) => set({ images })} ink={ink.body} height={72} />
        </div>
        <div
          style={{
            ...markdownInkVars(paper),
            flex: "1 0 auto",
            padding: `${px(20)} ${px(27)} ${px(12)}`,
            color: ink.body,
            fontFamily: "var(--font-body)",
            fontSize: `max(14px, ${px(17.6)})`,
            lineHeight: px(34),
            minHeight: px(editorFloor),
          }}
        >
          {mode === "rich" ? (
            <EditorBoundary
              what="The rich-text editor"
              fallbackHint="Switch to Markdown above to keep working on this note."
            >
              <Suspense fallback={<p style={{ color: ink.label }}>Loading editor…</p>}>
                <RichEditor
                  loaded={fetchedEditor}
                  handleRef={editor}
                  value={fields.body_md}
                  onChange={(body_md) => set({ body_md })}
                  placeholder="Write something — headings, lists and links render as you type"
                />
              </Suspense>
            </EditorBoundary>
          ) : (
            <textarea
              ref={source}
              value={fields.body_md}
              onChange={(event) => set({ body_md: event.target.value })}
              aria-label="Markdown source"
              spellCheck={false}
              placeholder="Markdown"
              data-contrast-accepted="placeholder step 45% by design"
              className="pinlo-composer-field h-full w-full resize-none bg-transparent placeholder:text-[var(--composer-placeholder)]"
              style={{
                minHeight: "inherit",
                color: ink.body,
                fontFamily: 'ui-monospace, "Cascadia Mono", Consolas, monospace',
                fontSize: "0.9em",
                lineHeight: 1.7,
              }}
            />
          )}
        </div>

      </div>
    </div>
  );
}

/** The toolbar in Markdown view: the same syntax, typed into the plain field. */
function formatSource(field: HTMLTextAreaElement, command: FormatCommand, commit: (text: string) => void) {
  const { selectionStart: from, selectionEnd: to, value } = field;
  const selected = value.slice(from, to);
  const wraps: Partial<Record<FormatCommand, [string, string, string]>> = {
    bold: ["**", "**", "bold"],
    italic: ["*", "*", "italic"],
    code: ["`", "`", "code"],
    link: ["[", "](https://)", "link"],
  };
  const wrap = wraps[command];
  let next: string;
  let caret: [number, number];
  if (wrap) {
    const inner = selected || wrap[2];
    next = value.slice(0, from) + wrap[0] + inner + wrap[1] + value.slice(to);
    caret = [from + wrap[0].length, from + wrap[0].length + inner.length];
  } else {
    const prefix = { h1: "# ", h2: "## ", bullet: "- ", numbered: "1. ", task: "- [ ] " }[command as "h1"];
    const lineStart = value.lastIndexOf("\n", from - 1) + 1;
    const line = value.slice(lineStart);
    const existing = /^(#{1,6} |[-*+] \[[ xX]\] |[-*+] |\d+[.)] )/.exec(line)?.[0] ?? "";
    const insert = existing === prefix ? "" : prefix;
    next = value.slice(0, lineStart) + insert + value.slice(lineStart + existing.length);
    const shift = insert.length - existing.length;
    caret = [from + shift, to + shift];
  }
  commit(next);
  requestAnimationFrame(() => {
    field.focus();
    field.setSelectionRange(caret[0], caret[1]);
  });
}

/** The editor: the fetched one as it is, or through `lazy` while it is on its way. */
function RichEditor({
  loaded,
  ...props
}: { loaded: ReturnType<typeof loadedRichEditor> } & React.ComponentProps<typeof LazyRichEditor>) {
  return loaded ? createElement(loaded, props) : <LazyRichEditor {...props} />;
}
