import { describe, expect, it } from "vitest";

import type { Note, Tag } from "../types";
import {
  NO_FILTER,
  NOT_ATTACHED,
  appLabel,
  daysUntilPurge,
  editedAgo,
  emptyState,
  searchLabel,
  type AppCount,
  monthDay,
  pageSections,
  previewLine,
  trashMatches,
  purgeLabel,
  rowSummary,
  filterLabel,
  filterNotes,
  groupNotes,
  hasHiddenFilter,
  isFiltered,
  activeFilters,
  flipSort,
  isPageSort,
  kindOf,
  pageSort,
  querySort,
  sameTitles,
  sortField,
  sortForField,
  sidebarCounts,
  tagsByNote,
  type NotesContext,
} from "./notesView";

function note(id: string, overrides: Partial<Note> = {}): Note {
  return {
    id,
    kind: "simple",
    title: id,
    body_md: "",
    checklist: [],
    color: "#E8C86A",
    opacity: 1,
    pinned: false,
    on_desktop: false,
    locked: false,
    created_at: 0,
    updated_at: 0,
    archived_at: null,
    trashed_at: null,
    device_id: "test",
    version_vector: {},
    overlay_x: null,
    overlay_y: null,
    overlay_w: null,
    overlay_h: null,
    sort_index: 0,
    opened_at: null,
    attached_platform: null,
    attached_target: null,
    attached_label: null,
    ...overrides,
  };
}

const attached = (target: string, label: string): Partial<Note> => ({
  attached_platform: "windows",
  attached_target: target,
  attached_label: label,
});

const TAGS: Tag[] = [
  { id: "t-work", name: "work", color: "#fff", kind: "manual" },
  { id: "t-home", name: "home", color: "#fff", kind: "manual" },
];

const NOTES: Note[] = [
  note("water", { pinned: true, color: "#B5BE8C" }),
  note("groceries", { pinned: true, on_desktop: true, ...attached("pinlo-desktop.exe", "Pinlo") }),
  note("agenda", { color: "#DFA08C", ...attached("pinlo-desktop.exe", "Pinlo") }),
  note("reading", { ...attached("code.exe", "VS Code"), color: "#B5BE8C" }),
  note("old", { archived_at: 5 }),
  note("binned", { trashed_at: 5, ...attached("code.exe", "VS Code") }),
];

const CONTEXT: NotesContext = {
  withReminder: new Set(["water", "binned"]),
  tagsByNote: tagsByNote([
    { note_id: "water", tag_id: "t-home" },
    { note_id: "water", tag_id: "t-work" },
    { note_id: "agenda", tag_id: "t-work" },
    { note_id: "old", tag_id: "t-work" },
  ]),
};

const ids = (notes: Note[]) => notes.map((n) => n.id);

