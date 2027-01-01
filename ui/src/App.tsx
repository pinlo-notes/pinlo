import { useEffect, useRef, useState } from "react";

import AppNotices from "./components/AppNotices";
import Home from "./components/Home";
import HomeGround from "./components/HomeGround";
import PageBoundary from "./components/PageBoundary";
import Settings from "./components/settings/Settings";
import TabBar from "./components/TabBar";
import TitleBar from "./components/TitleBar";
import YourNotesView from "./components/YourNotesView";
import ExpandedHome from "./components/home/ExpandedHome";
import { useNarrow } from "./lib/narrow";
import { openNoteById, takeLaunchEmoji, takeLaunchNote } from "./lib/openNote";
import NoteOverlay from "./components/overlay/NoteOverlay";
import { SharedUndoToast } from "./components/UndoToast";
import { flushOnClose } from "./lib/flushOnClose";
import { isTypingTarget } from "./lib/keyboard";
import { useHomeScales } from "./lib/stage";
import { isTauri, platform } from "./platform";
import { ensureSampleNote } from "./store/onboarding";
import { useCompose } from "./store/compose";
import { useForeground } from "./store/foreground";
import { useHome } from "./store/home";
import { useNotes, type View } from "./store/notes";
import { useOverlay } from "./store/overlay";
import { usePinSession } from "./store/pin";
import { useReminders } from "./store/reminders";
import { useTags } from "./store/tags";
import HomePageMenu from "./components/home/HomePageMenu";
import { wantsTextMenu } from "./components/PageMenu";

const CTRL_DIGIT_VIEW: Record<string, View> = { "1": "notes", "2": "home", "3": "settings" };

/**
 * The U0 shell: frameless title strip, the three-tab bar, and one content
 * well. The *views inside* the well are still M1–M5's — U1 rewrites Your
 * Notes, U2 rewrites Home and Settings. What changed here is only how they
 * are reached.
 */
