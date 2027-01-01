/**
 * The guide's "try everything here" boxes: what each control on screen does,
 * shown beside it while the mouse is over it (`GuideLight.tsx`). Only a step
 * that says "hold the mouse over anything" has them, and only what is on
 * screen counts.
 */
export interface Tip {
  name: string;
  text: string;
  /** The control. Where there are many alike (the notes), the one under the mouse. */
  at: (hit?: Element | null) => Element | null | undefined;
  /**
   * A click here would end the step early (the note gone to the trash, the
   * board closed), so the guide holds it back and the box says so.
   */
  hold?: true;
}

const one = (selector: string) => () => document.querySelector(selector);
const any = (selector: string) => (hit?: Element | null) => hit?.closest(selector) ?? document.querySelector(selector);
const words = (element: Element) => (element.getAttribute("aria-label") ?? element.textContent ?? "").trim();
/** The first button in `within` whose name starts with `name`. */
export const button = (within: string, name: string) => () =>
  [...document.querySelectorAll(`${within} button`)].find((element) => words(element).startsWith(name));

const DIALOG = '[role="dialog"]';
const DOCK = 'nav[aria-label="Note actions"]';
const PAPER = "[data-note-paper]";
const TOOLS = `${PAPER} [role="toolbar"][aria-label="Formatting"]`;
const SIDE = 'aside[aria-label="Note settings"]';
const HELD = " Paused here, as the guide still needs this note.";

/** A note opened to read: its quick actions. */
const VIEW: readonly Tip[] = [
  { name: "Edit", text: "Opens the note for changes. Or press E.", at: button(DOCK, "Edit") },
  { name: "Pin", text: "Keeps the note at the front of your lists. Or press P.", at: () => button(DOCK, "Pin")() ?? button(DOCK, "Unpin")() },
  { name: "Remind me", text: "Brings the note back to you later: in an hour, tomorrow, or when you choose.", at: button(DOCK, "Remind") },
  { name: "Paper colour", text: "Changes the note’s paper. There are nine.", at: button(DOCK, "Paper colour") },
  { name: "Export", text: "Saves a copy for Obsidian, Notion, Word and others.", at: button(DOCK, "Export") },
  { name: "Archive", text: `Puts the note away without deleting it. Or press A.${HELD}`, at: button(DOCK, "Archive"), hold: true },
  { name: "Move to trash", text: `Or press Delete. You can restore it from Your Notes.${HELD}`, at: button(DOCK, "Move to trash"), hold: true },
  { name: "Checklist", text: "Tick things off right here. There’s no need to edit.", at: one(`${DIALOG} section[aria-label="Checklist"]`) },
  { name: "Previous note", text: "Goes to the note before this one. Or press ←.", at: one('button[aria-label^="Previous note"]') },
  { name: "Next note", text: "Goes to the note after this one. Or press →.", at: one('button[aria-label^="Next note"]') },
];

const SWITCH: Tip = {
  name: "Simple or Complex",
  text: "Simple is text and a checklist. Complex adds headings, lists and links. Switch whenever you like: your words come along.",
  at: one(`${DIALOG} [role="radiogroup"][aria-label="Note kind"]`),
};
const EMOJI: Tip = { name: "Emoji", text: "Shows on the note’s card, and on its square on the desktop.", at: one(`${PAPER} input[aria-label="Note emoji"]`) };
const TITLE: Tip = { name: "Title", text: "What the note is called. You can leave it empty.", at: one(`${PAPER} input[aria-label="Note title"]`) };
const PICTURES: Tip = { name: "Pictures", text: "Choose one here, or paste or drop it anywhere on the note.", at: one(`${PAPER} button[aria-label="Add image"]`) };

/** The Simple form, the note alone. */
const SIMPLE: readonly Tip[] = [
  SWITCH,
  EMOJI,
  TITLE,
  PICTURES,
  { name: "Text", text: "Write anything. It saves as you type.", at: one(`${PAPER} textarea[aria-label="Note body"]`) },
  { name: "Checklist", text: "Add things to do, tick them off, or move them up and down.", at: one(`${PAPER} [data-checklist-field]`) },
];

