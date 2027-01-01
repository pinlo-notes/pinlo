/**
 * The guide's steps, in order: a short route through Pinlo that the user walks
 * themselves. Each says one thing to do; nothing is ever done for them, and
 * nothing moves on until they press Next.
 *
 * Who notices that a step is done:
 *  - `page`: the window the step happens in looks at its own controls
 *    (`GuideLight.tsx`);
 *  - `did`: Pinlo says so, for what no page can see (`guide::did` in Rust);
 *  - `note`: a new note turned up, in Notepad or anywhere;
 *  - `notepad` / `notepad-back`: the app in front;
 *  - `form-closed` / `focus-closed`: that window went away;
 *  - `read`: there is nothing to do but look.
 */
export type Done =
  | { by: "page" }
  | { by: "did"; what: string }
  | { by: "note"; attachedTo?: string }
  | { by: "notepad" | "notepad-back" | "form-closed" | "focus-closed" | "read" };

/** Where the step happens: Pinlo's window, the desktop, the desktop with the Drawer shown, or the Focused board. */
export type Place = "app" | "desktop" | "drawer" | "focus";

/**
 * What Pinlo's window shows of a note: read, or one of its two forms. `here`:
 * no note, but the part of the page the step leads to. Empty for neither.
 */
export type Phase = "" | "view" | "simple" | "complex" | "here";

/** What the page tells the card as the user looks around (`GuideLight.tsx`). */
export interface PageNews {
  step: string;
  phase: Phase;
  /** Boxes read, of those there are to read. */
  seen: number;
  of: number;
}

export interface Step {
  id: string;
  /** The part of Pinlo it is about, over the title. */
  part: string;
  title: string;
  text: string;
  /** What it says instead once the page is there: a note opened to read (`view`), its form, or the page (`here`). */
  when?: Partial<Record<Phase, { title?: string; text: string }>>;
  place: Place;
  done: Done;
  /** Keys and mouse moves with nothing on screen to point at, listed on the card. */
  ways?: readonly (readonly [how: string, what: string])[];
  /** The step invites making notes, so what is made here is a practice note too. */
  makes?: true;
  /** A button on the card that does what the user can't be asked to find. */
  help?: "picture" | "notepad";
}

/** Notepad's program, as Pinlo names apps. */
export const NOTEPAD = "notepad.exe";

/** What the example picture carries while it is dragged from the card to the note. */
export const EXAMPLE_DRAG = "application/x-pinlo-example";

