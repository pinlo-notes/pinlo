import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorSelection, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, describe, expect, it } from "vitest";

import { format, indentListItem, outdentListItem } from "./commands";
import { livePreview } from "./livePreview";
import { obsidianExtensions } from "./obsidian";

const language = markdown({
  base: markdownLanguage,
  extensions: obsidianExtensions,
});

/** Every syntax node name in `doc`, with the text it covers. */
function nodes(doc: string): [string, string][] {
  const state = EditorState.create({ doc, extensions: [language] });
  const tree = ensureSyntaxTree(state, state.doc.length, 5000)!;
  const out: [string, string][] = [];
  tree.iterate({
    enter: (node) => void out.push([node.name, doc.slice(node.from, node.to)]),
  });
  return out;
}

let views: EditorView[] = [];
afterEach(() => {
  for (const view of views) view.destroy();
  views = [];
});

function editor(doc: string, selection: EditorSelection = EditorSelection.single(0)) {
  const view = new EditorView({
    parent: document.body,
    state: EditorState.create({
      doc,
      selection,
      extensions: [language, livePreview],
    }),
  });
  views.push(view);
  return view;
}

describe("Obsidian syntax (parser)", () => {
  it("parses ==highlight== with its marks", () => {
    const found = nodes("a ==big== b");
    expect(found).toContainEqual(["Highlight", "==big=="]);
    expect(found.filter(([name]) => name === "HighlightMark")).toHaveLength(2);
  });

  it("parses [[wiki links]], with and without an alias", () => {
    expect(nodes("see [[Groceries]]")).toContainEqual(["WikiLinkTarget", "Groceries"]);
    const aliased = nodes("see [[Groceries|the list]]");
    expect(aliased).toContainEqual(["WikiLink", "[[Groceries|the list]]"]);
    expect(aliased).toContainEqual(["WikiLinkTarget", "Groceries"]);
  });

  it("parses #tags at the start of a word, and not #1 or mid-word #", () => {
    expect(nodes("ship it #work/plans now")).toContainEqual(["Tag", "#work/plans"]);
    expect(nodes("issue #1").some(([name]) => name === "Tag")).toBe(false);
    expect(nodes("C#sharp").some(([name]) => name === "Tag")).toBe(false);
  });

  it("keeps ATX headings headings, not tags", () => {
    const found = nodes("# Title");
    expect(found.some(([name]) => name === "ATXHeading1")).toBe(true);
    expect(found.some(([name]) => name === "Tag")).toBe(false);
  });

  it("parses GFM task lines", () => {
    expect(nodes("- [ ] milk")).toContainEqual(["TaskMarker", "[ ]"]);
  });
});

describe("toolbar commands", () => {
  it("bold wraps the selection, and unwraps it on a second press", () => {
    const view = editor("make this loud", EditorSelection.single(10, 14));
    format(view, "bold");
    expect(view.state.doc.toString()).toBe("make this **loud**");
    format(view, "bold");
    expect(view.state.doc.toString()).toBe("make this loud");
  });

  it("italic on an empty selection inserts a placeholder word, selected", () => {
    const view = editor("", EditorSelection.single(0));
    format(view, "italic");
    expect(view.state.doc.toString()).toBe("*italic*");
    const { from, to } = view.state.selection.main;
    expect(view.state.sliceDoc(from, to)).toBe("italic");
  });

  it("H1 and H2 replace each other and toggle off", () => {
    const view = editor("Agenda", EditorSelection.single(2));
    format(view, "h1");
    expect(view.state.doc.toString()).toBe("# Agenda");
    format(view, "h2");
    expect(view.state.doc.toString()).toBe("## Agenda");
    format(view, "h2");
    expect(view.state.doc.toString()).toBe("Agenda");
  });

  it("lists apply to every selected line and swap bullet for number", () => {
    const view = editor("one\ntwo", EditorSelection.single(0, 7));
    format(view, "bullet");
    expect(view.state.doc.toString()).toBe("- one\n- two");
    format(view, "numbered");
    expect(view.state.doc.toString()).toBe("1. one\n1. two");
  });

  it("link wraps the text and selects the URL to type over", () => {
    const view = editor("docs", EditorSelection.single(0, 4));
    format(view, "link");
    expect(view.state.doc.toString()).toBe("[docs](https://)");
    const { from, to } = view.state.selection.main;
    expect(view.state.sliceDoc(from, to)).toBe("https://");
  });

  it("code is inline on one line and fenced across lines", () => {
    const inline = editor("run npm", EditorSelection.single(4, 7));
    format(inline, "code");
    expect(inline.state.doc.toString()).toBe("run `npm`");
    const block = editor("a\nb", EditorSelection.single(0, 3));
    format(block, "code");
    expect(block.state.doc.toString()).toBe("```\na\nb\n```");
  });
});

