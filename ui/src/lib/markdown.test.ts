import { describe, expect, it } from "vitest";

import { countTasks, renderMarkdown, toggleTaskLine } from "./markdown";

describe("renderMarkdown (View overlay)", () => {
  it("renders ==highlight== as <mark>, with Markdown inside it", () => {
    expect(renderMarkdown("a ==**big**== b")).toContain("<mark><strong>big</strong></mark>");
  });

  it("renders wiki links as in-app links carrying the target title", () => {
    const html = renderMarkdown("see [[Groceries|the list]]");
    expect(html).toContain('class="pinlo-wikilink"');
    expect(html).toContain('data-note-title="Groceries"');
    expect(html).toContain(">the list</a>");
  });

  it("renders #tags, but not #1 or headings", () => {
    expect(renderMarkdown("ship #work/plans")).toContain('<span class="pinlo-tag">#work/plans</span>');
    expect(renderMarkdown("issue #1")).not.toContain("pinlo-tag");
    expect(renderMarkdown("# Title")).toContain("<h1>Title</h1>");
  });

  it("renders task lines as checkboxes", () => {
    const html = renderMarkdown("- [ ] milk\n- [x] eggs");
    expect(html.match(/type="checkbox"/g)).toHaveLength(2);
    expect(html).toContain("pinlo-task-done");
    expect(html).not.toContain("[ ]");
  });

  it("renders callouts with their title", () => {
    const html = renderMarkdown("> [!tip] Remember\n> the body");
    expect(html).toContain('class="pinlo-callout pinlo-callout-tip"');
    expect(html).toContain("Remember</div>");
    expect(html).toContain("the body");
    expect(html).not.toContain("[!tip]");
  });

  it("gives an untitled callout its type as the title", () => {
    expect(renderMarkdown("> [!note]\n> body")).toContain("Note</div>");
  });

  it("still escapes raw HTML, including inside the Obsidian forms", () => {
    const html = renderMarkdown("<img src=x onerror=alert(1)> [[<b>x</b>]] #<i>");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<b>");
    expect(html).toContain("&lt;b&gt;x&lt;/b&gt;");
  });
});

describe("Complex checklists", () => {
  it("makes task boxes live in the View, carrying their source line", () => {
    const html = renderMarkdown("intro\n\n- [ ] a\n- [x] b", { interactive: true });
    expect(html).toContain('data-task-line="2"');
    expect(html).toContain('data-task-line="3"');
    expect(html).not.toContain("disabled");
  });

  it("strikes a done item's own text, not the items nested under it", () => {
    const html = renderMarkdown("- [x] parent\n  - [ ] child");
    expect(html).toContain('<span class="pinlo-task-text pinlo-task-done">parent');
    expect(html).toContain('<span class="pinlo-task-text">child');
  });

  it("renders nested bullets, numbers and tasks as real nested lists", () => {
    const html = renderMarkdown("- a\n  - b\n1. one\n   1. two\n- [ ] t\n  - [ ] u");
    expect(html.match(/<ul>/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
    expect(html.match(/<ol>/g)).toHaveLength(2);
  });

  it("toggles one task line and counts tasks", () => {
    const body = "x\n- [ ] a\n  - [x] b";
    expect(toggleTaskLine(body, 1)).toBe("x\n- [x] a\n  - [x] b");
    expect(toggleTaskLine(body, 2)).toBe("x\n- [ ] a\n  - [ ] b");
    expect(toggleTaskLine(body, 0)).toBe(body);
    expect(countTasks(body)).toEqual({ done: 1, total: 2 });
  });
});