const tool = (name: string, label: string, text: string): Tip => ({ name, text, at: one(`${TOOLS} button[aria-label^="${label}"]`) });

/** The Complex form, the note alone. */
const COMPLEX: readonly Tip[] = [
  SWITCH,
  EMOJI,
  TITLE,
  tool("Bold", "Bold", "Makes the words you select bold. Ctrl+B."),
  tool("Italic", "Italic", "Makes the words you select italic. Ctrl+I."),
  tool("Big heading", "Heading 1", "Turns the line into a big heading."),
  tool("Small heading", "Heading 2", "Turns the line into a smaller heading."),
  tool("Bulleted list", "Bulleted", "Starts the line with a dot."),
  tool("Numbered list", "Numbered", "Counts the lines for you."),
  tool("Checklist item", "Checklist item", "Gives the line a box to tick."),
  tool("Link", "Link", "Turns the words you select into a web link. Ctrl+K."),
  tool("Code", "Code", "Sets the words you select as code."),
  {
    name: "Rich text or Markdown",
    text: "Rich text shows the note as it will look. Markdown shows the plain text behind it.",
    at: one(`${PAPER} [role="radiogroup"][aria-label="Editor view"]`),
  },
  PICTURES,
  { name: "Text", text: "Write anything. It saves as you type.", at: () => document.querySelector(`${PAPER} .cm-editor`) ?? document.querySelector(`${PAPER} textarea[aria-label="Markdown source"]`) },
];

const around = (selector: string) => () => document.querySelector(selector)?.parentElement;
const ON_DESKTOP: Tip = {
  name: "Show on desktop",
  text: "Puts the note on your desktop as a small square.",
  at: around(`${DIALOG} [role="switch"][aria-label="Show on desktop"]`),
};
const COLOURS: Tip = { name: "Paper colour", text: "Changes the note’s paper.", at: one(`${DIALOG} [role="radiogroup"][aria-label="Paper"]`) };
const TAGS: Tip = { name: "Tags", text: "Group notes by a word. A tag can also keep its notes with an app.", at: one(`${DIALOG} .pinlo-side-tags`) };
const PUT_AWAY: readonly Tip[] = [
  { name: "Archive", text: `Puts the note away without deleting it.${HELD}`, at: button(DIALOG, "Archive"), hold: true },
  { name: "Move to trash", text: `You can restore it from Your Notes.${HELD}`, at: button(DIALOG, "Move to trash"), hold: true },
];

/** Round the Simple form: what the note can do besides hold words. */
const SIMPLE_EXTRAS: readonly Tip[] = [
  ON_DESKTOP,
  { name: "Remind me", text: "Brings the note back to you at a time you choose.", at: () => button("[data-simple-strip]", "Remind")() },
  TAGS,
  COLOURS,
  ...PUT_AWAY,
];

/** The same for the Complex form, whose side column has more. */
const COMPLEX_EXTRAS: readonly Tip[] = [
  COLOURS,
  { name: "Opacity", text: "How see-through the note is on your desktop.", at: around(`${SIDE} input[aria-label="Opacity"]`) },
  { name: "Reminder", text: "Brings the note back to you at a time you choose, once or again and again.", at: () => button(SIDE, "Add reminder")() ?? around(`${SIDE} button[aria-label="Remove reminder"]`)() },
  ON_DESKTOP,
  { name: "Lock with PIN", text: "Hides what the note says until you enter your PIN. You set the PIN in Settings.", at: around(`${SIDE} [role="switch"][aria-label="Lock with PIN"]`) },
  // Settings would close the note in the middle of the step.
  { name: "Set a PIN", text: "Opens Settings, where you choose a PIN. Paused here, as Settings comes later in the guide.", at: button(SIDE, "Settings"), hold: true },
  { name: "Export", text: "Saves a copy for Obsidian, Notion, Word and others. Choose which, then Export.", at: around(`${SIDE} select[aria-label="Export format"]`) },
  TAGS,
  ...PUT_AWAY,
];

