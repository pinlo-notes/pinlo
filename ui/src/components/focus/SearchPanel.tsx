import type { ReactNode } from "react";

import { colorName, paperStrip, paperVar } from "../../lib/colors";
import type { Note, Tag } from "../../types";
import ShortcutHint from "../ShortcutHint";

/** A note that matches the search but is not on this board, with its tags (A–Z). */
export interface OffBoardMatch {
  note: Note;
  tags: Tag[];
}

interface SearchPanelProps {
  /** How many cards on this board match; 0 offers the create row. */
  onBoard: number;
  query: string;
  /** The create row's paper (Tab cycles it). */
  paper: string;
  showOnDesktop: boolean;
  onToggleShowOnDesktop: () => void;
  onCreate: () => void;
  /** Every off-board match: the list scrolls. */
  offBoard: OffBoardMatch[];
  /** The board's app, as Pinlo names it, on an app's board; `null` on the Desktop board. */
  boardApp: string | null;
  onAddHere: (note: Note) => void;
  /** Whether the search field has focus: the keys' corner hint shows then. */
  fieldFocused?: boolean;
}

/**
 * Search doubles as create (`focused-search-create-*`, ÷ 1.5625):
 * the sheet under the bar's field while something is typed. "On this board"
 * counts the cards that match (they stay bright, the rest dim to 22 %); with
 * none, its first row offers Create "…" on the paper Tab cycles, placed where
 * it is made, with the Show on desktop switch under it. "Not on this board"
 * lists matching notes that don't float here, each with Add here: all of
 * them, in a list that scrolls, each row's line on two lines at most.
 *  The line at the foot says what floats, and how Tab changes the
 * create row's paper while there is one.
 */
export default function SearchPanel({
  onBoard,
  query,
  paper,
  showOnDesktop,
  onToggleShowOnDesktop,
  onCreate,
  offBoard,
  boardApp,
  onAddHere,
  fieldFocused = false,
}: SearchPanelProps) {
  const title = query.trim();
  const onBoardLabel =
    onBoard === 0 ? "No match" : `${onBoard} ${onBoard === 1 ? "match" : "matches"}`;

  return (
    <div
      role="region"
      aria-label="Search results"
      data-focus-search
      className="focus-sheet absolute"
      // The drawing's sheet: 379 wide, 25 in from the field's left, 18 under it.
      style={{ left: 25, top: "calc(100% + 18px)", width: 379, padding: "14px 9px 10px" }}
      // Clicks inside keep the field's results up (the board's own click closes things).
      onMouseDown={(event) => {
        if (event.target instanceof HTMLButtonElement) event.preventDefault();
      }}
    >
      <SheetLabel>On this board · {onBoardLabel}</SheetLabel>
      {onBoard === 0 && (
        <>
          {/* Out of the tab order: Tab in the field cycles this row's paper,
              and Enter there is this button. */}
          <button
            type="button"
            tabIndex={-1}
            aria-label={`Create “${title}”, ${colorName(paper)} paper`}
            onClick={onCreate}
            className="focus-sheet-pick flex w-full items-center text-left"
            style={{ marginTop: 9, height: 53, padding: "0 8px 0 9px", gap: 12, borderRadius: 9 }}
          >
            <PaperSwatch color={paper} />
            <div className="flex min-w-0 flex-1 flex-col" style={{ gap: 1 }}>
              <span className="truncate" style={{ fontSize: 14.5, fontWeight: 700 }}>
                Create “{title}”
              </span>
              <span className="focus-sheet-sub truncate" style={{ fontSize: 12.5 }}>
                {colorName(paper)} paper · placed where you made it
              </span>
            </div>
            <kbd className="focus-sheet-key">Enter</kbd>
          </button>
          <div className="flex items-center" style={{ height: 32, padding: "0 8px 0 55px" }}>
            <span id="focus-create-desktop" className="flex-1" style={{ fontSize: 14 }}>
              Show on desktop
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={showOnDesktop}
              aria-labelledby="focus-create-desktop"
              onClick={onToggleShowOnDesktop}
              className={`focus-switch ${showOnDesktop ? "focus-switch-on" : ""}`}
            >
              <span aria-hidden="true" />
            </button>
          </div>
        </>
      )}

      {offBoard.length > 0 && (
        <>
          <div aria-hidden="true" className="focus-sheet-rule" style={{ margin: onBoard === 0 ? "8px 7px 0" : "12px 7px 0" }} />
          <div style={{ marginTop: 12 }}>
            <SheetLabel>Not on this board · {offBoard.length}</SheetLabel>
          </div>
          <ul data-off-board className="overflow-y-auto overscroll-contain" style={{ marginTop: 9, maxHeight: 4.5 * 50 }}>
            {offBoard.map(({ note, tags }) => {
              const label = note.title.trim() || "Untitled";
              return (
                <li key={note.id} className="flex items-center" style={{ minHeight: 50, padding: "6px 8px 6px 9px", gap: 12 }}>
                  <PaperSwatch color={note.color} />
                  <div className="flex min-w-0 flex-1 flex-col" style={{ gap: 1 }}>
                    <span className="truncate" style={{ fontSize: 14.5, fontWeight: 700 }}>
                      {label}
                    </span>
                    <span className="focus-sheet-sub line-clamp-2 [overflow-wrap:anywhere]" style={{ fontSize: 12.5, lineHeight: "16px" }}>
                      {whereItLives(note, tags)}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onAddHere(note)}
                    aria-label={
                      boardApp ? `Add ${label} here: attach it to ${boardApp}` : `Add ${label} here: show it on the desktop`
                    }
                    className="focus-sheet-button"
                  >
                    Add here
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}

      <p className="focus-sheet-sub" style={{ margin: "6px 8px 0", fontSize: 12.5, lineHeight: "18px" }}>
        {onBoard === 0 && "Tab changes the colour. "}Only notes on the desktop or attached to an app float here.
      </p>
      {/* The corner hint, while the field has focus. */}
      <div className="flex justify-end" style={{ margin: "2px 8px 0" }}>
        <ShortcutHint
          show={fieldFocused}
          keys={onBoard === 0 ? ["Enter to create", "Tab for paper", "Esc to clear"] : ["Enter to open", "Esc to clear"]}
          ink="var(--color-focus-hint)"
        />
      </div>
    </div>
  );
}

/** "#home · only in the Pinlo app", "#work · attached to Code". */
export function whereItLives(note: Note, tags: Tag[]): string {
  const where = note.attached_target
    ? `attached to ${note.attached_label || note.attached_target}`
    : "only in the Pinlo app";
  const first = tags[0];
  return first ? `#${first.name} · ${where}` : where;
}

/** A small sheet of the paper, its glue strip along the top, as drawn (34 px). */
function PaperSwatch({ color }: { color: string }) {
  return (
    <span
      aria-hidden="true"
      className="flex shrink-0 flex-col overflow-hidden"
      style={{ width: 34, height: 34, borderRadius: 5, background: paperVar(color), boxShadow: "0 1px 2px rgb(0 0 0 / 0.18)" }}
    >
      <span style={{ height: 8, background: paperStrip(color) }} />
    </span>
  );
}

/** "ON THIS BOARD · NO MATCH": the sheet's small capitals. */
export function SheetLabel({ children }: { children: ReactNode }) {
  return (
    <p className="focus-sheet-label" style={{ padding: "0 8px" }}>
      {children}
    </p>
  );
}