export const STEPS: readonly Step[] = [
  {
    id: "welcome",
    part: "Welcome",
    title: "Welcome to Pinlo",
    text: "Try the main things yourself, one small step at a time. It takes five to ten minutes, and you can quit whenever you like.",
    place: "app",
    done: { by: "read" },
  },

  {
    id: "write",
    part: "Home",
    title: "Write a note",
    text: "Click the note and give it a title. “Saturday” will do.",
    place: "app",
    done: { by: "page" },
  },
  {
    id: "body",
    part: "Home",
    title: "Write something in it",
    text: "Press Enter to move down, then type anything. Lines that start with “- ” become a checklist.",
    place: "app",
    done: { by: "page" },
  },
  {
    id: "save",
    part: "Home",
    title: "Save it",
    text: "Press Ctrl+Enter.",
    place: "app",
    done: { by: "note" },
  },
  {
    id: "open",
    part: "Home",
    title: "Open your note",
    text: "It’s waiting at the bottom of Home. Click it.",
    when: {
      view: { title: "Your note’s quick actions", text: "Hold the mouse over each one to see what it does. Try any you like." },
    },
    place: "app",
    done: { by: "page" },
  },
  {
    id: "edit",
    part: "Home",
    title: "Change it",
    text: "Click Edit, or press E.",
    place: "app",
    done: { by: "page" },
  },
  {
    id: "simple",
    part: "Home",
    title: "Simple: words and a checklist",
    text: "Hold the mouse over each part to see what it’s for, and click in to try it.",
    place: "app",
    done: { by: "page" },
  },
  {
    id: "complex",
    part: "Home",
    title: "Complex: room for more",
    text: "Click Complex at the top of the note.",
    when: {
      complex: { text: "Hold the mouse over each tool, and click to try it. Then stay here or go back to Simple: the guide follows you." },
    },
    place: "app",
    done: { by: "page" },
  },
  {
    id: "emoji",
    part: "Home",
    title: "Give it an emoji",
    text: "Click the face before the title and pick one. Its square on the desktop shows it too.",
    place: "app",
    done: { by: "page" },
  },
  {
    id: "picture",
    part: "Home",
    title: "Add a picture",
    text: "Drag this one onto your note, or click Add this picture. You can drop or paste your own, too.",
    place: "app",
    done: { by: "page" },
    help: "picture",
  },
  {
    id: "desktop-on",
    part: "Home",
    title: "Put it on your desktop",
    text: "Switch on Show on desktop. Then hold the mouse over the rest, in the lit parts, to see what it does.",
    place: "app",
    done: { by: "page" },
  },
  {
    id: "finish",
    part: "Home",
    title: "That’s it, saved",
    text: "Pinlo saves as you type. Click Done, or press Esc.",
    place: "app",
    done: { by: "page" },
  },

  {
    id: "home",
    part: "Home",
    title: "Try everything here",
    text: "Hold the mouse over anything to see what it does. Then scroll down: there’s more of Home below.",
    when: {
      here: {
        title: "The rest of Home",
        text: "Your reminders, checklists, week and streak. Scroll down for more. Back to composer, at the top, closes it.",
      },
    },
    place: "app",
    done: { by: "page" },
    makes: true,
  },

  {
    id: "notes",
    part: "Your Notes",
    title: "See all your notes",
    text: "Click Your Notes at the top. Every note lives there.",
    place: "app",
    done: { by: "page" },
  },
  {
    id: "find",
    part: "Your Notes",
    title: "Try everything here",
    text: "Hold the mouse over anything to see what it does, and click to try it. To find a note, press / and type a word from it.",
    place: "app",
    done: { by: "page" },
    makes: true,
  },

  {
    id: "settings",
    part: "Settings",
    title: "Make it yours",
    text: "Click Settings at the top.",
    when: {
      here: {
        title: "Try everything here",
        text: "Hold the mouse over anything to see what it does, and click to try it. Scroll down for reminders, backups, a PIN lock and more.",
      },
    },
    place: "app",
    done: { by: "page" },
  },

  {
    id: "desktop",
    part: "Your desktop",
    title: "Your notes, on the desktop",
    text: "Your note is a small square now. Hold the mouse over it to peek inside.",
    place: "desktop",
    done: { by: "read" },
  },
  {
    id: "move",
    part: "Your desktop",
    title: "Move it",
    text: "Drag the square wherever you want it.",
    place: "desktop",
    done: { by: "did", what: "moved" },
  },
  {
    id: "peek",
    part: "Your desktop",
    title: "Open it from here",
    text: "Click the square to open your note, then press Esc to close it.",
    place: "desktop",
    done: { by: "form-closed" },
  },

  {
    id: "notepad",
    part: "Notes in apps",
    title: "Notes can live in an app",
    text: "Let’s try it with Notepad. Open it, and keep it in front.",
    place: "desktop",
    done: { by: "notepad" },
    help: "notepad",
  },
  {
    id: "attach",
    part: "Notes in apps",
    title: "Leave a note in Notepad",
    text: "With Notepad in front, hold the mouse over the Drawer’s tab at the top of the screen and click +. Write something, then press Ctrl+Enter.",
    place: "drawer",
    done: { by: "note", attachedTo: NOTEPAD },
  },
  {
    id: "switch",
    part: "Notes in apps",
    title: "It stays with Notepad",
    text: "Minimise Notepad and its note goes too. Bring Notepad back from the taskbar, and so does the note.",
    place: "desktop",
    done: { by: "notepad-back" },
  },

  {
    id: "focus",
    part: "Notes in Focus",
    title: "Focus mode",
    text: "See an app’s notes on one big board. Hold the mouse over the Drawer’s tab and click Focus mode.",
    place: "drawer",
    done: { by: "did", what: "focus" },
  },
  {
    id: "board",
    part: "Notes in Focus",
    title: "Try everything here",
    text: "Drag a note across the board, or click one to open it. Hold the mouse over anything to see what it does.",
    place: "focus",
    done: { by: "page" },
    ways: [
      ["Ctrl + wheel", "zoom in and out"],
      ["Wheel", "move up and down"],
      ["Shift + wheel", "move sideways"],
      ["Press the wheel and drag", "move any way"],
      ["Ctrl + 0", "back to normal size"],
    ],
    makes: true,
  },
  {
    id: "leave",
    part: "Notes in Focus",
    title: "Leave Focus mode",
    text: "Click an empty spot on the board. Hide notes, on the bar, leaves too and puts your desktop notes away.",
    place: "focus",
    done: { by: "focus-closed" },
  },
];

/** The card after the last step. */
export const END = {
  id: "end",
  title: "Your turn",
  text: "That’s Pinlo. You can take this guide again from Settings, under About.",
} as const;
