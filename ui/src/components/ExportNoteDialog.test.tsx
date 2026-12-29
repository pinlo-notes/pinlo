import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { __setPlatform, type PinloPlatform } from "../platform";
import { useUndo } from "../store/undo";
import ExportNoteDialog, { useExportNote } from "./ExportNoteDialog";

afterEach(() => {
  cleanup();
  useExportNote.getState().close();
  useUndo.getState().dismiss();
  __setPlatform(null);
});

describe("Export to, for one note", () => {
  it("offers the destinations, suggests the title as the file's name, and says what to do next", async () => {
    const pickSaveFile = vi.fn(async () => "C:/out/Trip plan.docx");
    const exportNote = vi.fn(async () => {});
    __setPlatform({ pickSaveFile, exportNote } as unknown as PinloPlatform);
    render(<ExportNoteDialog />);
    useExportNote.getState().open({ id: "n1", title: "Trip plan: Lahore", locked: false });

    const dialog = await screen.findByRole("dialog", { name: "Export Trip plan: Lahore" });
    expect(dialog.querySelectorAll("[data-export-destination]")).toHaveLength(4);
    fireEvent.click(screen.getByRole("menuitem", { name: /^Microsoft Word/ }));

    await waitFor(() => expect(exportNote).toHaveBeenCalledWith("n1", "word", "C:/out/Trip plan.docx"));
    expect(pickSaveFile).toHaveBeenCalledWith("Trip plan Lahore.docx");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(useUndo.getState().action?.message).toBe("Exported to Microsoft Word. Open any of them in Word.");
  });

  it("closes on Esc without exporting", async () => {
    const exportNote = vi.fn(async () => {});
    __setPlatform({ exportNote } as unknown as PinloPlatform);
    render(<ExportNoteDialog />);
    useExportNote.getState().open({ id: "n1", title: "x", locked: false });
    await screen.findByRole("dialog");
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(exportNote).not.toHaveBeenCalled();
  });
});