const NOTES_SIDE = 'aside[aria-label="Your Notes filters"]';
const BAR = '[role="toolbar"][aria-label="Notes toolbar"]';
const library = (name: string, text: string): Tip => ({ name, text, at: button(`${NOTES_SIDE} nav`, name) });
const group = (label: string) => one(`${NOTES_SIDE} [role="group"][aria-label="${label}"]`);
const layout = (name: string, text: string): Tip => ({ name, text, at: one(`${BAR} [role="radio"][aria-label="${name}"]`) });

/** Your Notes, all of it. */
const NOTES: readonly Tip[] = [
  { name: "Search", text: "Finds words in titles, text, checklists and tags. Press / to jump here.", at: around('input[aria-label="Search notes"]') },
  { name: "New note", text: "Starts a note from here. Or press N.", at: () => button(NOTES_SIDE, "New note")() ?? button("header", "New note")() },
  { name: "Simple or Complex", text: "Choose which kind of note to start.", at: one(`${NOTES_SIDE} button[aria-label="New note options"]`) },
  library("All notes", "Every note except what you archived or trashed."),
  library("Pinned", "The notes you pinned. Drag a note here to pin it."),
  library("Reminders", "Notes with a reminder still to come."),
  library("On the desktop", "Notes that show on your desktop. The eye hides or shows them all."),
  library("Archived", "Notes you put away. Drag one here to archive it."),
  library("Trash", "Deleted notes. You can restore them from here."),
  { name: "Kind", text: "Shows only one kind of note.", at: group("Kind") },
  { name: "Tidy up", text: "Finds notes you may not need: empty, untitled, or not opened for months.", at: group("Tidy up") },
  { name: "Apps and colours", text: "Shows the notes that stay with one app, or on one paper.", at: () => group("Apps · Colours")() ?? group("Colours")() },
  { name: "Tags", text: "Shows one tag’s notes. + makes a tag, and the sliders manage them.", at: group("Tags") },
  { name: "Views and filters", text: "Shows some of your notes: pinned, archived, one tag and more.", at: one("[data-notes-chips]") },
  { name: "Sort", text: "Chooses what the notes are ordered by.", at: one(`${BAR} select[aria-label="Sort"]`) },
  { name: "Order", text: "Turns the order round.", at: one(`${BAR} button[aria-label^="Order:"]`) },
  { name: "Group", text: "Puts the notes under headings.", at: one(`${BAR} select[aria-label="Group"]`) },
  layout("Cards", "Notes as papers, side by side."),
  layout("Stack", "Notes as papers, one pile for each group."),
  layout("Compact", "Smaller notes, so more fit."),
  layout("List", "One line for each note."),
  { name: "Select", text: "Tick several notes to change them together.", at: any("[data-note-id] [data-tick]") },
  { name: "A note", text: "Click to open it. Open its context menu for everything else.", at: any("[data-note-id]") },
];

const FOCUS = '[role="toolbar"][aria-label="Focus mode"]';