describe("filterNotes", () => {
  it("shows the active notes for All notes, and each library its own slice", () => {
    expect(ids(filterNotes(NOTES, NO_FILTER, CONTEXT))).toEqual(["water", "groceries", "agenda", "reading"]);
    const only = (library: typeof NO_FILTER.library) => ids(filterNotes(NOTES, { ...NO_FILTER, library }, CONTEXT));
    expect(only("pinned")).toEqual(["water", "groceries"]);
    expect(only("reminder")).toEqual(["water"]); // the trashed note's reminder does not count
    expect(only("desktop")).toEqual(["groceries"]);
    expect(only("archived")).toEqual(["old"]);
    expect(only("trash")).toEqual(["binned"]);
  });

  it("combines a library filter with attached, colour, tag and search", () => {
    const base = { ...NO_FILTER, library: "all" as const };
    expect(ids(filterNotes(NOTES, { ...base, attached: "pinlo-desktop.exe" }, CONTEXT))).toEqual([
      "groceries",
      "agenda",
    ]);
    expect(ids(filterNotes(NOTES, { ...base, attached: NOT_ATTACHED }, CONTEXT))).toEqual(["water"]);
    expect(ids(filterNotes(NOTES, { ...base, color: "#b5be8c" }, CONTEXT))).toEqual(["water", "reading"]);
    expect(ids(filterNotes(NOTES, { ...base, tagId: "t-work" }, CONTEXT))).toEqual(["water", "agenda"]);
    // Pinned + tag + search, all at once.
    expect(
      ids(filterNotes(NOTES, { ...base, library: "pinned", tagId: "t-work" }, CONTEXT, new Set(["water", "agenda"]))),
    ).toEqual(["water"]);
    expect(ids(filterNotes(NOTES, { ...base, library: "trash", attached: "code.exe" }, CONTEXT))).toEqual(["binned"]);
  });

  it("narrow: only a filter the chips cannot show needs Clear filter", () => {
    expect(hasHiddenFilter(NO_FILTER)).toBe(false);
    for (const library of ["pinned", "reminder", "desktop", "trash"] as const) {
      expect(hasHiddenFilter({ ...NO_FILTER, library })).toBe(false);
    }
    expect(hasHiddenFilter({ ...NO_FILTER, library: "archived" })).toBe(true);
    expect(hasHiddenFilter({ ...NO_FILTER, attached: "code.exe" })).toBe(true);
    expect(hasHiddenFilter({ ...NO_FILTER, color: "#E8C86A" })).toBe(true);
    expect(hasHiddenFilter({ ...NO_FILTER, tagId: "t-work" })).toBe(true);
  });

  it("knows when a filter is on and names the narrowest one", () => {
    expect(isFiltered(NO_FILTER)).toBe(false);
    expect(isFiltered({ ...NO_FILTER, color: "#E8C86A" })).toBe(true);
    const apps = sidebarCounts(NOTES, CONTEXT).apps;
    expect(filterLabel(NO_FILTER, TAGS, apps)).toBe("All notes");
    expect(filterLabel({ ...NO_FILTER, library: "trash" }, TAGS, apps)).toBe("Trash");
    expect(filterLabel({ ...NO_FILTER, attached: "code.exe" }, TAGS, apps)).toBe("VS Code");
    expect(filterLabel({ ...NO_FILTER, attached: NOT_ATTACHED }, TAGS, apps)).toBe("Not attached");
    expect(filterLabel({ ...NO_FILTER, color: "#DFA08C" }, TAGS, apps)).toBe("Terracotta");
    expect(filterLabel({ ...NO_FILTER, tagId: "t-home" }, TAGS, apps)).toBe("#home");
  });
});

describe("sidebarCounts", () => {
  it("counts every library row, the apps by name and the tags over active notes", () => {
    const counts = sidebarCounts(NOTES, CONTEXT);
    expect(counts.library).toEqual({ all: 4, pinned: 2, reminder: 1, desktop: 1, archived: 1, trash: 1 });
    expect(counts.apps).toEqual([
      { target: "pinlo-desktop.exe", label: "Pinlo", count: 2 },
      { target: "code.exe", label: "VS Code", count: 1 },
    ]);
    expect(counts.notAttached).toBe(1);
    // The archived note's #work is not counted.
    expect(counts.tags).toEqual({ "t-work": 2, "t-home": 1 });
  });
});

describe("groupNotes", () => {
  const active = filterNotes(NOTES, NO_FILTER, CONTEXT);
  const shape = (grouping: Parameters<typeof groupNotes>[1]) =>
    groupNotes(active, grouping, CONTEXT, TAGS).map((s) => [s.label, ids(s.notes)]);

  it("None: Pinned, then Everything else", () => {
    expect(shape("none")).toEqual([
      ["Pinned", ["water", "groceries"]],
      ["Everything else", ["agenda", "reading"]],
    ]);
  });

  it("Colour: in palette order, empty papers left out", () => {
    expect(shape("color")).toEqual([
      ["Saffron", ["groceries"]],
      ["Terracotta", ["agenda"]],
      ["Sage", ["water", "reading"]],
    ]);
  });

  it("Attached to: apps by name, then Not attached", () => {
    expect(shape("attached")).toEqual([
      ["Pinlo", ["groceries", "agenda"]],
      ["VS Code", ["reading"]],
      ["Not attached", ["water"]],
    ]);
  });

  it("Tag: a note under each of its tags, No tag last", () => {
    expect(shape("tag")).toEqual([
      ["#home", ["water"]],
      ["#work", ["water", "agenda"]],
      ["No tag", ["groceries", "reading"]],
    ]);
  });

  it("Month: the month of the last edit, newest first", () => {
    const sept = new Date(2026, 8, 20).getTime();
    const oct = new Date(2026, 9, 3).getTime();
    const notes = [note("a", { updated_at: sept }), note("b", { updated_at: oct }), note("c", { updated_at: sept })];
    expect(groupNotes(notes, "month", CONTEXT, TAGS, "en-US").map((s) => [s.label, ids(s.notes)])).toEqual([
      ["October 2026", ["b"]],
      ["September 2026", ["a", "c"]],
    ]);
  });

  it("Month: named in the system's language", () => {
    const notes = [note("a", { updated_at: new Date(2026, 8, 20).getTime() })];
    expect(groupNotes(notes, "month", CONTEXT, TAGS, "de-DE")[0]?.label).toBe("September 2026");
    expect(groupNotes([note("a", { updated_at: new Date(2026, 2, 2).getTime() })], "month", CONTEXT, TAGS, "de-DE")[0]?.label).toBe("März 2026");
  });
});

