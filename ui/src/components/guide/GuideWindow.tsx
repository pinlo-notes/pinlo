import { Fragment, useCallback, useEffect, useRef, useState } from "react";

import example from "../../assets/guide/example.png";
import { platform, type GuideHost, type PinloPlatform } from "../../platform";
import type { Note, NoteId } from "../../types";
import { END, EXAMPLE_DRAG, NOTEPAD, STEPS, type PageNews, type Step } from "./steps";
import { MutedIcon, SoundIcon } from "../overlay/icons";
import { hush, say } from "./voice";

/** How often a step that waits for a new note looks for one. */
const LOOK_EVERY = 500;

const isNotepad = (app: string) => app.toLowerCase() === NOTEPAD;

/**
 * The guide's card, a window of its own (`?guide=1`, `guide.rs`): what to do
 * now, a light that comes on when it is done, and Next. It never moves on by
 * itself, and Quit is always there.
 *
 * Notes the user makes because the guide asked are its practice notes. When it
 * ends, or they quit, it asks whether to keep them. No other note is touched.
 */
export default function GuideWindow() {
  const [host, setHost] = useState<PinloPlatform | null>(null);
  useEffect(() => void platform().then(setHost), []);
  return host?.guide ? <GuideCard host={host} guide={host.guide} /> : null;
}

