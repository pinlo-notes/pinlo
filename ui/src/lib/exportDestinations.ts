import type { ExportFormat, ExportGrouping } from "../types";

/**
 * Export by destination (the maintainer's layout A): where a
 * note can go, what each gives you, and what to do next in that app. The
 * same list is shown wherever export lives: Settings → Export everything,
 * Your Notes' bulk Export, a note's right-click Export…, the open note's
 * Export, and the edit form's side panel.
 */
export interface Destination {
  format: ExportFormat;
  name: string;
  /** What you get, for many notes and for one. */
  many: string;
  one: string;
  /** What to do next in that app, after an export. */
  next: string;
  /** The same, after an export of all notes in one file, where it reads differently. */
  nextOne?: string;
  /** The tile: a letter in the app's own colours. */
  letter: string;
  tile: string;
  ink: string;
}

export const DESTINATIONS: readonly Destination[] = [
  {
    format: "obsidian",
    name: "Obsidian",
    many: "Notes and pictures, ready for your vault",
    one: "A note and its pictures",
    next: "Open the folder as a vault in Obsidian, or move the notes into yours.",
    nextOne: "Open the folder as a vault in Obsidian, or move the file into yours.",
    letter: "O",
    tile: "#3b2f4a",
    ink: "#c7b4f0",
  },
  {
    format: "notion",
    name: "Notion",
    many: "One .zip to import in Notion",
    one: "A .zip to import",
    next: "In Notion, go to Settings → Import and choose the .zip, or type /zip on a page.",
    letter: "N",
    tile: "#e8e2d6",
    ink: "#191416",
  },
  {
    format: "word",
    name: "Microsoft Word",
    many: "Styled Word documents",
    one: "A Word document",
    next: "Open any of them in Word.",
    nextOne: "Open it in Word.",
    letter: "W",
    tile: "#22406e",
    ink: "#cfe0ff",
  },
  {
    format: "google_docs",
    name: "Google Docs",
    many: "Word documents to upload to Google Drive",
    one: "A Word document for Google Drive",
    next: "Upload them to Google Drive, then open each with Google Docs.",
    nextOne: "Upload it to Google Drive, then open it with Google Docs.",
    letter: "G",
    tile: "#27466a",
    ink: "#bcd6ff",
  },
];

/** Pinlo's own formats, a click away under "Other formats" (trust rule 1). */
export const OTHER_FORMATS: readonly { format: ExportFormat; label: string }[] = [
  { format: "markdown", label: "Markdown" },
  { format: "json", label: "JSON" },
  { format: "pdf", label: "PDF" },
];

const EXTENSIONS: Record<ExportFormat, string> = {
  markdown: "md",
  json: "json",
  pdf: "pdf",
  obsidian: "md",
  notion: "zip",
  word: "docx",
  google_docs: "docx",
};

/** The name a save dialog suggests for one note: its title, as the shell names destination files. */
export function saveName(title: string, format: ExportFormat): string {
  const kept = [...title].map((c) => (c.charCodeAt(0) < 32 || '<>:"/\\|?*'.includes(c) ? " " : c)).join("");
  const name = kept.replace(/\s+/g, " ").trim().replace(/[. ]+$/, "");
  return `${name || "Untitled"}.${EXTENSIONS[format]}`;
}

/**
 * The formats Export everything can split per tag or put in one file: Word and Google Docs,
 *  Obsidian and Notion, PDF. The core keeps the same list
 * (`ExportFormat::takes_grouping` in `core/src/export.rs`).
 */
export const GROUPABLE: ReadonlySet<ExportFormat> = new Set<ExportFormat>([
  "obsidian",
  "notion",
  "word",
  "google_docs",
  "pdf",
]);

export function takesGrouping(format: ExportFormat): boolean {
  return GROUPABLE.has(format);
}

/** The grouping choices, as the Export card shows them. */
export const GROUPINGS: readonly { grouping: ExportGrouping; label: string }[] = [
  { grouping: "per_note", label: "One file per note" },
  { grouping: "per_tag", label: "One file per tag" },
  { grouping: "one_file", label: "All notes in one file" },
];

export function destinationOf(format: ExportFormat): Destination | undefined {
  return DESTINATIONS.find((destination) => destination.format === format);
}

/** "Obsidian", "Markdown"…: what a format is called on a button. */
export function formatName(format: ExportFormat): string {
  return destinationOf(format)?.name ?? OTHER_FORMATS.find((entry) => entry.format === format)?.label ?? format;
}