/** The Focused board. */
const BOARD: readonly Tip[] = [
  { name: "Places", text: "Chooses whose notes are on the board: your desktop’s, or one app’s.", at: one(`${FOCUS} button[aria-label^="Place:"]`) },
  { name: "New note", text: "Adds a note to this board.", at: one(`${FOCUS} button[aria-label^="New note"]`) },
  { name: "Search", text: "Finds a note, or makes one: type a title and press Enter. Press / to jump here.", at: one(`${FOCUS} .focus-bar-field`) },
  { name: "Filter", text: "Shows several apps together, or only some tags or reminders.", at: one(`${FOCUS} button[aria-label="Filter notes"]`) },
  { name: "Tidy", text: "Lines the notes up in columns. Click it again to put them back.", at: one(`${FOCUS} button[aria-label^="Tidy"]`) },
  { name: "Zoom", text: "− and + change the size, and Fit shows every note at once. On a trackpad, pinch. To move the board, scroll with two fingers, or hold Space and drag.", at: one('[role="group"][aria-label="Board view"]') },
  { name: "Hide notes", text: "Leaves Focus mode and puts your desktop notes away. Paused here: it’s the next step.", at: one(".focus-bar-hide"), hold: true },
  { name: "Focus is on", text: "Says which board this is. Its × leaves Focus mode. Paused here: it’s the next step.", at: one("[data-focus-indicator]"), hold: true },
  { name: "Resize", text: "Drag the corner to make the note bigger or smaller.", at: any('[data-board-card] button[aria-label^="Resize"]') },
  { name: "A note", text: "Drag it anywhere on the board. Click it to read or change it.", at: any("[data-board-card]") },
  { name: "Zoom", text: "How close you are. Reset goes back to normal size.", at: one('[role="group"][aria-label="Board view"]') },
  { name: "More below", text: "Goes down to the notes you can’t see yet.", at: one("[data-more-below]") },
];

const RECENT = 'section[aria-label="Recent notes"]';
const CARD = "article:has([data-card-open])";
const NEXT = " Paused here: Your Notes is the next step.";

/** A note's card on Home, in `within`. */
const cards = (within: string): readonly Tip[] => [
  { name: "A note", text: "Click to open it. Open its context menu for everything else.", at: any(`${within} ${CARD}`) },
  { name: "Pin", text: "Keeps the note at the front.", at: any(`${within} ${CARD} button[aria-pressed]`) },
  { name: "Archive", text: `Puts the note away without deleting it.${HELD}`, at: any(`${within} ${CARD} button[aria-label^="Archive "]`), hold: true },
  { name: "Move to trash", text: `You can restore it from Your Notes.${HELD}`, at: any(`${within} ${CARD} button[aria-label$=" to trash"]`), hold: true },
];

/** Home as it opens. */
const HOME: readonly Tip[] = [
  { name: "Write a note", text: "Write here at any time. Ctrl+Enter saves it, and Shift+Enter opens it with everything a note can do.", at: one('section[aria-label="New note"]') },
  { name: "New note defaults", text: "Chooses the paper and typeface new notes start with.", at: one('button[aria-label="New note defaults"]') },
  { name: "Recent notes", text: "The notes you used last. Scroll down, or click here, for the rest of Home.", at: one(RECENT) },
  { name: "More of Home", text: "Opens the rest of Home: reminders, checklists, your week and more.", at: one('button[aria-label="Expand Home"]') },
  ...cards(RECENT),
];

const MORE = ".pinlo-expanded-panel";
const part = (name: string, id: string, text: string): Tip => ({ name, text, at: one(`${MORE} section[aria-labelledby="home-${id}"]`) });

/** The rest of Home, opened. */
const HOME_MORE: readonly Tip[] = [
  { name: "Back to composer", text: "Closes this and goes back to writing.", at: () => [...document.querySelectorAll("button")].find((b) => words(b) === "Back to composer") },
  { name: "Search", text: "Finds any note by its words. Or press Ctrl+F.", at: around(`${MORE} input[aria-label="Search your notes"]`) },
  part("Recent notes", "recent", "The notes you used last."),
  { name: "See all notes", text: `Opens Your Notes.${NEXT}`, at: one(`${MORE} button[aria-label="See all notes"]`), hold: true },
  ...cards(MORE),
  part("Upcoming Reminders", "reminders", "What rings in the next seven days. Snooze or change one right here."),
  { name: "See all reminders", text: `Opens every reminder in Your Notes.${NEXT}`, at: one(`${MORE} button[aria-label="See all reminders"]`), hold: true },
  part("Open checklist items", "checklists", "Everything still to do, from all your notes. Tick it off here."),
  part("This week", "week", "Your week at a glance. Click a day to see its reminders."),
  part("On the desktop", "desktop", "The notes on your desktop. Hold the mouse over one to take it off or show it as a card."),
  part("Writing streak", "streak", "The days you wrote something. The stronger the colour, the more you wrote."),
  part("Rediscover", "rediscover", "A note you haven’t opened for a while, to read again or put away."),
];

