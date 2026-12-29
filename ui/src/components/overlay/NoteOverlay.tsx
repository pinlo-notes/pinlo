import { useNotes } from "../../store/notes";
import { useOverlay } from "../../store/overlay";
import NoteForm from "./NoteForm";
import NoteView from "./NoteView";

/**
 * Whichever note overlay is open, mounted once by `App` over every
 * tab. It reads the live note from the notes store when that store holds it,
 * so an edit made anywhere shows here at once, and falls back to the
 * overlay's own snapshot for a note outside the store's current slice (one
 * opened from search or a reminder).
 *
 * Add and Edit are one form (NoteForm); Add has no note yet.
 */
export default function NoteOverlay() {
  const mode = useOverlay((state) => state.mode);
  const snapshot = useOverlay((state) => state.note);
  const live = useNotes((state) => state.notes.find((note) => note.id === snapshot?.id));
  const note = live ?? snapshot;

  if (mode === "none") return null;
  if (mode === "add") return <NoteForm key="add" note={null} />;
  if (!note) return null;
  if (mode === "view") return <NoteView key="view" note={note} />;
  // Keyed on the id: switching notes remounts the form rather than
  // reconciling a draft against new props.
  return <NoteForm key={note.id} note={note} />;
}
