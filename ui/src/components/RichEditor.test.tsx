import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import RichEditor from "./RichEditor";

describe("RichEditor", () => {
  // Found on Mint, the same on Windows: CodeMirror's own
  // Ctrl+Enter inserted a blank line and marked the key handled, so the note
  // form's Ctrl+Enter (save an Add, finish an Edit) never saw it.
  it("leaves Ctrl+Enter to the form around it", () => {
    const onChange = vi.fn();
    const { container } = render(<RichEditor value="first line" onChange={onChange} />);
    const content = container.querySelector(".cm-content");
    expect(content).not.toBeNull();

    const press = new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true });
    content!.dispatchEvent(press);

    expect(press.defaultPrevented).toBe(false);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("still takes a plain Enter as a new line", () => {
    const onChange = vi.fn();
    const { container } = render(<RichEditor value="first line" onChange={onChange} />);
    const content = container.querySelector(".cm-content")!;

    const press = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    content.dispatchEvent(press);

    expect(press.defaultPrevented).toBe(true);
  });
});
