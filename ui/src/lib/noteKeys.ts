/**
 * The keys on a focused note in Your Notes: the list and the cards
 * are one Tab stop each, and these move and act inside them. N (new note)
 * and / (search) stay the app's; Ctrl, Alt and Win keys are never taken.
 * Left and right are not here: the cards move by where each card sits
 * (`lib/gridNav.ts`), and the list has no columns to move between.
 */
export type NoteKeyAction =
  | "next"
  | "prev"
  | "first"
  | "last"
  | "tick"
  | "range"
  | "edit"
  | "view"
  | "pin"
  | "archive"
  | "trash";

export function noteKeyAction(event: Pick<KeyboardEvent, "key" | "shiftKey" | "ctrlKey" | "altKey" | "metaKey">): NoteKeyAction | null {
  if (event.ctrlKey || event.altKey || event.metaKey) return null;
  switch (event.key) {
    case "ArrowDown":
    case "j":
    case "J":
      return "next";
    case "ArrowUp":
    case "k":
    case "K":
      return "prev";
    case "Home":
      return "first";
    case "End":
      return "last";
    case "x":
    case "X":
      return event.shiftKey ? "range" : "tick";
    case "Enter":
    case "e":
    case "E":
      // E as the note menu says; Enter as before.
      return "edit";
    case " ":
      return "view";
    case "p":
    case "P":
      return "pin";
    case "a":
    case "A":
      return "archive";
    case "Delete":
      return "trash";
    default:
      return null;
  }
}