describe("appLabel", () => {
  it("makes a name out of an executable", () => {
    expect(appLabel("pinlo-desktop.exe")).toBe("Pinlo");
    expect(appLabel("code.exe")).toBe("Code");
    expect(appLabel("WhatsApp.exe")).toBe("WhatsApp");
  });
});

describe("the list row's columns", () => {
  const NOW = new Date(2026, 9, 5, 12, 0).getTime();
  const MIN = 60_000;

  it("edited-ago: minutes, hours, days, then the day, in the system's words", () => {
    expect(editedAgo(NOW - 20_000, NOW, "en-US")).toBe("now");
    expect(editedAgo(NOW - 30 * MIN, NOW, "en-US")).toBe("30m ago");
    expect(editedAgo(NOW - 2 * 60 * MIN, NOW, "en-US")).toBe("2h ago");
    expect(editedAgo(NOW - 26 * 60 * MIN, NOW, "en-US")).toBe("yesterday");
    expect(editedAgo(NOW - 3 * 24 * 60 * MIN, NOW, "en-US")).toBe("3d ago");
    expect(editedAgo(new Date(2026, 8, 3).getTime(), NOW, "en-US")).toBe("Sep 3");
    expect(editedAgo(new Date(2026, 8, 3).getTime(), NOW, "en-GB")).toBe("3 Sept");
    expect(editedAgo(NOW - 2 * 60 * MIN, NOW, "en-GB")).toBe("2 hr ago");
  });

  it("a day in another year carries its year", () => {
    // The edited column is 80 px: another year is its month and year (found live: "Nov 26, 2025" wrapped).
    expect(editedAgo(new Date(2025, 5, 9).getTime(), NOW, "en-US")).toBe("Jun 2025");
    expect(editedAgo(new Date(2025, 5, 9).getTime(), NOW, "en-GB")).toBe("Jun 2025");
    expect(monthDay(new Date(2025, 5, 9).getTime(), NOW, "en-GB")).toBe("9 Jun 2025");
  });

  it("summary: checklist left, the reminder's day, or a dash", () => {
    const items = (done: boolean[]) => done.map((d, i) => ({ id: `c${i}`, text: `i${i}`, done: d }));
    const oct3 = new Date(2026, 9, 3, 18, 51).getTime();
    expect(rowSummary(note("a", { checklist: items([false, false, false]) }), oct3, NOW, "en-US")).toBe("3/3 left · Oct 3");
    expect(rowSummary(note("a", { checklist: items([true, false]) }), undefined)).toBe("1/2 left");
    expect(rowSummary(note("a", { checklist: items([true]) }), undefined)).toBe("All done");
    expect(rowSummary(note("a"), oct3, NOW, "en-US")).toBe("Oct 3");
    expect(rowSummary(note("a"), oct3, NOW, "en-GB")).toBe("3 Oct");
    expect(rowSummary(note("a"), undefined)).toBe("–");
    expect(rowSummary(note("a", { kind: "complex", body_md: "- [ ] one\n- [x] two" }), undefined)).toBe("1/2 left");
  });

  it("preview: the body's words without Markdown marks, else the checklist", () => {
    expect(previewLine(note("a", { body_md: "# Plan\n\n- [ ] **Book** the ==hall==\n- call `Sam`" }))).toBe(
      "Plan Book the hall call Sam",
    );
    // Single emphasis, wiki links and callout markers went through as typed.
    expect(previewLine(note("a", { body_md: "A port *older* than [[the empire]]\n> [!note] Keep it" }))).toBe(
      "A port older than the empire Keep it",
    );
    expect(
      previewLine(note("a", { checklist: [{ id: "1", text: "milk", done: false }, { id: "2", text: "eggs", done: true }] })),
    ).toBe("milk, eggs");
  });

  it("preview after a made-up name leaves out the line or item that named it", () => {
    expect(previewLine(note("a", { body_md: "Call Sam\nabout the hall\nby Friday" }), true)).toBe("about the hall by Friday");
    expect(previewLine(note("a", { body_md: "Call Sam" }), true)).toBe("");
    expect(
      previewLine(note("a", { checklist: [{ id: "1", text: "milk", done: false }, { id: "2", text: "eggs", done: true }] }), true),
    ).toBe("eggs");
  });
});

