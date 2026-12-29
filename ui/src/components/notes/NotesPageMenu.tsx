import { GROUP_LABELS, SORT_FIELDS, layoutAt, sortField, sortForField, type Grouping } from "../../lib/notesView";
import { useCompose } from "../../store/compose";
import { useNotes } from "../../store/notes";
import { useOverlay } from "../../store/overlay";
import type { NoteId } from "../../types";
import { GridIcon, ListBulletIcon, PlusIcon, TickIcon } from "../overlay/icons";
import PageMenu from "../PageMenu";
import { VIEW_OPTIONS } from "./NotesHeader";

/**
 * Your Notes' right-click menu on the page itself, off any note:
 * New note, how the notes are shown (as the toolbar's switch), Sort by and
 * Group by (as its menus; no Group in a narrow window, whose toolbar has
 * none), and Select all.
 */
export default function NotesPageMenu({
  x,
  y,
  narrow,
  desktop,
  shownIds,
  onClose,
}: {
  x: number;
  y: number;
  narrow: boolean;
  desktop: boolean;
  shownIds: NoteId[];
  onClose: () => void;
}) {
  const sort = useNotes((state) => state.sort);
  const group = useNotes((state) => state.group);
  const layout = useNotes((state) => state.layout);
  const shown = layoutAt(layout, narrow);
  const field = sortField(sort);
  const grouping = !desktop && group === "attached" ? "none" : group;
  const { setLayout, setSort, setGroup, selectAll } = useNotes.getState();

  return (
    <PageMenu
      label="Your Notes"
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
        ],
        VIEW_OPTIONS[narrow ? "narrow" : "wide"].map(([value, label, icon]) => ({
          label,
          icon,
          checked: shown === value,
          run: () => setLayout(value),
        })),
        [
          {
            label: "Sort by…",
            icon: <ListBulletIcon size="100%" />,
            page: SORT_FIELDS.map((option) => ({
              label: option.label,
              checked: option.field === field,
              run: () => void setSort(sortForField(option.field)),
            })),
          },
          ...(narrow
            ? []
            : [
                {
                  label: "Group by…",
                  icon: <GridIcon size="100%" />,
                  page: (Object.keys(GROUP_LABELS) as Grouping[])
                    .filter((key) => desktop || key !== "attached")
                    .map((key) => ({ label: GROUP_LABELS[key], checked: key === grouping, run: () => setGroup(key) })),
                },
              ]),
        ],
        [
          {
            label: "Select all",
            icon: <TickIcon size="100%" />,
            hint: "Ctrl+A",
            run: () => selectAll(shownIds),
          },
        ],
      ]}
    />
  );
}
