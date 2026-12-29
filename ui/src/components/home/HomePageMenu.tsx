import { useCompose } from "../../store/compose";
import { useHome } from "../../store/home";
import { useNotes } from "../../store/notes";
import { useOverlay } from "../../store/overlay";
import { GridIcon, PlusIcon, SearchIcon, SlidersIcon } from "../overlay/icons";
import PageMenu from "../PageMenu";

/**
 * Home's right-click menu, off any card: New note, Search notes
 * (Expanded Home's search, as Ctrl+F), and the other two pages.
 */
export default function HomePageMenu({ x, y, onClose }: { x: number; y: number; onClose: () => void }) {
  const go = (view: "notes" | "settings") => {
    useHome.getState().collapse();
    void useNotes.getState().setView(view);
  };
  return (
    <PageMenu
      label="Home"
      x={x}
      y={y}
      onClose={onClose}
      groups={[
        [
          {
            label: "New note",
            icon: <PlusIcon size="100%" />,
            hint: "N",
            run: () => useOverlay.getState().add(useCompose.getState().color),
          },
          {
            label: "Search notes",
            icon: <SearchIcon size="100%" />,
            hint: "Ctrl+F",
            run: () => useHome.getState().focusSearch(),
          },
        ],
        [
          { label: "Go to Your Notes", icon: <GridIcon size="100%" />, hint: "Ctrl+1", run: () => go("notes") },
          { label: "Settings", icon: <SlidersIcon size="100%" />, hint: "Ctrl+3", run: () => go("settings") },
        ],
      ]}
    />
  );
}