describe("Trash", () => {
  const DAY = 86_400_000;
  const NOW = new Date(2026, 9, 5, 12, 0).getTime();

  it("counts down from 30 days", () => {
    expect(daysUntilPurge(NOW, NOW)).toBe(30);
    expect(purgeLabel(NOW - 1000, NOW)).toBe("Deletes in 30 days");
    expect(purgeLabel(NOW - 4 * DAY, NOW)).toBe("Deletes in 26 days");
    expect(purgeLabel(NOW - 29 * DAY - 1000, NOW)).toBe("Deletes in 1 day");
    expect(purgeLabel(NOW - 31 * DAY, NOW)).toBe("Deletes today");
  });

  it("shows one In trash section under Group: None; other groupings as usual", () => {
    const CONTEXT: NotesContext = { withReminder: new Set(), tagsByNote: new Map() };
    const notes = [note("a", { pinned: true, trashed_at: 1 }), note("b", { trashed_at: 2 })];
    expect(pageSections(notes, "none", CONTEXT, [], "trash").map((s) => [s.label, s.notes.length])).toEqual([
      ["In trash", 2],
    ]);
    expect(pageSections(notes, "none", CONTEXT, [], "all").map((s) => s.label)).toEqual(["Pinned", "Everything else"]);
    expect(pageSections([], "none", CONTEXT, [], "trash")).toEqual([]);
  });
});

describe("Attached to with attachment tags", () => {
  const pinloTag: Tag = {
    id: "tg",
    name: "release",
    color: "#C9A27A",
    kind: "app",
    attached_platform: "windows",
    attached_target: "pinlo-desktop.exe",
    attached_label: "Pinlo",
  };
  const codeTag: Tag = { ...pinloTag, id: "tc", name: "coding", attached_target: "code.exe", attached_label: "Code" };
  const plain: Tag = { id: "tp", name: "errands", color: "#9AA88A", kind: "manual" };
  const notes = [
    // Attached to Pinlo directly and through a tag: counted once under Pinlo.
    note("a", attached("pinlo-desktop.exe", "Pinlo")),
    // Two attachment tags: under Pinlo and under Code.
    note("b"),
    // Only a normal tag: Not attached.
    note("c"),
  ];
  const context: NotesContext = {
    withReminder: new Set(),
    tagsByNote: new Map([
      ["a", ["tg"]],
      ["b", ["tg", "tc"]],
      ["c", ["tp"]],
    ]),
    tagsById: new Map([pinloTag, codeTag, plain].map((tag) => [tag.id, tag])),
  };

  it("counts a note under each app it floats with, once per note", () => {
    const counts = sidebarCounts(notes, context);
    expect(counts.apps).toEqual([
      { target: "code.exe", label: "Code", count: 1 },
      { target: "pinlo-desktop.exe", label: "Pinlo", count: 2 },
    ]);
    expect(counts.notAttached).toBe(1);
  });

  it("filters by an app either way, and Not attached means no app at all", () => {
    const by = (target: string) => filterNotes(notes, { ...NO_FILTER, attached: target }, context).map((n) => n.id);
    expect(by("pinlo-desktop.exe")).toEqual(["a", "b"]);
    expect(by("code.exe")).toEqual(["b"]);
    expect(by(NOT_ATTACHED)).toEqual(["c"]);
  });

  it("groups a note under each app", () => {
    const sections = groupNotes(notes, "attached", context, []);
    expect(sections.map((s) => [s.label, s.notes.map((n) => n.id)])).toEqual([
      ["Code", ["b"]],
      ["Pinlo", ["a", "b"]],
      ["Not attached", ["c"]],
    ]);
  });

  it("without the tags, only the notes' own attachments count", () => {
    const counts = sidebarCounts(notes, { withReminder: context.withReminder, tagsByNote: context.tagsByNote });
    expect(counts.apps).toEqual([{ target: "pinlo-desktop.exe", label: "Pinlo", count: 1 }]);
    expect(counts.notAttached).toBe(2);
  });
});

