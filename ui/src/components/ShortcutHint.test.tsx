import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { useTheme } from "../store/theme";
import ShortcutHint, { useFocusWithin } from "./ShortcutHint";

/** An element with two fields and its hint, and a button outside it. */
function Harness() {
  const [focused, props] = useFocusWithin();
  return (
    <>
      <div {...props}>
        <input aria-label="First" />
        <input aria-label="Second" />
        <ShortcutHint show={focused} keys={["Enter to save", "Ctrl+Enter for more", "Esc to close", "Fourth"]} />
      </div>
      <button type="button">Outside</button>
    </>
  );
}

/** The hint line, if one is drawn, and whether it is showing. */
function hint() {
  const line = document.querySelector<HTMLElement>("[data-shortcut-hint]");
  return { line, shown: line?.hasAttribute("data-shown") ?? false };
}

afterEach(() => {
  cleanup();
  act(() => useTheme.getState().setShortcutHints(true));
});

describe("ShortcutHint", () => {
  it("is drawn but hidden before focus, at most three keys joined by ·, and hidden from screen readers", () => {
    render(<Harness />);
    const { line, shown } = hint();
    expect(line?.textContent).toBe("Enter to save · Ctrl+Enter for more · Esc to close");
    expect(line?.getAttribute("aria-hidden")).toBe("true");
    expect(shown).toBe(false);
    expect(line?.style.opacity).toBe("0");
  });

  it("shows on focus and stays while focus moves between fields inside its element", () => {
    render(<Harness />);
    act(() => screen.getByLabelText("First").focus());
    expect(hint().shown).toBe(true);
    expect(hint().line?.style.opacity).toBe("1");
    act(() => screen.getByLabelText("Second").focus());
    expect(hint().shown).toBe(true);
  });

  it("hides once focus leaves the element", () => {
    render(<Harness />);
    act(() => screen.getByLabelText("First").focus());
    act(() => screen.getByRole("button", { name: "Outside" }).focus());
    expect(hint().shown).toBe(false);
    act(() => screen.getByLabelText("Second").focus());
    act(() => screen.getByLabelText("Second").blur());
    expect(hint().shown).toBe(false);
  });

  it("is not drawn at all when Shortcut hints is off, and remembers that", () => {
    act(() => useTheme.getState().setShortcutHints(false));
    expect(localStorage.getItem("pinlo.shortcutHints")).toBe("off");
    render(<Harness />);
    act(() => screen.getByLabelText("First").focus());
    expect(hint().line).toBeNull();
    act(() => useTheme.getState().setShortcutHints(true));
    expect(localStorage.getItem("pinlo.shortcutHints")).toBeNull();
    expect(hint().shown).toBe(true);
  });
});