export default function App() {
  const view = useNotes((state) => state.view);
  const narrow = useNarrow();

  const load = useNotes((state) => state.load);
  const setView = useNotes((state) => state.setView);
  // A page's error panel: out of the overlay, back to Home's composer.
  const goHome = () => {
    useOverlay.getState().close();
    useHome.getState().collapse();
    void setView("home");
  };
  const loadTags = useTags((state) => state.load);
  const loadReminders = useReminders((state) => state.load);
  const refreshHasPin = usePinSession((state) => state.refreshHasPin);
  const loadCompose = useCompose((state) => state.load);
  // Home's artboard scale (lib/stage.ts), read here so the title bar - which
  // lives outside Home - scales with it.
  const scales = useHomeScales();
  const expanded = useHome((state) => state.expanded);
  const homeScrollRef = useRef<HTMLDivElement>(null);
  const [homeMenu, setHomeMenu] = useState<{ x: number; y: number } | null>(null);


  // The keyboard map. `/` is only handled here when
  // some *other* tab is on screen — switch to Your Notes first, then focus
  // its own search field once it has mounted; `FilterBar`'s own `/` listener
  // already covers the case where Your Notes is already the active tab, so
  // this does not duplicate that handling on every keystroke there.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      // Ctrl F: Expanded Home's search bar, from any tab (Ctrl K until
      // 2026-10-08, when the maintainer gave Ctrl K to the editor's link alone).
      if (event.ctrlKey && !event.altKey && !event.metaKey && event.key.toLowerCase() === "f") {
        if (useOverlay.getState().mode !== "none") return;
        event.preventDefault();
        void setView("home").then(() => useHome.getState().focusSearch());
        return;
      }
      if (event.ctrlKey && !event.altKey && !event.metaKey && event.key in CTRL_DIGIT_VIEW) {
        event.preventDefault();
        void setView(CTRL_DIGIT_VIEW[event.key]!);
        return;
      }
      if (event.ctrlKey || event.altKey || event.metaKey) return;

      if (isTypingTarget(event.target)) return;

      if (event.key === "n" || event.key === "N") {
        event.preventDefault();
        // N opens the Add form; nothing is written until Save.
        useOverlay.getState().add(useCompose.getState().color);
        return;
      }

      if (event.key === "/" && view !== "notes") {
        event.preventDefault();
        void setView("notes").then(() => {
          requestAnimationFrame(() => {
            document.querySelector<HTMLInputElement>('[aria-label="Search notes"]')?.focus();
          });
        });
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [view, setView]);

  useEffect(() => {
    void load();
    void loadTags();
    void loadReminders();
    void refreshHasPin();
    // Home's composer picks its paper once per launch — here, not in
    // Home itself, so switching tabs and coming back does not redraw it.
    void loadCompose();
    // From launch, so "Attach to…" can offer the apps used before
    // Your Notes was opened.
    void useForeground.getState().start();
    // A brand-new profile gets its sample note, shown once written.
    // So does the guide, once: a new profile is a new user.
    void platform()
      .then(async (host) => {
        const note = await ensureSampleNote(host);
        if (!note) return;
        void load();
        await host.guide?.open();
      })
      .catch(() => {
        /* No sample note is no loss: the empty sheet still says what to do. */
      });
  }, [load, loadTags, loadReminders, refreshHasPin, loadCompose]);

  // Folder sync runs on its own background thread; this is what keeps an
  // open window's note list in step with a pass that imported or updated
  // something, the same shape as the reminder-fired and trash-purged
  // subscriptions below.
  useEffect(() => {
    let stop: (() => void) | undefined;
    void platform()
      .then((host) => host.onSyncChanged(() => void load()))
      .then((unsubscribe) => {
        stop = unsubscribe;
      })
      .catch(() => {
        /* No host to subscribe to; the list is still correct on next load. */
      });
    return () => stop?.();
  }, [load]);

  // The shell's own scheduler fires reminders on its own schedule; this is
  // what keeps an open window's due badges and upcoming list in step with it
  // rather than only refreshing on the next unrelated reload.
  useEffect(() => {
    let stop: (() => void) | undefined;
    void platform()
      .then((host) => host.onReminderFired(() => void loadReminders()))
      .then((unsubscribe) => {
        stop = unsubscribe;
      })
      .catch(() => {
        /* No host to subscribe to; the list is still correct on next load. */
      });
    return () => stop?.();
  }, [loadReminders]);

  // The shell purges expired trash on a timer of its own. Without this the
  // Trash view would keep listing notes that are already gone from the store.
  useEffect(() => {
    let stop: (() => void) | undefined;
    void platform()
      .then((host) => host.onTrashPurged(() => void load()))
      .then((unsubscribe) => {
        stop = unsubscribe;
      })
      .catch(() => {
        /* No host to subscribe to; the list is still correct on next load. */
      });
    return () => stop?.();
  }, [load]);

  // A click on a square on the desktop opens that note here, in the
  // View overlay — sent as an event when this window is already up, or set
  // on the window by the shell when it had to create it.
  useEffect(() => {
    const launched = takeLaunchNote();
    if (launched) void openNoteById(launched, { emoji: takeLaunchEmoji() });
    let stop: (() => void) | undefined;
    let stopEmoji: (() => void) | undefined;
    void platform()
      .then(async (host) => {
        stopEmoji = await host.onOpenNoteEmoji((id) => void openNoteById(id, { emoji: true }));
        return host.onOpenNote((id) => void openNoteById(id));
      })
      .then((unsubscribe) => {
        stop = unsubscribe;
      })
      .catch(() => {
        /* No host: there are no squares to click. */
      });
    return () => {
      stop?.();
      stopEmoji?.();
    };
  }, []);

  // Focus mode is a separate webview with its own JS context — anything
  // edited there arrives here only once its session ends and it says so.
  useEffect(() => {
    let stop: (() => void) | undefined;
    void platform()
      .then((host) => host.onFocusExited(() => void load()))
      .then((unsubscribe) => {
        stop = unsubscribe;
      })
      .catch(() => {
        /* No host to subscribe to; the list is still correct on next load. */
      });
    return () => stop?.();
  }, [load]);

  // The desktop form window (New note, a square's note) is its own
  // webview too: a note made or changed there arrives here when it closes.
  useEffect(() => {
    let stop: (() => void) | undefined;
    void platform()
      .then((host) => host.onDesktopFormClosed(() => void load()))
      .then((unsubscribe) => {
        stop = unsubscribe;
      })
      .catch(() => {
        /* No host to subscribe to; the list is still correct on next load. */
      });
    return () => stop?.();
  }, [load]);

  // The overlay writes notes itself (a square put away into the
  // Drawer, its emoji removed); without this, Home kept showing what it read
  // before until something here happened to reload.
  useEffect(() => {
    let stop: (() => void) | undefined;
    void platform()
      .then((host) => host.onNotesChanged(() => void load()))
      .then((unsubscribe) => {
        stop = unsubscribe;
      })
      .catch(() => {
        /* No host to subscribe to; the list is still correct on next load. */
      });
    return () => stop?.();
  }, [load]);

  // An Edit still waiting on its debounce is written before the
  // window closes (Alt+F4, the taskbar), not lost with it.
  useEffect(() => {
    if (!isTauri()) return;
    let stop: (() => void) | undefined;
    let live = true;
    void import("@tauri-apps/api/window")
      .then(({ getCurrentWindow }) => flushOnClose(getCurrentWindow()))
      .then((unlisten) => {
        if (live) stop = unlisten;
        else unlisten();
      })
      .catch(() => {
        /* No window API here; the form's own unmount flush still runs. */
      });
    return () => {
      live = false;
      stop?.();
    };
  }, []);

  // A scroll down on Minimized slides the sheet up into Expanded —
  // once the page itself has nowhere further down to go (at small windows
  // Minimized scrolls first), and never for a wheel something else claimed
  // (a Recent card scrolls its own peek) or one that is scrolling an inner
  // box such as the composer's body.
  useEffect(() => {
    const container = homeScrollRef.current;
    if (view !== "home" || expanded || !container) return;
    const onWheel = (event: WheelEvent) => {
      if (event.deltaY <= 0 || event.defaultPrevented) return;
      if (useOverlay.getState().mode !== "none") return;
      if (innerScrollCanTake(event.target, container)) return;
      const atBottom = container.scrollTop + container.clientHeight >= container.scrollHeight - 1;
      if (!atBottom) return;
      useHome.getState().expand();
    };
    container.addEventListener("wheel", onWheel, { passive: true });
    return () => container.removeEventListener("wheel", onWheel);
  }, [view, expanded]);

  /*
   * Home is full-bleed. Every other tab lives in the raised well the
   * U0 shell draws under the tab bar; Home's Minimized state is a room — a
   * dotted ground, contour lines, a note lying on it and a sheet peeking up
   * from the bottom edge — and a well would put a visible card border around
   * that room. So Home gets the window, the tab bar floats over its ground,
   * and the "Home" heading the well used to print is gone: the greeting says
   * where you are, and saying it twice was the old screen's tell.
   */
  if (view === "home") {
    return (
      // `--k` is Home's artboard scale: every Home measurement, and the title
      // bar's, is artboard pixels times this number — except the greeting and
      // composer (`--hero`, lib/stage.ts) and the page
      // switcher, which is one fixed size everywhere.
      <div
        className="flex h-full flex-col"
        style={{
          ["--k" as string]: scales.k,
          ["--hero" as string]: scales.hero,
        }}
      >
        <TitleBar />
        <div
          className="relative flex min-h-0 flex-1 flex-col"
          onContextMenu={(event) => {
            // A card's own menu, or a field's Cut / Copy / Paste, comes first.
            if (event.defaultPrevented || wantsTextMenu(event.nativeEvent)) return;
            event.preventDefault();
            setHomeMenu({ x: event.clientX, y: event.clientY });
          }}
        >
          <HomeGround />
          {/*
           * Scrolls only when the window is smaller than the artboard at its
           * smallest scale (lib/stage.ts, K_MIN) — the alternative is the
           * sheet sliding over the composer, which is what a 466x393 window
           * did before this.
           */}
          <div
            ref={homeScrollRef}
            inert={expanded}
            aria-hidden={expanded || undefined}
            className="relative flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto"
            // No scrollbar, as Expanded's panel
            // draws none; in a small window the page still scrolls by wheel,
            // keys and touch, and the peeking sheet says there is more. The
            // bar also pushed the centred column 7.5 px off centre.
            style={{ scrollbarWidth: "none" }}
          >
            <TabBar />
            <div className="motion-safe:animate-[pinlo-fade-in_var(--duration-base)_var(--ease-out)] flex flex-[1_0_auto] flex-col">
              <PageBoundary what="Home">
                <Home />
              </PageBoundary>
            </div>
          </div>
          {expanded && (
            <PageBoundary what="Expanded Home" onHome={() => useHome.getState().collapse()}>
              <ExpandedHome />
            </PageBoundary>
          )}
        </div>
        <PageBoundary what="The note overlay" onHome={goHome}>
          <NoteOverlay />
        </PageBoundary>
        {/* In the sheet's heading row, not over the first card. */}
        <SharedUndoToast placement={expanded ? "corner" : "sheet"} />
        <AppNotices />
        {homeMenu && <HomePageMenu x={homeMenu.x} y={homeMenu.y} onClose={() => setHomeMenu(null)} />}
      </div>
    );
  }

  return (
    // Nothing on these tabs scales; the switcher is the same fixed size as on Home.
    <div className="flex h-full flex-col">
      <TitleBar />
      <TabBar />

      {/*
       * Your Notes is its own page panel: sidebar, header and toolbar
       * are drawn by YourNotesView edge to edge, 14px in from the window as
       * the reference has it — 1px in a narrow window, as its narrow
       * drawing has it. Settings is a panel too: 12px in from
       * the window, edge to edge in a narrow one, as its drawings have it.
       * Wide, both end as far above the window's bottom edge as they sit in
       * from its sides, bordered all round and rounded at the bottom too,
       * where the drawings ran them off the edge.
       */}
      <main
        className={`flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden border border-[var(--color-home-panel-line)] bg-[var(--color-surface-raised)] ${
          view === "notes" ? (narrow ? "mx-px" : "mx-[14px]") : narrow ? "mx-0" : "mx-3"
        } ${narrow ? "border-b-0" : ""}`}
        style={{
          borderRadius: narrow
            ? view === "notes"
              ? "var(--radius-well) var(--radius-well) 0 0"
              : "16px 16px 0 0"
            : view === "notes"
              ? "var(--radius-well)"
              : "16px",
          marginBottom: narrow ? undefined : view === "notes" ? 14 : 12,
          boxShadow: "var(--shadow-raised)",
        }}
      >
        {/*
         * Tab crossfade. Keyed on `view`, so switching tabs remounts
         * this wrapper and the new content fades in — the outgoing tab is
         * simply gone the instant React unmounts it, same as a hard cut,
         * with the incoming one arriving softly rather than popping in.
         * `motion-safe:` compiles to a real `prefers-reduced-motion` media
         * query, so it is off by construction rather than by a class check.
         */}
        <div
          key={view}
          className="flex min-h-0 flex-1 flex-col motion-safe:animate-[pinlo-fade-in_var(--duration-base)_var(--ease-out)]"
        >
          <PageBoundary what={view === "settings" ? "Settings" : "Your Notes"} onHome={goHome}>
            {view === "settings" ? <Settings /> : <YourNotesView />}
          </PageBoundary>
        </div>
      </main>

      {/* Outside `<main>` so it covers every tab, not only Your Notes. */}
      <PageBoundary what="The note overlay" onHome={goHome}>
        <NoteOverlay />
      </PageBoundary>
      {/* Your Notes shows the shared Undo toast in its own place. */}
      {view !== "notes" && <SharedUndoToast />}
      <AppNotices />
    </div>
  );
}

/**
 * Whether a wheel turn over `target` is scrolling a box inside `container`
 * that can still move down — the composer's body, a long dropdown — rather
 * than asking the page to go further.
 */
function innerScrollCanTake(target: EventTarget | null, container: HTMLElement): boolean {
  let node = target instanceof Element ? target : null;
  while (node && node !== container) {
    if (node instanceof HTMLElement && node.scrollHeight > node.clientHeight + 1) {
      const overflow = getComputedStyle(node).overflowY;
      if ((overflow === "auto" || overflow === "scroll") && node.scrollTop + node.clientHeight < node.scrollHeight - 1) {
        return true;
      }
    }
    node = node.parentElement;
  }
  return false;
}
