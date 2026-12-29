/**
 * The complex-note editor: Markdown with Obsidian-style Live Preview.
 * **This is the lazy chunk.**
 *
 * Nothing may import this file statically. It is reached only through
 * `lazy(() => import("./RichEditor"))`, which keeps CodeMirror out of the
 * initial bundle — simple notes never pay for it. `src/lib/bundle.test.ts`
 * builds the app and fails if the editor reaches the entry chunk.
 *
 * Why CodeMirror rather than the Tiptap editor it replaces: the text in the
 * editor IS the note's Markdown. Tiptap held a ProseMirror document and
 * serialised it back to Markdown on every keystroke, which rewrote what the
 * user typed (list markers, escapes, blank lines) — the F1.1 review's bug.
 * Here nothing is ever re-serialised; `body_md` is exactly the text typed.
 *
 * Live Preview, as Obsidian does it: the Markdown marks (`**`, `#`, `>`, the
 * brackets and URL of a link, …) are hidden and the text is drawn formatted,
 * except where the cursor is — the element under the selection shows its
 * source, so it can be edited like text. Block marks (headings, quotes) are
 * revealed per line; inline ones per element.
 *
 * Obsidian's own syntax on top of CommonMark + GFM: ==highlight==,
 * [[wiki links]], #tags (editor/obsidian.ts), `- [ ]` task checkboxes you can
 * click, and `> [!note]` callouts.
 */

import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { EditorState } from "@codemirror/state";
import { EditorView, keymap, placeholder as placeholderExtension } from "@codemirror/view";
import { useEffect, useImperativeHandle, useRef, type Ref } from "react";

import { format, indentListItem, outdentListItem, type FormatCommand } from "./editor/commands";
import { livePreview } from "./editor/livePreview";
import { obsidianExtensions } from "./editor/obsidian";

export interface RichEditorHandle {
  run: (command: FormatCommand) => void;
  focus: () => void;
}

interface RichEditorProps {
  value: string;
  onChange: (markdown: string) => void;
  placeholder?: string;
  label?: string;
  handleRef?: Ref<RichEditorHandle>;
}

export default function RichEditor({
  value,
  onChange,
  placeholder = "",
  label = "Note body",
  handleRef,
}: RichEditorProps) {
  const host = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    const view = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: value,
        extensions: [
          history(),
          EditorView.lineWrapping,
          markdown({ base: markdownLanguage, extensions: obsidianExtensions }),
          keymap.of([
            { key: "Mod-b", run: (v) => (format(v, "bold"), true) },
            { key: "Mod-i", run: (v) => (format(v, "italic"), true) },
            { key: "Mod-k", run: (v) => (format(v, "link"), true) },
            // On a list line Tab nests and Shift+Tab lifts (commands.ts); elsewhere they indent.
            { key: "Tab", run: indentListItem },
            { key: "Shift-Tab", run: outdentListItem },
            // Not CodeMirror's Ctrl+Enter (a blank line): it is the form's,
            // saving an Add or finishing an Edit as it does in the simple
            // form (found on Mint, 2026-11-12; the same on Windows).
            ...defaultKeymap.filter((binding) => binding.key !== "Mod-Enter"),
            ...historyKeymap,
            indentWithTab,
          ]),
          placeholderExtension(placeholder),
          livePreview,
          EditorView.contentAttributes.of({
            "aria-label": label,
            "aria-multiline": "true",
          }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) onChangeRef.current(update.state.doc.toString());
          }),
        ],
      }),
    });
    viewRef.current = view;
    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // Built once; `value` changes from outside are applied by the effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Re-sync when the body changed somewhere else — the Markdown tab being the
  // case that matters. Guarded on inequality so the editor's own keystrokes,
  // echoed back through the parent, never reset the cursor.
  useEffect(() => {
    const view = viewRef.current;
    if (!view || view.state.doc.toString() === value) return;
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: value },
    });
  }, [value]);

  useImperativeHandle(
    handleRef,
    () => ({
      run: (command) => {
        const view = viewRef.current;
        if (!view) return;
        format(view, command);
        view.focus();
      },
      focus: () => viewRef.current?.focus(),
    }),
    [],
  );

  return <div ref={host} className="pinlo-live-editor" />;
}
