import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { create } from "zustand";

import { destinationOf, formatName, saveName } from "../lib/exportDestinations";
import { platform } from "../platform";
import { useUndo } from "../store/undo";
import type { ExportFormat, Note } from "../types";
import ExportList from "./ExportList";

/** Which note the "Export to" dialog is open for. */
interface ExportNoteState {
  note: Pick<Note, "id" | "title" | "locked"> | null;
  open: (note: Pick<Note, "id" | "title" | "locked">) => void;
  close: () => void;
}

export const useExportNote = create<ExportNoteState>((set) => ({
  note: null,
  open: (note) => set({ note }),
  close: () => set({ note: null }),
}));

/**
 * "Export to" for one note: a note's right-click Export… and the open
 * note's Export open it. A destination asks where to save, then the shared
 * toast says what to do next in that app. Mounted once per window
 * (`main.tsx`), so it outlives the menu that opened it.
 */
export default function ExportNoteDialog() {
  const note = useExportNote((state) => state.note);
  const close = useExportNote((state) => state.close);
  const panel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!note) return;
    panel.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus();
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close();
      }
    }
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [note, close]);

  if (!note) return null;

  async function pick(format: ExportFormat) {
    if (!note) return;
    close();
    const host = await platform();
    try {
      const path = await host.pickSaveFile(saveName(note.title, format));
      if (!path) return;
      await host.exportNote(note.id, format, path);
      const next = destinationOf(format)?.next;
      useUndo.getState().show(next ? `Exported to ${formatName(format)}. ${next}` : `Exported as ${formatName(format)}.`);
    } catch (error) {
      useUndo.getState().show(`Couldn't export: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  return createPortal(
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-[var(--color-scrim)] motion-safe:animate-[pinlo-fade-in_var(--duration-fast)_var(--ease-out)]"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={`Export ${note.title || "Untitled"}`}
        className="flex flex-col border border-[var(--color-overlay-line)] bg-[var(--color-overlay-panel)]"
        style={{ width: 400, maxWidth: "calc(100vw - 32px)", borderRadius: 13, padding: "16px 10px 12px", gap: 6, boxShadow: "0 24px 60px -20px rgb(0 0 0 / 0.55)" }}
      >
        <h2
          className="text-[var(--color-ink-muted)] uppercase"
          style={{ margin: "0 12px 4px", fontSize: 11, fontWeight: 600, letterSpacing: "0.08em" }}
        >
          Export to
        </h2>
        <ExportList mode="menu" many={false} onPick={(format) => void pick(format)} />
      </div>
    </div>,
    document.body,
  );
}