describe("Attached to without regard to case", () => {
  // Windows does not care how an .exe name is cased: a typed `code.exe` and
  // a detected `Code.exe` are one app.
  const codeTag: Tag = {
    id: "tc",
    name: "coding",
    color: "#C9A27A",
    kind: "app",
    attached_platform: "windows",
    attached_target: "CODE.EXE",
    attached_label: "Code",
  };
  const notes = [note("a", attached("code.exe", "Code")), note("b", attached("Code.exe", "Code")), note("c", attached("code.exe", "Code"))];
  const context: NotesContext = {
    withReminder: new Set(),
    tagsByNote: new Map([["c", ["tc"]]]),
    tagsById: new Map([[codeTag.id, codeTag]]),
  };

  it("counts, filters and groups one app once", () => {
    const counts = sidebarCounts(notes, context);
    expect(counts.apps).toEqual([{ target: "code.exe", label: "Code", count: 3 }]);
    for (const target of ["code.exe", "Code.exe", "CODE.EXE"]) {
      expect(filterNotes(notes, { ...NO_FILTER, attached: target }, context).map((n) => n.id)).toEqual(["a", "b", "c"]);
    }
    expect(filterLabel({ ...NO_FILTER, attached: "Code.exe" }, [], counts.apps)).toBe("Code");
    const sections = groupNotes(notes, "attached", context, []);
    expect(sections.map((s) => [s.label, s.notes.map((n) => n.id)])).toEqual([
      ["Code", ["a", "b", "c"]],
    ]);
  });
});

describe("Archived's one section", () => {
  it("Group: None shows the archive as one Archived section, pinned or not", () => {
    const notes = [note("a", { pinned: true, archived_at: 1 }), note("b", { archived_at: 2 })];
    expect(pageSections(notes, "none", CONTEXT, [], "archived").map((s) => [s.label, ids(s.notes)])).toEqual([
      ["Archived", ["a", "b"]],
    ]);
    expect(pageSections(notes, "color", CONTEXT, [], "archived").map((s) => s.label)).not.toContain("Archived");
  });
});

describe("searchLabel", () => {
  const apps = [{ target: "code.exe", label: "VS Code", count: 1 }];
  it("names where it searched when that is not All notes", () => {
    expect(searchLabel(" milk ", NO_FILTER, TAGS, apps)).toBe("Results for “milk”");
    expect(searchLabel("milk", { ...NO_FILTER, library: "trash" }, TAGS, apps)).toBe("Results for “milk” in Trash");
    expect(searchLabel("milk", { ...NO_FILTER, attached: "code.exe" }, TAGS, apps)).toBe("Results for “milk” in VS Code");
  });
});