export function GuideCard({ host, guide }: { host: PinloPlatform; guide: GuideHost }) {
  const [index, setIndex] = useState(0);
  const [done, setDone] = useState(false);
  const [sound, setSound] = useState(false);
  const [practice, setPractice] = useState<Note[]>([]);
  /** Over: the last card, which also asks about the practice notes. */
  const [over, setOver] = useState<"end" | "quit" | null>(null);
  /** What the page shows, on a step that looks around in it. */
  const [page, setPage] = useState<PageNews | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [started] = useState(() => Date.now());
  const card = useRef<HTMLElement>(null);

  const step = STEPS[index] as Step;
  const shown = over ? END.id : step.id;
  const first = practice[0]?.id ?? null;
  const news = page?.step === step.id ? page : null;
  const variant = step.when?.[news?.phase ?? ""];

  // The window is as tall as what it says.
  useEffect(() => {
    const el = card.current;
    if (!el) return;
    const fit = () => void guide.fit(el.offsetHeight + 32).catch(() => undefined);
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(el);
    return () => watch.disconnect();
  }, [guide]);

  // Each step starts here: its place first, then its light in the other windows.
  const latestFirst = useRef<NoteId | null>(null);
  useEffect(() => {
    latestFirst.current = first;
  }, [first]);
  useEffect(() => {
    let live = true;
    void (async () => {
      if (over) {
        await host.exitFocus();
      } else if (step.place === "focus") {
        // Skipped the step that opens it: nothing to do on a closed board.
        await host.enterFocus(null);
      } else {
        await host.exitFocus();
        // The app in front is the whole point of these: nothing is moved.
        await guide.place(step.place);
      }
      // Skipped putting a note on the desktop: the next steps need one there.
      const note = latestFirst.current;
      if (!over && step.id === "desktop" && note && !(await host.getNote(note))?.on_desktop) {
        await host.updateNote({ id: note, on_desktop: true });
      }
      if (live) await guide.tell("step", over ? "" : step.id, latestFirst.current);
    })().catch(() => {
      if (live) setProblem("Something didn’t open. You can skip this step.");
    });
    return () => {
      live = false;
    };
  }, [host, guide, step, over]);

  useEffect(() => {
    let live = true;
    let stop: (() => void) | undefined;
    void guide
      .onMessage((message) => message.kind === "page" && setPage(JSON.parse(message.value) as PageNews))
      .then((off) => (live ? (stop = off) : off()))
      .catch(() => undefined);
    return () => {
      live = false;
      stop?.();
    };
  }, [guide]);

  // What finishes the step.
  useEffect(() => {
    if (over) return;
    const finish = () => setDone(true);
    const how = step.done;
    if (how.by === "read") {
      finish();
      return;
    }
    let live = true;
    const stops: (() => void)[] = [];
    const listen = (subscription: Promise<() => void>) =>
      void subscription.then((stop) => (live ? stops.push(stop) : stop())).catch(() => undefined);

    if (how.by === "page" || how.by === "did") {
      const wanted = how.by === "did" ? how.what : step.id;
      listen(guide.onMessage((message) => message.kind === "did" && message.value === wanted && finish()));
    } else if (how.by === "form-closed") {
      listen(host.onDesktopFormClosed(finish));
    } else if (how.by === "focus-closed") {
      listen(host.onFocusExited(finish));
    } else if (how.by === "notepad") {
      void host.foregroundStatus().then((now) => live && isNotepad(now.identifier) && finish());
      listen(host.onForegroundChanged((now) => isNotepad(now.identifier) && finish()));
    } else if (how.by === "notepad-back") {
      let left = false;
      listen(
        host.onForegroundChanged((now) => {
          if (!isNotepad(now.identifier)) left = true;
          else if (left) finish();
        }),
      );
    }
    if (how.by === "note" || step.makes) {
      const attachedTo = how.by === "note" ? how.attachedTo : undefined;
      const look = async () => {
        const notes = await host.listNotes({ state: "all" });
        if (!live) return;
        // Made since the guide opened: a note that synced in is older.
        const made = notes.filter((n) => n.created_at >= started);
        const mine = attachedTo ? made.filter((n) => n.attached_target?.toLowerCase() === attachedTo) : made;
        if (mine.length === 0) return;
        setPractice((was) => {
          const more = mine.filter((n) => !was.some((w) => w.id === n.id));
          return more.length > 0 ? [...was, ...more] : was;
        });
        if (how.by === "note") finish();
      };
      const timer = window.setInterval(() => void look().catch(() => undefined), LOOK_EVERY);
      stops.push(() => window.clearInterval(timer));
    }
    return () => {
      live = false;
      stops.forEach((stop) => stop());
    };
  }, [host, guide, step, over, started]);

  useEffect(() => {
    if (sound) say(shown);
    else hush();
    return hush;
  }, [sound, shown]);

  const next = () => {
    setProblem(null);
    setDone(false);
    if (index + 1 < STEPS.length) setIndex(index + 1);
    else setOver("end");
  };
  const close = useCallback(() => {
    hush();
    void guide.close();
  }, [guide]);
  const quit = () => (practice.length > 0 ? setOver("quit") : close());
  const tidy = async () => {
    try {
      for (const note of practice) await host.trashNote(note.id);
      close();
    } catch {
      setProblem("Pinlo couldn’t move them. They’re still in Your Notes.");
    }
  };
  const openNotepad = () => void guide.openNotepad().catch(() => setProblem("Notepad didn’t open. You can skip this step."));

  const count = practice.length === 1 ? "1 practice note" : `${practice.length} practice notes`;
  const title = over === "quit" ? "Before you go" : over ? END.title : (variant?.title ?? step.title);

  return (
    <main ref={card} className="pinlo-guide" aria-label="Pinlo guide">
      <header className="pinlo-guide-head" data-tauri-drag-region>
        <span data-tauri-drag-region>{over ? "The guide" : step.part}</span>
        {!over && (
          <span data-tauri-drag-region className="pinlo-guide-count">
            {index + 1} of {STEPS.length}
          </span>
        )}
      </header>
      <div aria-live="polite">
        <h1>{title}</h1>
        {over !== "quit" && <p>{over ? END.text : (variant?.text ?? step.text)}</p>}
        {over && practice.length > 0 && <p>You made {count} with the guide. Keep {practice.length === 1 ? "it" : "them"}, or move {practice.length === 1 ? "it" : "them"} to the trash?</p>}
        {problem && <p role="alert">{problem}</p>}
      </div>

      {!over && step.ways && (
        <dl className="pinlo-guide-ways" aria-label="Getting around">
          {step.ways.map(([how, what]) => (
            <Fragment key={how}>
              <dt>{how}</dt>
              <dd>{what}</dd>
            </Fragment>
          ))}
        </dl>
      )}
      {!over && news && news.of > 0 && (
        <p className="pinlo-guide-seen">
          {news.seen} of {news.of} looked at
        </p>
      )}

      {!over && step.help === "picture" && (
        <div className="pinlo-guide-help">
          <img
            src={example}
            alt="A cat asleep on a sticky note"
            width={84}
            height={63}
            draggable={!done}
            onDragStart={(event) => {
              event.dataTransfer.clearData();
              event.dataTransfer.setData(EXAMPLE_DRAG, "1");
              event.dataTransfer.effectAllowed = "copy";
            }}
          />
          <button type="button" disabled={done} onClick={() => void guide.tell("ask", "picture")}>
            {done ? "Added" : "Add this picture"}
          </button>
        </div>
      )}
      {!over && step.help === "notepad" && (
        <div className="pinlo-guide-help">
          <button type="button" disabled={done} onClick={openNotepad}>
            {done ? "Notepad is open" : "Open Notepad"}
          </button>
        </div>
      )}

      <footer>
        {over ? (
          practice.length > 0 ? (
            <>
              <button type="button" onClick={() => void tidy()}>
                Move to trash
              </button>
              <button type="button" className="is-main" onClick={close}>
                Keep {practice.length === 1 ? "it" : "them"}
              </button>
            </>
          ) : (
            <button type="button" className="is-main" onClick={close}>
              Close
            </button>
          )
        ) : (
          <>
            <button type="button" onClick={quit}>
              Quit
            </button>
            <button
              type="button"
              className="is-icon"
              // Named for what it is, pressed for whether it is on.
              aria-label="Voice"
              aria-pressed={sound}
              onClick={() => setSound((on) => !on)}
              title={sound ? "Mute the voice" : "Read each step aloud"}
            >
              {sound ? <SoundIcon /> : <MutedIcon />}
            </button>
            <span className="pinlo-guide-gap" />
            <button type="button" className={done ? "is-main" : undefined} onClick={next}>
              {done ? (step.id === "welcome" ? "Start" : "Next") : "Skip step"}
            </button>
          </>
        )}
      </footer>
    </main>
  );
}
