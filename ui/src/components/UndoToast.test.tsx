import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import UndoToast, { quoted } from "./UndoToast";

describe("the undo toast", () => {
  afterEach(cleanup);

  it("renders nothing without an action", () => {
    const { container } = render(<UndoToast action={null} onDismiss={() => {}} />);
    expect(container.innerHTML).toBe("");
  });

  it("says what happened; Undo undoes and dismisses; ✕ only dismisses", () => {
    const undo = vi.fn();
    const onDismiss = vi.fn();
    const { rerender } = render(
      <UndoToast action={{ message: `Moved ${quoted({ title: "Buy stamps" })} to Trash`, undo }} onDismiss={onDismiss} />,
    );
    expect(screen.getByRole("status").textContent).toContain("Moved “Buy stamps” to Trash");

    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(undo).toHaveBeenCalledTimes(1);
    expect(onDismiss).toHaveBeenCalledTimes(1);

    rerender(<UndoToast action={{ message: "x", undo }} onDismiss={onDismiss} />);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(undo).toHaveBeenCalledTimes(1);
    expect(onDismiss).toHaveBeenCalledTimes(2);
  });

  it("sits at the bottom-left of its box, raised when asked", () => {
    const { rerender } = render(<UndoToast action={{ message: "x", undo: () => {} }} onDismiss={() => {}} />);
    expect(screen.getByRole("status").style.bottom).toBe("20px");
    expect(screen.getByRole("status").style.left).toBe("30px");
    rerender(<UndoToast action={{ message: "x", undo: () => {} }} onDismiss={() => {}} bottom={90} />);
    expect(screen.getByRole("status").style.bottom).toBe("90px");
  });

  it("an untitled note reads Untitled", () => {
    expect(quoted({ title: "  " })).toBe("“Untitled”");
  });

  it("a failure is an alert with no Undo", () => {
    render(<UndoToast action={{ message: "Couldn’t save the note: disk full", error: true }} onDismiss={() => {}} />);
    expect(screen.getByRole("alert").textContent).toContain("disk full");
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("on Minimized Home it sits at the right of the sheet's heading row", () => {
    render(<UndoToast action={{ message: "Saved" }} onDismiss={() => {}} placement="sheet" />);
    const toast = screen.getByRole("status");
    expect(toast.style.left).toBe("");
    expect(toast.style.right).toBe("calc(48.3px * var(--k, 1))");
    expect(toast.style.bottom).toBe("calc(236.5px * var(--k, 1) - 26px)");
  });
});