describe("emptyState", () => {
  const apps: AppCount[] = [];
  it("says what is empty and offers what undoes it", () => {
    expect(emptyState("milk", NO_FILTER, TAGS, apps)).toEqual({ message: "No notes match “milk”.", action: "search" });
    expect(emptyState("", { ...NO_FILTER, library: "trash" }, TAGS, apps)).toEqual({ message: "Trash is empty.", action: null });
    expect(emptyState("", { ...NO_FILTER, library: "archived" }, TAGS, apps)).toEqual({ message: "No archived notes.", action: null });
    expect(emptyState("", { ...NO_FILTER, library: "pinned" }, TAGS, apps)).toEqual({ message: "No pinned notes.", action: null });
    expect(emptyState("", { ...NO_FILTER, tagId: TAGS[0]!.id }, TAGS, apps)).toEqual({ message: `No notes are tagged #${TAGS[0]!.name}.`, action: "filter" });
    expect(emptyState("", { ...NO_FILTER, color: "#E8C86A" }, TAGS, apps).action).toBe("filter");
    expect(emptyState("", NO_FILTER, TAGS, apps)).toEqual({ message: "No notes yet.", action: "new" });
  });
});

/** Round 3: Your Notes as a management page. */
describe("kind and Tidy up", () => {
  const DAY = 86_400_000;
  const NOW = 400 * DAY;
  const list = [
    note("plain", { body_md: "words", opened_at: NOW - DAY }),
    note("md", { kind: "complex", body_md: "# h", opened_at: NOW - DAY }),
    note("todo", { checklist: [{ id: "c", text: "x", done: false }], opened_at: NOW - DAY }),
    note("pic", { images: [{ id: "i", file: "f.png", width: 1, height: 1 }], opened_at: NOW - DAY }),
    note("blank", { title: "", opened_at: NOW - DAY }),
    note("notitle", { title: "", body_md: "Call mum", opened_at: NOW - DAY }),
    note("stale", { title: "Old idea", body_md: "x", opened_at: NOW - 100 * DAY }),
    note("neveropened", { title: "Never", body_md: "x", opened_at: null, created_at: NOW - 200 * DAY }),
    note("dup1", { title: "Same", body_md: "a", opened_at: NOW - DAY }),
    note("dup2", { title: "same ", body_md: "b", opened_at: NOW - DAY }),
    note("gone", { title: "Same", trashed_at: 1 }),
  ];
  const ctx = (): NotesContext => ({ ...CONTEXT, withReminder: new Set(), now: NOW, sameTitles: sameTitles(list) });
  const only = (patch: Partial<typeof NO_FILTER>) => ids(filterNotes(list, { ...NO_FILTER, ...patch }, ctx()));

  it("tells a note's kind", () => {
    expect(list.slice(0, 4).map(kindOf)).toEqual(["simple", "complex", "checklist", "simple"]);
  });

  it("filters by kind; With pictures is any note with a picture", () => {
    expect(only({ kind: "complex" })).toEqual(["md"]);
    expect(only({ kind: "checklist" })).toEqual(["todo"]);
    expect(only({ kind: "pictures" })).toEqual(["pic"]);
    expect(only({ kind: "simple" })).not.toContain("md");
  });

  it("Tidy up: Untitled, Empty, Unopened 3+ months, Same title (active notes only)", () => {
    expect(only({ tidy: "untitled" })).toEqual(["blank", "notitle"]);
    expect(only({ tidy: "empty" })).toEqual(["blank"]);
    expect(only({ tidy: "stale" })).toEqual(["stale", "neveropened"]);
    expect(only({ tidy: "same" })).toEqual(["dup1", "dup2"]);
  });

  it("counts kind and Tidy up over the active notes", () => {
    const counts = sidebarCounts(list, ctx());
    expect(counts.kinds).toEqual({ simple: 8, complex: 1, checklist: 1, pictures: 1 });
    expect(counts.tidy).toEqual({ untitled: 2, empty: 1, stale: 2, same: 2 });
  });
});

describe("filters combine and show as chips", () => {
  const apps = [{ target: "code.exe", label: "VS Code", count: 1 }];

  it("every narrowing filter is a chip, in a fixed order", () => {
    const filter = { ...NO_FILTER, library: "pinned" as const, kind: "complex" as const, tagId: "t-work", color: "#E8C86A", attached: "code.exe" };
    expect(activeFilters(filter, TAGS, apps).map((chip) => [chip.key, chip.label])).toEqual([
      ["library", "Pinned"],
      ["kind", "Complex"],
      ["tagId", "#work"],
      ["color", "Saffron"],
      ["attached", "VS Code"],
    ]);
    expect(activeFilters(NO_FILTER, TAGS, apps)).toEqual([]);
  });

  it("the toolbar names one filter, or says Filtered for several", () => {
    expect(filterLabel({ ...NO_FILTER, kind: "checklist" }, TAGS, apps)).toBe("Checklists");
    expect(filterLabel({ ...NO_FILTER, tidy: "stale" }, TAGS, apps)).toBe("Unopened 3+ months");
    expect(filterLabel({ ...NO_FILTER, kind: "checklist", tagId: "t-work" }, TAGS, apps)).toBe("Filtered");
  });

  it("kind and Tidy up count as filters", () => {
    expect(isFiltered({ ...NO_FILTER, kind: "simple" })).toBe(true);
    expect(isFiltered({ ...NO_FILTER, tidy: "empty" })).toBe(true);
  });
});