describe("live preview", () => {
  it("hides the marks and never changes the text", () => {
    const doc = "## Agenda\n**bold** ==hi== [[Groceries|list]] [site](https://x.y)";
    const view = editor(doc);
    const text = view.contentDOM.textContent ?? "";
    expect(text).toContain("Agenda");
    expect(text).not.toContain("##");
    expect(text).not.toContain("**");
    expect(text).not.toContain("==");
    expect(text).not.toContain("[[");
    expect(text).not.toContain("Groceries");
    expect(text).toContain("list");
    expect(text).not.toContain("https://x.y");
    expect(view.state.doc.toString()).toBe(doc);
  });

  it("draws a task line as a checkbox that toggles the Markdown", () => {
    const view = editor("- [ ] milk");
    const box = view.contentDOM.querySelector<HTMLInputElement>("input.cm-lp-task")!;
    expect(box).toBeTruthy();
    expect(box.checked).toBe(false);
    box.click();
    expect(view.state.doc.toString()).toBe("- [x] milk");
  });

  it("draws a callout box from > [!type]", () => {
    const view = editor("> [!warning] Heads up\n> body");
    const lines = view.contentDOM.querySelectorAll(".cm-lp-callout-warning");
    expect(lines).toHaveLength(2);
    expect(view.contentDOM.textContent).not.toContain("[!warning]");
  });
});

describe("nested lists", () => {
  const at = (doc: string, line: number) => {
    const state = EditorState.create({ doc });
    return EditorSelection.single(state.doc.line(line).from + 2);
  };

  it("Tab nests a bullet by exactly its parent's marker width, children and all", () => {
    const view = editor("- a\n- b\n  - c", at("- a\n- b\n  - c", 2));
    indentListItem(view);
    expect(view.state.doc.toString()).toBe("- a\n  - b\n    - c");
  });

  it("nests under a numbered item by three spaces, and under a task by two", () => {
    const numbered = editor("1. one\n2. two", at("1. one\n2. two", 2));
    indentListItem(numbered);
    expect(numbered.state.doc.toString()).toBe("1. one\n   2. two");
    const tasks = editor("- [ ] a\n- [ ] b", at("- [ ] a\n- [ ] b", 2));
    indentListItem(tasks);
    expect(tasks.state.doc.toString()).toBe("- [ ] a\n  - [ ] b");
  });

  it("Tab does nothing more once an item is already a child", () => {
    const view = editor("- a\n  - b", at("- a\n  - b", 2));
    indentListItem(view);
    expect(view.state.doc.toString()).toBe("- a\n  - b");
  });

  it("Shift+Tab lifts an item back to its parent's level", () => {
    const view = editor("- a\n  - b\n    - c", at("- a\n  - b\n    - c", 2));
    outdentListItem(view);
    expect(view.state.doc.toString()).toBe("- a\n- b\n  - c");
  });

  it("leaves Tab to ordinary indenting off a list line", () => {
    const view = editor("plain");
    expect(indentListItem(view)).toBe(false);
  });

  it("draws a nested level as a step in, with a level's own bullet shape", () => {
    const view = editor("- a\n  - b");
    const lines = view.contentDOM.querySelectorAll<HTMLElement>(".cm-line");
    expect(lines[1]!.style.paddingLeft).toBe("1.6em");
    expect(view.contentDOM.querySelector(".cm-lp-bullet-1")).toBeTruthy();
    expect(view.state.doc.toString()).toBe("- a\n  - b");
  });
});