/** A row of a Settings card, by how it starts. */
const row = (name: string, section: string, text: string, starts = name): Tip => ({
  name,
  text,
  at: () => [...document.querySelectorAll(`#settings-${section} [data-rule], #settings-${section} [data-settings-row]`)].find((element) => (element.textContent ?? "").trim().startsWith(starts)),
});
/** All of a Settings section: what is under the mouse where no row says more. */
const section = (name: string, id: string, text: string): Tip => ({ name, text, at: one(`#settings-${id}`) });

/** Settings, all of it. */
const SETTINGS: readonly Tip[] = [
  { name: "On this page", text: "Jumps to each part of Settings.", at: one("[data-settings-index] nav") },
  { name: "Saved for you", text: "Settings change as you click. There’s nothing to save.", at: one("[data-settings-status]") },
  row("Theme", "appearance", "Light, dark, or the same as your computer. Your notes and the Drawer follow it."),
  row("Typeface", "appearance", "The letters Pinlo and your notes are set in."),
  row("Shortcut hints", "appearance", "Shows the keys you can press, in a corner of what you’re using."),
  section("Tags & apps", "tags", "Make tags here. A tag can keep its notes with an app, so they show only while that app is in front."),
  row("Default alert", "reminders", "Whether a new reminder rings with a sound, or only shows a notification."),
  section("Reminder sounds", "reminders", "Choose the sound a reminder makes, and play it to hear it."),
  row("Snooze length", "reminders", "How long Snooze waits before it rings again."),
  section("Folder sync", "sync", "Keeps your notes the same on your computers, through a folder you choose, such as OneDrive or Dropbox."),
  row("Export everything", "export", "Saves all your notes as files other apps can open."),
  row("Import a file", "export", "Brings in notes from a file."),
  section("Export & import", "export", "Takes your notes out of Pinlo, or brings them in."),
  row("Back up daily", "backup", "Keeps a copy of all your notes each day, in the folder you choose."),
  section("Backup", "backup", "Make a copy now, or go back to an earlier one."),
  section("PIN lock", "pin", "Set a PIN, then lock any note you want to keep private."),
  row("Start Pinlo with your computer", "floating", "Opens Pinlo quietly when you sign in, so reminders ring and desktop notes show."),
  row("Focus mode on every screen", "floating", "Covers all your screens in Focus mode, or only the one you’re on."),
  row("Keyboard shortcuts", "floating", "Keys that work from any app."),
  section("Floating notes", "floating", "How notes behave on your desktop and over other apps."),
  { ...row("Take the guide", "about", "Starts this guide again, whenever you like. Paused here, as you’re in it now."), hold: true },
  row("Check for new versions", "about", "Looks for a newer Pinlo once a day. Nothing from your notes is sent."),
  section("About", "about", "Which Pinlo this is, and where to get help."),
];

export const TIPS = { view: VIEW, simple: SIMPLE, complex: COMPLEX, simpleExtras: SIMPLE_EXTRAS, complexExtras: COMPLEX_EXTRAS, home: HOME, homeMore: HOME_MORE, notes: NOTES, settings: SETTINGS, board: BOARD } as const;

/** The tip under `hit`: the smallest control that holds it. */
export function tipAt(tips: readonly Tip[], hit: Element | null): { tip: Tip; element: Element } | null {
  let best: { tip: Tip; element: Element } | null = null;
  if (!hit) return best;
  for (const tip of tips) {
    const element = tip.at(hit);
    if (element?.contains(hit) && (!best || best.element.contains(element))) best = { tip, element };
  }
  return best;
}