describe("sort direction and next reminder", () => {
  it("each sort has a field and a direction, and flips to its pair", () => {
    expect(sortField("updated_desc")).toBe("updated");
    expect(flipSort("updated_desc")).toBe("updated_asc");
    expect(flipSort("updated_asc")).toBe("updated_desc");
    expect(flipSort("title_asc")).toBe("title_desc");
    expect(flipSort("reminder")).toBe("reminder_desc");
    expect(flipSort("manual")).toBe("manual");
    expect(sortForField("created")).toBe("created_desc");
  });

  it("asks the store for its own sorts, and edited order for a reminder sort", () => {
    expect(querySort("title_desc")).toBe("title_desc");
    expect(querySort("reminder")).toBe("updated_desc");
  });

  it("orders by next reminder on the page: soonest first, notes without one last", () => {
    const due = new Map([["b", 50], ["c", 10]]);
    const list = [note("a"), note("b"), note("c")];
    expect(ids(pageSort(list, "reminder", due))).toEqual(["c", "b", "a"]);
    expect(ids(pageSort(list, "reminder_desc", due))).toEqual(["b", "c", "a"]);
    expect(ids(pageSort(list, "updated_desc", due))).toEqual(["a", "b", "c"]);
  });

  it("remembered sorts read back; anything else is not a sort", () => {
    expect(isPageSort("title_desc")).toBe(true);
    expect(isPageSort("reminder")).toBe(true);
    expect(isPageSort("pinned_then_updated")).toBe(false);
    expect(isPageSort("bogus")).toBe(false);
  });
});

describe("a Complex note's table in the one-line preview", () => {
  it("reads as words, not pipes and dashes", () => {
    expect(
      previewLine(note("a", { kind: "complex", body_md: "| Month | In | Out |\n|---|---:|---:|\n| Aug | 1,200 | 950 |\n\n**Saved:** 680" })),
    ).toBe("Month · In · Out Aug · 1,200 · 950 Saved: 680");
  });
});

/** Searching in Trash looks through the trashed notes. */
describe("trashMatches", () => {
  const trashed = (o: Partial<Note>) => note("t", { trashed_at: 1, ...o });
  it("every word, anywhere in the title, text or checklist, any case", () => {
    const n = trashed({ title: "Old shopping list", body_md: "**Milk** and eggs", checklist: [{ id: "1", text: "Bread rolls", done: false }] });
    expect(trashMatches(n, "shopping")).toBe(true);
    expect(trashMatches(n, "MILK eggs")).toBe(true);
    expect(trashMatches(n, "bread")).toBe(true);
    expect(trashMatches(n, "milk cheese")).toBe(false);
    expect(trashMatches(n, "   ")).toBe(false);
  });
  it("a locked note matches on its title only, as search elsewhere", () => {
    const n = trashed({ title: "Bank", body_md: "PIN 4821", locked: true });
    expect(trashMatches(n, "bank")).toBe(true);
    expect(trashMatches(n, "4821")).toBe(false);
  });
});

describe("a huge note", () => {
  it("previews only the start a row can show", () => {
    const log = Array.from({ length: 200_000 }, (_, i) => `2026-12-11 INFO batch ${i} done`).join("\n");
    const line = previewLine(note("big", { body_md: log }));
    expect(line.startsWith("2026-12-11 INFO batch 0 done 2026-12-11 INFO batch 1 done")).toBe(true);
    expect(line.length).toBeLessThanOrEqual(4000);
  });
});
