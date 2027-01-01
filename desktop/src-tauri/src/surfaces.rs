//! The ambient surfaces: the native overlay, the native drawer, the tray and
//! the global hotkeys.
//!
//! This module is glue and nothing else. What a note looks like and how it
//! behaves under the pointer belongs to `pinlo-platform`; what a note *is*
//! belongs to `pinlo-core`. What lives here is the wiring between them and
//! Tauri: reading the store, handing visuals to the surface host, writing back
//! what the user dragged, and owning the windows that are genuinely webviews.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::channel;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use chrono::{Local, TimeZone};
use pinlo_core::model::{app_label, app_place, Attachment, NoteKind, Tag, DESKTOP_PLACE};
use pinlo_core::store::settings;
use pinlo_core::{Note, NoteFilter, NotePatch, NoteSort, NoteState, NoteStore};
use pinlo_platform::appearance::{Appearance, ThemePreference, Typeface};
use pinlo_platform::drawer::{Anchor, DrawerAction};
use pinlo_platform::geometry::Rect;
use pinlo_platform::glass;
use pinlo_platform::host::{self, Command, Event, NoteMenuAction, SurfaceHost, SurfaceReport};
#[cfg(windows)]
use pinlo_platform::keymenu;
use pinlo_platform::overlay::auto_place;
use pinlo_platform::paint::{
    self, emoji_box, square_width, BandIcon, BandPart, Color, EmojiImage, NoteVisual, OpenCard,
    PeekContent, PeekItem, PeekSource, Picture, SQUARE_SIZE,
};
use pinlo_platform::Monitor;
use serde::{Deserialize, Serialize};
use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, Position, Runtime, Size, State,
    WebviewUrl, WebviewWindow, WebviewWindowBuilder,
};

use crate::AppState;

/// How many notes the overlay draws.
///
/// The plan's performance budget is stated against "50 notes open", and an
/// ambient layer with hundreds of cards on it is unreadable long before it is
/// slow. Notes past the limit are still in the drawer, the search index and the
/// main window — the overlay is a view, not the collection.
///
/// **Kept unchanged in M3.** The app filter in [`refresh`] narrows *which*
/// notes reach the query before this limit ever applies, but it is a content
/// filter, not a cap — someone could plausibly tag forty notes to one editor.
/// The 50-note readability and paint-cost ceiling the plan measured against is
/// a separate concern from relevance, so it stays as its own limit rather
/// than being folded into or replaced by the filter.
pub const OVERLAY_NOTE_LIMIT: usize = 50;

/// O1 renames what these two hotkeys do, keeping the same key combinations
/// (the plan's "no clean reveal-all / hide-all gesture" is now "no clean way
/// to get in and out of your notes" — focus mode is that gesture).
/// `CmdOrControl+Alt+G` used to force the read-only layer visible; it now
/// toggles focus mode. `CmdOrControl+Alt+H` used to force it hidden; it now
/// toggles the read-only layer's visibility, matching what `toggle_overlay`
/// already does from the UI.
///
/// Shift added on 2026-10-08: Ctrl+Alt+G is DaVinci Resolve's "Grab
/// still", and a global hotkey takes its keys from every app. Ctrl+Shift+Alt
/// G / H / N were free system-wide and in every app checked.
pub const FOCUS_SHORTCUT: &str = "CmdOrControl+Shift+Alt+G";
pub const OVERLAY_TOGGLE_SHORTCUT: &str = "CmdOrControl+Shift+Alt+H";
/// New note from anywhere: the main app's New note form
/// over whatever is in front (`open_new_note`).
pub const NEW_NOTE_SHORTCUT: &str = "CmdOrControl+Shift+Alt+N";
/// Find the Drawer: shown, at the top centre of the
/// screen the pointer is on, with an outline that draws in round it, grows
/// and fades. D for Drawer, beside G, H and N; not one of Windows' own.
pub const DRAWER_SHORTCUT: &str = "CmdOrControl+Shift+Alt+D";

/// The tray's `Toggle Drawer`: hidden there, the Drawer
/// stays hidden until Pinlo restarts, the item is clicked again, or
/// [`DRAWER_SHORTCUT`] finds it. Deliberately not saved.
#[derive(Default)]
pub struct DrawerChoice {
    hidden: AtomicBool,
}

/// Whether the tray has hidden the Drawer.
fn drawer_hidden<R: Runtime>(app: &AppHandle<R>) -> bool {
    app.try_state::<DrawerChoice>()
        .is_some_and(|choice| choice.hidden.load(Ordering::Acquire))
}

fn focus_open<R: Runtime>(app: &AppHandle<R>) -> bool {
    app.try_state::<FocusState>().is_some_and(|focus| {
        focus
            .session
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .is_some()
    })
}

/// Records the tray's choice. While focus mode is up the Drawer is hidden
/// anyway; its exit reads the choice.
fn choose_drawer_hidden<R: Runtime>(app: &AppHandle<R>, hidden: bool) {
    if let Some(choice) = app.try_state::<DrawerChoice>() {
        choice.hidden.store(hidden, Ordering::Release);
    }
}

/// The tray's `Toggle Drawer`, clicked: hidden if it was showing, shown if
/// it was hidden.
pub fn toggle_drawer_hidden<R: Runtime>(app: &AppHandle<R>) {
    let hidden = !drawer_hidden(app);
    choose_drawer_hidden(app, hidden);
    if !focus_open(app) {
        let _ = set_drawer_visible(app.clone(), !hidden);
    }
}

/// [`DRAWER_SHORTCUT`]: shows the Drawer (undoing the tray's hide) at the
/// top centre of the pointer's screen and outlines it. In focus mode, where
/// the Drawer is away, it only undoes the hide: the Drawer is back on exit.
pub fn find_drawer<R: Runtime>(app: &AppHandle<R>) {
    choose_drawer_hidden(app, false);
    if focus_open(app) {
        return;
    }
    app.state::<SurfaceState>()
        .with_host(|host| host.send(Command::RevealDrawer));
}

/// The shortcuts another app already held when Pinlo started, so
/// Settings → Floating notes can say so rather than list them as working.
#[derive(Default)]
pub struct TakenShortcuts(pub Mutex<Vec<String>>);

/// The shortcuts taken by another app, as their accelerators.
#[tauri::command]
pub fn taken_shortcuts<R: Runtime>(app: AppHandle<R>) -> Vec<String> {
    app.try_state::<TakenShortcuts>()
        .map(|taken| taken.0.lock().unwrap_or_else(|e| e.into_inner()).clone())
        .unwrap_or_default()
}

/// Emitted when the overlay is revealed or hidden, so an open main window's
/// toggle does not disagree with the tray and the hotkeys.
pub const VISIBILITY_EVENT: &str = "pinlo://overlay-visibility";

/// Emitted when the foreground app changes, so a tag UI showing "detected
/// app: X" stays live without polling.
pub const FOREGROUND_EVENT: &str = "pinlo://foreground-app";

/// Emitted once every focus window has been torn down, so the main window's
/// notes store reloads whatever was edited during the session instead of
/// waiting for an unrelated refresh.
pub const FOCUS_EXITED_EVENT: &str = "pinlo://focus-exited";

/// Emitted to the main window with a note id when a square on the desktop is
/// clicked: the window opens that note in its View overlay.
pub const OPEN_NOTE_EVENT: &str = "pinlo://open-note";
/// A desktop square's Set emoji…: open that note at its emoji field.
pub const OPEN_NOTE_EMOJI_EVENT: &str = "pinlo://open-note-emoji";

/// Emitted when the desktop form window (the New note window, or a square's
/// note over the desktop) closes, saved or not, so an open main window
/// reloads a note it may have made or changed.
pub const DESKTOP_FORM_CLOSED_EVENT: &str = "pinlo://desktop-form-closed";

/// Emitted when the overlay writes something the main window shows:
/// a square put away into the Drawer (off the desktop), or its emoji removed.
/// The main window keeps its own copy of the lists and reloads them. Writes it
/// does not show (where a square sits, an open card, its picture) stay quiet.
pub const NOTES_CHANGED_EVENT: &str = "pinlo://notes-changed";
/// Every focus window reloads its cards: on every screen a card
/// changed screens or the place changed; and a write made elsewhere while
/// focus mode is open ([`board_may_have_changed`]).
pub const BOARD_CHANGED_EVENT: &str = "pinlo://board-changed";
/// The outline of a card dragged in from another screen, or `null` to clear it.
pub const BOARD_GHOST_EVENT: &str = "pinlo://board-ghost";
/// A card dropped on this window from another screen: save it here.
pub const BOARD_CARD_ARRIVED_EVENT: &str = "pinlo://board-card-arrived";

pub(crate) fn notes_changed<R: Runtime>(app: &AppHandle<R>) {
    let _ = app.emit(NOTES_CHANGED_EVENT, ());
}

/// How long a burst of writes is gathered into one board reload.
const BOARD_RELOAD_GATHER: Duration = Duration::from_millis(150);
static BOARD_RELOAD_DUE: AtomicBool = AtomicBool::new(false);

/// A note, tag or reminder was written somewhere other than the board (the
/// main window, the New note window, an import, a sync pass): with focus mode
/// open, every focus window reloads ([`BOARD_CHANGED_EVENT`]), once for a
/// burst of writes. 17 notes put on the desktop left the board at
/// 9 cards, since only the overlay's own writes were ever told to anyone.
pub fn board_may_have_changed<R: Runtime>(app: &AppHandle<R>) {
    let open = app.try_state::<FocusState>().is_some_and(|focus| {
        focus
            .session
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .is_some()
    });
    if !open {
        return;
    }
    let app = app.clone();
    gather(&BOARD_RELOAD_DUE, BOARD_RELOAD_GATHER, move || {
        let _ = app.emit(BOARD_CHANGED_EVENT, ());
    });
}

/// Runs `then` once, `after` from now, however many calls come meanwhile
/// (each later one's `then` is dropped: the first one's run covers it).
fn gather(due: &'static AtomicBool, after: Duration, then: impl FnOnce() + Send + 'static) {
    if due.swap(true, Ordering::SeqCst) {
        return;
    }
    let spawned = thread::Builder::new()
        .name("pinlo-board-reload".into())
        .spawn(move || {
            thread::sleep(after);
            // Cleared before it runs: a write from here on gathers anew.
            due.store(false, Ordering::SeqCst);
            then();
        });
    if spawned.is_err() {
        due.store(false, Ordering::SeqCst);
    }
}

/// Label prefix for a focus window (`focus-0`, `focus-1`, …one per monitor).
pub const FOCUS_WINDOW_PREFIX: &str = "focus-";

fn focus_window_label(monitor_index: usize) -> String {
    format!("{FOCUS_WINDOW_PREFIX}{monitor_index}")
}

/// Live handle to the native surfaces.
///
/// `None` when the host could not start — a failed overlay must not take the
/// main window with it, which is the same posture M0 took.
#[derive(Default)]
pub struct SurfaceState {
    host: Mutex<Option<SurfaceHost>>,
    overlay_visible: Mutex<bool>,
    /// The foreground app's identifier, as last reported by
    /// `Event::ForegroundChanged`. `None` means "nothing focused" or
    /// "unsupported on this platform" — `refresh` treats both the same way,
    /// by applying no app filter, which is decision 5's "the overlay shows
    /// everything" half.
    current_app: Mutex<Option<String>>,
}

impl SurfaceState {
    /// Whether the native surfaces are actually up.
    ///
    /// The budget check asserts this. A run where the overlay and the drawer
    /// failed to start would measure a Tauri app with no windows at all and
    /// report an excellent number for something nobody uses — a green build
    /// that proves nothing is worse than a red one.
    pub fn is_running(&self) -> bool {
        self.host
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .is_some()
    }

    fn with_host<T>(&self, f: impl FnOnce(&SurfaceHost) -> T) -> Option<T> {
        let guard = self.host.lock().unwrap_or_else(|e| e.into_inner());
        guard.as_ref().map(f)
    }
}

/// A live focus-mode session: what to restore on exit, and which note (if
/// any) should open zoomed, and on which monitor.
struct FocusSession {
    overlay_was_visible: bool,
    /// Whether the main window was open and shown when focus mode was
    /// entered — see `main_window_was_visible`'s note on why it is hidden,
    /// not just left alone, for the duration of the session.
    main_window_was_visible: bool,
    open_note_id: Option<String>,
    open_monitor: Option<usize>,
    /// When `enter_focus` was called — the cold/warm start clock `focus_ready`
    /// reads back.
    entered_at: Instant,
    /// The foreground app's executable name, sampled *before* the focus
    /// window is created and given OS activation.
    ///
    /// Every focus window is built `.focused(true)` and explicitly
    /// `set_focus`'d (O1 decision — the notes must be immediately
    /// editable), which means `GetForegroundWindow` reports the focus
    /// window itself — Pinlo's own process — for as long as the session is
    /// up. A live `foreground_status` read from inside the pill would
    /// therefore show "pinlo-desktop.exe", never the app the user actually
    /// had open. Sampling once here, while the app underneath still holds
    /// activation, is the only point in the session's lifetime the real
    /// answer is available. Empty string mirrors `ForegroundStatus`'s own
    /// "nothing detected"/"unsupported" convention (ui/src/types.ts).
    foreground_app: String,
    /// The app in front when the session was entered, as a board place
    /// would attach to it; `None` for the desktop (nothing in front, the
    /// desktop itself, or Pinlo), as `paper_place` decides it.
    entry_app: Option<Attachment>,
    /// The board's place: `desktop` or `app:<target>`. Starts as
    /// the app in front, and the chip switches it.
    place: String,
    /// The screen the bar is on: the pointer's, or the note's being opened.
    /// Its cards are the ones left on no other screen.
    board_monitor: usize,
    /// Settings → Floating notes, "every screen", as it was on entry: then
    /// every screen is a board with its own cards, and a card dragged off
    /// one window lands on the screen under the pointer.
    all_screens: bool,
    /// The places ticked in Filter, shown together in place of `place`'s own
    /// board while there are any.
    picks: Picks,
}

/// The places ticked in the board's Filter: their notes on one board.
///  Each place keeps its own saved layout (V12); here the
/// cards start in fresh rows, and where they are then left is remembered in
/// `spots` only, never saved, so no place's board changes. Gone with the
/// last tick, with a place chosen in the drop-down, and with the session.
#[derive(Debug, Clone, Default)]
struct Picks {
    /// `desktop` or `app:<target>`, each once whatever its case.
    places: Vec<String>,
    /// By note id. A spot's own `place` means nothing here.
    spots: HashMap<String, pinlo_core::BoardPosition>,
}

impl Picks {
    fn set(&mut self, place: String, on: bool) {
        self.places.retain(|p| !p.eq_ignore_ascii_case(&place));
        if on {
            self.places.push(place);
        }
        if self.places.is_empty() {
            self.spots.clear();
        }
    }

    /// Whether the desktop's own notes are asked for.
    fn desktop(&self) -> bool {
        self.places.iter().any(|p| p == DESKTOP_PLACE)
    }

    /// The ticked apps' targets.
    fn apps(&self) -> Vec<&str> {
        self.places
            .iter()
            .filter_map(|p| p.strip_prefix("app:"))
            .collect()
    }
}

/// Whether focus mode is up, and what it needs to restore on exit.
///
/// `None` is "not in focus mode" — the same absence-means-inactive shape
/// `SurfaceState.host` uses for "the native surfaces failed to start".
#[derive(Default)]
pub struct FocusState {
    session: Mutex<Option<FocusSession>>,
}

/// Starts the surfaces and everything that drives them.
pub fn start<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    let (tx, rx) = channel::<Event>();

    match host::spawn(move |event| {
        // The window thread must not block on store I/O: it is also the thread
        // that repaints, and a slow write would show up as a note lagging
        // behind the pointer.
        let _ = tx.send(event);
    }) {
        Ok(surface_host) => {
            let state = app.state::<SurfaceState>();
            *state.host.lock().unwrap_or_else(|e| e.into_inner()) = Some(surface_host);
        }
        Err(error) => {
            eprintln!("native surfaces failed to start: {error}");
            return Ok(());
        }
    }

    spawn_event_worker(app.clone(), rx);
    restore_persisted_state(app);
    refresh(app);
    Ok(())
}

/// Applies what the surfaces report back: drags to persist, clicks to act on.
fn spawn_event_worker<R: Runtime>(app: AppHandle<R>, rx: std::sync::mpsc::Receiver<Event>) {
    std::thread::Builder::new()
        .name("pinlo-surface-events".into())
        .spawn(move || {
            while let Ok(event) = rx.recv() {
                match event {
                    Event::NoteMoved { id, rect } => {
                        let state = app.state::<AppState>();
                        let drawer_bounds = app
                            .state::<SurfaceState>()
                            .with_host(|host| host.report().drawer_bounds)
                            .unwrap_or_default();
                        // Put away by drag (D1): dropping a note from the
                        // read-only layer onto the drawer's bounds un-pins it
                        // rather than moving it there — the drawer is not a
                        // place a note parks. Its overlay position is left
                        // exactly as the store already has it (this patch
                        // never sets `overlay_x`/`overlay_y`), so un-pinning
                        // it later brings it back where it actually was, not
                        // wherever the drag happened to pass through on the
                        // way to the drawer.
                        let put_away = !drawer_bounds.is_empty() && drawer_bounds.intersects(&rect);
                        let patch = if put_away {
                            // Put away into the drawer = taken off the desktop
                            // (that is `on_desktop`, no longer `pinned`).
                            NotePatch {
                                on_desktop: Some(false),
                                ..NotePatch::for_note(&id)
                            }
                        } else {
                            NotePatch::move_on_overlay(&id, rect.x, rect.y)
                        };

                        if let Err(error) = state.store.update_note(patch) {
                            eprintln!("could not save note {id}: {error}");
                        } else if put_away {
                            // Unlike an ordinary position save, this can move
                            // the note out of on_desktop_or_bound — the ambient
                            // surfaces need to re-run their query, not just
                            // keep drawing where the drag already put it.
                            refresh(&app);
                            notes_changed(&app);
                        } else {
                            crate::guide::did(&app, "moved");
                        }
                    }
                    // A click on a square, an open card or a peek opens
                    // the note's View over the desktop (it was the main
                    // window's from F1.4).
                    Event::NoteActivated { id } => {
                        open_note_on_desktop(&app, &id, DesktopNote::View)
                    }
                    // A double-click keeps a note open on the desktop
                    // as its whole card, or shrinks it back to its square.
                    Event::NoteToggled { id } => set_overlay_open(&app, &id, None),
                    // ‹ or › on a picture card, and a click on a peek.
                    Event::NotePictureStep { id, step } => step_picture(&app, &id, step),
                    Event::NoteEditRequested { id } => {
                        open_note_on_desktop(&app, &id, DesktopNote::Edit)
                    }
                    Event::NoteResized { id, width, height } => {
                        let state = app.state::<AppState>();
                        let patch = NotePatch::resize_on_overlay(&id, width, height);
                        match state.store.update_note(patch) {
                            Ok(_) => {
                                refresh(&app);
                            }
                            Err(error) => eprintln!("could not save note {id}'s size: {error}"),
                        }
                    }
                    // The secondary button on a square.
                    Event::NoteMenu { id, action } => match action {
                        NoteMenuAction::Open => open_note_on_desktop(&app, &id, DesktopNote::View),
                        NoteMenuAction::KeepOpen => set_overlay_open(&app, &id, Some(true)),
                        NoteMenuAction::Shrink => set_overlay_open(&app, &id, Some(false)),
                        NoteMenuAction::FullStrength => toggle_full_strength(&app, &id),
                        NoteMenuAction::ShowText => toggle_card_text(&app, &id),
                        NoteMenuAction::SetEmoji => {
                            open_note_on_desktop(&app, &id, DesktopNote::Emoji)
                        }
                        NoteMenuAction::RemoveEmoji => {
                            let state = app.state::<AppState>();
                            let patch = NotePatch {
                                emoji: Some(None),
                                ..NotePatch::for_note(&id)
                            };
                            match state.store.update_note(patch) {
                                Ok(_) => {
                                    refresh(&app);
                                    notes_changed(&app);
                                }
                                Err(error) => {
                                    eprintln!("could not clear note {id}'s emoji: {error}")
                                }
                            }
                        }
                        // Show on desktop off, from the menu.
                        NoteMenuAction::TakeOffDesktop => {
                            let state = app.state::<AppState>();
                            let patch = NotePatch {
                                on_desktop: Some(false),
                                ..NotePatch::for_note(&id)
                            };
                            match state.store.update_note(patch) {
                                Ok(_) => {
                                    refresh(&app);
                                    notes_changed(&app);
                                }
                                Err(error) => {
                                    eprintln!("could not take note {id} off the desktop: {error}")
                                }
                            }
                        }
                    },
                    Event::DrawerAnchorsChanged { anchors, monitor } => {
                        let state = app.state::<AppState>();
                        if let Ok(json) = serde_json::to_string(&anchors) {
                            let _ = state.store.set_setting(settings::DRAWER_ANCHORS, &json);
                        }
                        let _ = state.store.set_setting(settings::DRAWER_MONITOR, &monitor);
                    }
                    // A display arrived or left: notes may have been clamped
                    // back into view, and the positions they were clamped to
                    // are what the user will see next time.
                    Event::MonitorsChanged(_) => {
                        refresh(&app);
                    }
                    // The auto-filter: re-run the query the ambient
                    // surfaces are fed by, with the new app as the target.
                    Event::ForegroundChanged {
                        identifier,
                        window_title,
                    } => {
                        let surfaces = app.state::<SurfaceState>();
                        *surfaces
                            .current_app
                            .lock()
                            .unwrap_or_else(|e| e.into_inner()) = if identifier.is_empty() {
                            None
                        } else {
                            Some(identifier.clone())
                        };
                        let _ = app.emit(
                            FOREGROUND_EVENT,
                            ForegroundStatus {
                                supported: true,
                                identifier: identifier.clone(),
                                window_title,
                            },
                        );
                        let shown = refresh(&app);
                        // The status card, for 3 s — not for Pinlo
                        // itself, and not when there is nothing to report.
                        if status_card_due(&identifier, shown) {
                            app.state::<SurfaceState>().with_host(|host| {
                                host.send(Command::ShowStatus {
                                    app: app_name(&identifier),
                                    attached: shown.attached,
                                    kept: shown.kept,
                                })
                            });
                        }
                    }
                    // One of the Drawer's four buttons, or the tab
                    // itself (Focus mode). Each reuses an existing command's
                    // own logic rather than a drawer-specific path.
                    Event::DrawerAction(action) => match action {
                        DrawerAction::NewNote => {
                            // The full New note form, where the quick
                            // paper was.
                            if let Err(error) = open_new_note(&app) {
                                eprintln!("could not open the New note window: {error}");
                            }
                        }
                        DrawerAction::FocusMode => {
                            if let Err(error) = enter_focus_inner(&app, None) {
                                eprintln!("could not enter focus mode from the drawer: {error}");
                            }
                        }
                        DrawerAction::OpenPinlo => show_main_window(&app),
                        // As the tray and the shortcut do it: off stays off
                        // until something the user does shows it again. (O3's
                        // 30-minute auto-restore is gone.)
                        DrawerAction::ToggleOverlay => {
                            let _ = toggle_overlay(app.clone());
                        }
                    },
                }
            }
        })
        .ok();
}

fn restore_persisted_state<R: Runtime>(app: &AppHandle<R>) {
    let state = app.state::<AppState>();
    let surfaces = app.state::<SurfaceState>();

    let visible = state
        .store
        .get_setting(settings::OVERLAY_VISIBLE)
        .ok()
        .flatten()
        .map(|value| value != "false")
        .unwrap_or(true);
    *surfaces
        .overlay_visible
        .lock()
        .unwrap_or_else(|e| e.into_inner()) = visible;
    surfaces.with_host(|host| host.send(Command::SetOverlayVisible(visible)));

    apply_appearance(app);

    if let Ok(Some(json)) = state.store.get_setting(settings::DRAWER_ANCHORS) {
        let anchors: BTreeMap<String, Anchor> = serde_json::from_str(&json).unwrap_or_default();
        // The screen it was last on, by its device path, so
        // a renumbering of `DISPLAYn` no longer moves it.
        let monitor = state
            .store
            .get_setting(settings::DRAWER_MONITOR)
            .ok()
            .flatten();
        surfaces.with_host(|host| host.send(Command::SetDrawerAnchors { anchors, monitor }));
    }
}

/// Reads Settings → Appearance and hands it to the native surfaces.
///
/// Called at startup and whenever the UI writes an `appearance.*` key; a
/// profile from before F1.4 has neither key and gets the UI's own defaults
/// ("system", Comfortaa + Karla).
pub fn apply_appearance<R: Runtime>(app: &AppHandle<R>) {
    let state = app.state::<AppState>();
    let read = |key| state.store.get_setting(key).ok().flatten();
    let appearance = Appearance {
        theme: ThemePreference::parse(read(settings::APPEARANCE_THEME).as_deref()),
        typeface: Typeface::parse(read(settings::APPEARANCE_TYPEFACE).as_deref()),
    };
    app.state::<SurfaceState>()
        .with_host(|host| host.send(Command::SetAppearance(appearance)));
}

/// What the overlay is showing after a refresh, for the status card:
/// notes floating because they are attached to the app in front, and notes
/// kept on desktop (a note that is both counts as kept).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Shown {
    pub attached: usize,
    pub kept: usize,
}

/// Whether an app coming to the front gets the status card: not Pinlo's own
/// windows, not an unknown app, and only with something to report.
fn status_card_due(identifier: &str, shown: Shown) -> bool {
    let own = std::env::current_exe()
        .ok()
        .and_then(|path| path.file_name().map(|n| n.to_string_lossy().to_lowercase()));
    !identifier.is_empty()
        && own.as_deref() != Some(identifier.to_lowercase().as_str())
        && shown.attached + shown.kept > 0
}

/// Reloads the notes and pushes them to the overlay.
///
/// Called after every mutating command rather than on a timer: a note the user
/// just edited must be right on the ambient layer immediately, and polling the
/// store would be work done at idle for nothing. Reminder writes call it too
/// (`reminder_mutating` in `commands.rs`, the scheduler's `fire_due`): a
/// square's bell follows its reminders.
///
/// Filtered by the on-desktop-or-bound rule (O2's pinned-or-bound, renamed in
/// F1.2 when "keep on desktop" split from "pinned"): a kept-on-desktop note
/// always, plus any note attached to whatever app is in front. The main
/// window's own queries do not go through this function and are never
/// filtered — Your Notes and search always see everything.
pub fn refresh<R: Runtime>(app: &AppHandle<R>) -> Shown {
    let state = app.state::<AppState>();
    let app_target = app
        .state::<SurfaceState>()
        .current_app
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone();
    let filter = NoteFilter {
        state: NoteState::Active,
        sort: NoteSort::PinnedThenUpdated,
        app_target: app_target.clone(),
        on_desktop_or_bound: true,
        ..Default::default()
    };

    let Ok(notes) = state.store.list_notes(&filter) else {
        return Shown::default();
    };
    let monitors = pinlo_platform::monitors().unwrap_or_default();
    let mut context = VisualContext::load(&state);
    context.images_dir = crate::images::images_dir(app);

    let visuals: Vec<NoteVisual> = notes
        .iter()
        .take(OVERLAY_NOTE_LIMIT)
        .enumerate()
        .map(|(index, note)| to_visual(note, index, &monitors, &context))
        .collect();

    app.state::<SurfaceState>()
        .with_host(|host| host.send(Command::SetNotes(visuals)));

    let drawn = &notes[..notes.len().min(OVERLAY_NOTE_LIMIT)];
    let kept = drawn.iter().filter(|note| note.on_desktop).count();
    Shown {
        attached: drawn.len() - kept,
        kept,
    }
}

/// What a square and its peek need beyond the note itself: its reminders and
/// its tags. Read once per refresh rather than once per note.
#[derive(Default)]
struct VisualContext {
    /// Each note's earliest pending reminder (effective due time).
    next_due: HashMap<String, i64>,
    /// Each note's tags, in name order.
    tags: HashMap<String, Vec<Tag>>,
    now: i64,
    /// Where the notes' pictures live.
    images_dir: std::path::PathBuf,
}

impl VisualContext {
    fn load(state: &AppState) -> VisualContext {
        let mut next_due: HashMap<String, i64> = HashMap::new();
        // Every reminder not yet completed (upcoming, snoozed, ringing or
        // missed): the bell means "this note has a reminder set", and the
        // peek's band says when, as HoverPeek's does.
        for reminder in state
            .store
            .list_upcoming_reminders(REMINDER_SCAN_LIMIT)
            .unwrap_or_default()
        {
            let due = reminder.effective_due_at();
            next_due
                .entry(reminder.note_id.clone())
                .and_modify(|at| *at = (*at).min(due))
                .or_insert(due);
        }

        let by_id: HashMap<String, Tag> = state
            .store
            .list_tags()
            .unwrap_or_default()
            .into_iter()
            .map(|tag| (tag.id.clone(), tag))
            .collect();
        let mut tags: HashMap<String, Vec<Tag>> = HashMap::new();
        for link in state.store.list_note_tags().unwrap_or_default() {
            if let Some(tag) = by_id.get(&link.tag_id) {
                tags.entry(link.note_id.clone())
                    .or_default()
                    .push(tag.clone());
            }
        }
        for list in tags.values_mut() {
            list.sort_by_key(|tag| tag.name.to_lowercase());
        }

        VisualContext {
            next_due,
            tags,
            now: pinlo_core::model::now_ms(),
            images_dir: std::path::PathBuf::new(),
        }
    }
}

/// How many pending reminders a refresh reads to find the notes with one.
const REMINDER_SCAN_LIMIT: u32 = 1000;

/// The scale of the monitor at (x, y), or the primary's.
fn monitor_scale(monitors: &[Monitor], x: i32, y: i32) -> f64 {
    pinlo_platform::geometry::monitor_at(monitors, x, y)
        .or_else(|| monitors.iter().find(|m| m.is_primary))
        .map(|m| m.scale)
        .unwrap_or(1.0)
}

/// A square's side on the monitor at (x, y): 56 px × that monitor's scale.
fn square_side(monitors: &[Monitor], x: i32, y: i32) -> i32 {
    (SQUARE_SIZE as f64 * monitor_scale(monitors, x, y)).round() as i32
}

/// ‹ or › on a picture card: the previous or next picture, round
/// from the last to the first, remembered.
fn step_picture<R: Runtime>(app: &AppHandle<R>, id: &str, step: i32) {
    let state = app.state::<AppState>();
    let Ok(Some(note)) = state.store.get_note(id) else {
        return;
    };
    let count = note.images.len() as i32;
    if count < 2 {
        return;
    }
    let current = note.overlay_picture.clamp(0, count - 1);
    let next = (current + step).rem_euclid(count);
    let patch = NotePatch {
        overlay_picture: Some(next),
        ..NotePatch::for_note(id)
    };
    match state.store.update_note(patch) {
        Ok(_) => {
            refresh(app);
        }
        Err(error) => eprintln!("could not step note {id}'s picture: {error}"),
    }
}

/// An open card's Show text / Show pictures.
fn toggle_card_text<R: Runtime>(app: &AppHandle<R>, id: &str) {
    let state = app.state::<AppState>();
    let Ok(Some(note)) = state.store.get_note(id) else {
        return;
    };
    let patch = NotePatch {
        overlay_text: Some(!note.overlay_text),
        ..NotePatch::for_note(id)
    };
    match state.store.update_note(patch) {
        Ok(_) => {
            refresh(app);
        }
        Err(error) => eprintln!("could not switch note {id}'s card: {error}"),
    }
}

/// An open card's "Stay at full strength": on, it ignores the typing
/// fade; off, it fades with the rest of the desktop.
fn toggle_full_strength<R: Runtime>(app: &AppHandle<R>, id: &str) {
    let state = app.state::<AppState>();
    let Ok(Some(note)) = state.store.get_note(id) else {
        return;
    };
    let patch = NotePatch {
        overlay_full: Some(!note.overlay_full),
        ..NotePatch::for_note(id)
    };
    match state.store.update_note(patch) {
        Ok(_) => {
            refresh(app);
        }
        Err(error) => eprintln!("could not set note {id}'s strength: {error}"),
    }
}

/// Keeps a note open on the desktop as its whole card, or back to its square;
///  `None` turns it the other way from how it is.
fn set_overlay_open<R: Runtime>(app: &AppHandle<R>, id: &str, open: Option<bool>) {
    let state = app.state::<AppState>();
    let open = match open {
        Some(open) => open,
        None => match state.store.get_note(id) {
            Ok(Some(note)) => !note.overlay_open,
            _ => return,
        },
    };
    let patch = NotePatch {
        overlay_open: Some(open),
        ..NotePatch::for_note(id)
    };
    match state.store.update_note(patch) {
        Ok(_) => {
            refresh(app);
        }
        Err(error) => eprintln!("could not keep note {id} open: {error}"),
    }
}

/// A stored note as the overlay draws it: a square, its badges, its peek.
fn to_visual(
    note: &Note,
    index: usize,
    monitors: &[Monitor],
    context: &VisualContext,
) -> NoteVisual {
    // A kaomoji's square is longer, so its face stays readable. The
    // square is always its face, never a picture:
    // only an open card shows pictures, one at a time, the one it was left on
    // (`overlay_picture`), or its text instead (`overlay_text`). A locked
    // note shows none of them.
    let all = note_pictures(note, context);
    // The card's frame is its first picture's (or the user's own size), so
    // stepping through pictures of other shapes never moves the arrows from
    // under the pointer; each picture is fitted whole inside it.
    let first_shape = all.first().map(|first| (first.width, first.height));
    let picture_count = all.len();
    let picture_index = (note.overlay_picture.max(0) as usize).min(picture_count.saturating_sub(1));
    let pictures: Vec<Picture> = if note.overlay_text {
        Vec::new()
    } else {
        all.into_iter().nth(picture_index).into_iter().collect()
    };
    let face = note.emoji.as_deref();
    let rect = match (note.overlay_x, note.overlay_y) {
        (Some(x), Some(y)) => {
            let side = square_side(monitors, x, y);
            Rect::new(x, y, square_width(face, side), side)
        }
        // Never placed. Auto-tiling by list index keeps a note in the same slot
        // between runs, which a random or creation-time position would not.
        _ => {
            let side = monitors
                .iter()
                .find(|m| m.is_primary)
                .or(monitors.first())
                .map(|m| square_side(monitors, m.bounds.x, m.bounds.y))
                .unwrap_or(SQUARE_SIZE);
            // Tiled in square slots, then lengthened: a long one can reach
            // over its neighbour until it is dragged somewhere.
            let slot = auto_place(monitors, index, (side, side));
            Rect::new(slot.x, slot.y, square_width(face, side), side)
        }
    };

    let tags = context.tags.get(&note.id).map(Vec::as_slice).unwrap_or(&[]);
    let attached_via_tag = tags.iter().any(|tag| tag.attached_target.is_some());
    // A colour the picker cannot produce should not blank the note; the
    // palette default is what every other surface falls back to.
    let color = Color::parse_hex(&note.color).unwrap_or_else(paint::default_color);
    NoteVisual {
        id: note.id.clone(),
        rect,
        color,
        opacity: note.opacity,
        title: note.title.clone(),
        kept_on_desktop: note.on_desktop,
        reminder: context.next_due.contains_key(&note.id),
        attached: note.attached_target.is_some() || attached_via_tag,
        peek: Arc::new(peek_source(note, tags, context)),
        // Kept open on the desktop as its whole card. The host lays it
        // out and gives it its size.
        card: note.overlay_open.then(|| OpenCard {
            scale: monitor_scale(monitors, rect.x, rect.y) as f32,
            size: note.overlay_w.zip(note.overlay_h).or_else(|| {
                first_shape.filter(|_| !pictures.is_empty()).map(|shape| {
                    let (w, h, _) = paint::card::picture_geometry(&[shape], 1.0, None);
                    (w as i32, h as i32)
                })
            }),
            layout: None,
            pictures: None,
            // The frame keeps the first picture's shape as the card is resized.
            aspect: first_shape
                .filter(|_| !pictures.is_empty())
                .map(|(w, h)| h.max(1) as f32 / w.max(1) as f32),
            // Stays whole while the user types.
            full_strength: note.overlay_full,
            picture_count,
            picture_index,
        }),
        // The square shows its face, never a picture.
        thumb: None,
        pictures,
        // Drawn by Windows' emoji font at this square's
        // size; the two letters when there is none or it cannot be drawn.
        emoji: face
            .and_then(|emoji| {
                let (width, height) = emoji_box(rect.width, rect.height);
                pinlo_platform::emoji::emoji_image(
                    emoji,
                    width,
                    height,
                    paint::palette::paper_ink(color),
                )
            })
            .map(EmojiImage),
    }
}

/// A note's pictures, in order, as files the overlay can read; none for a
/// locked note.
fn note_pictures(note: &Note, context: &VisualContext) -> Vec<Picture> {
    if note.locked {
        return Vec::new();
    }
    note.images
        .iter()
        .map(|image| Picture {
            path: context.images_dir.join(&image.file),
            width: image.width,
            height: image.height,
        })
        .collect()
}

/// What the hover peek shows for a note: `HoverPeek.tsx`'s content.
fn peek_source(note: &Note, tags: &[Tag], context: &VisualContext) -> PeekSource {
    let mut band = Vec::new();
    if note.on_desktop {
        band.push(BandPart {
            icon: Some(BandIcon::Desktop),
            text: "Kept on desktop".into(),
        });
    } else if let Some(target) = &note.attached_target {
        let label = note
            .attached_label
            .clone()
            .filter(|l| !l.trim().is_empty())
            .unwrap_or_else(|| app_label(target));
        band.push(BandPart {
            icon: None,
            text: format!("Attached to {label}"),
        });
    }
    if note.pinned {
        band.push(BandPart {
            icon: None,
            text: "Pinned".into(),
        });
    }
    if let Some(&due) = context.next_due.get(&note.id) {
        band.push(BandPart {
            icon: None,
            text: reminder_time(due, context.now),
        });
    }

    let content = if note.locked {
        PeekContent::Locked
    } else {
        match note.kind {
            NoteKind::Complex => PeekContent::Complex {
                markdown: complex_body(note),
            },
            NoteKind::Simple => PeekContent::Simple {
                body: note.body_md.clone(),
                checklist: note
                    .checklist
                    .iter()
                    .map(|item| PeekItem {
                        text: item.text.clone(),
                        done: item.done,
                        depth: item.depth,
                    })
                    .collect(),
            },
        }
    };

    PeekSource {
        band,
        title: if note.title.trim().is_empty() {
            "Untitled".into()
        } else {
            note.title.clone()
        },
        summary: if note.locked {
            String::new()
        } else {
            summary_line(note, tags)
        },
        content,
        // The peek shows the first three and counts the rest.
        pictures: note_pictures(note, context),
    }
}

/// A Complex note's Markdown with its checklist as task lines, as
/// `complexBody` in `lib/checklist.ts` builds it.
fn complex_body(note: &Note) -> String {
    if note.checklist.is_empty() {
        return note.body_md.clone();
    }
    let tasks = note
        .checklist
        .iter()
        .map(|item| {
            format!(
                "{}- [{}] {}",
                "  ".repeat(usize::from(item.depth)),
                if item.done { "x" } else { " " },
                item.text
            )
        })
        .collect::<Vec<_>>()
        .join("\n");
    if note.body_md.trim().is_empty() {
        tasks
    } else {
        format!("{}\n\n{tasks}", note.body_md.trim_end())
    }
}

/// "2 of 4 left · #home": what is left to tick, then the note's tags.
fn summary_line(note: &Note, tags: &[Tag]) -> String {
    let (total, done) = if note.kind == NoteKind::Simple {
        let done = note.checklist.iter().filter(|i| i.done).count();
        (note.checklist.len(), done)
    } else {
        // A Complex note's task lines, written or from its checklist.
        let text = complex_body(note);
        let tasks: Vec<&str> = text
            .lines()
            .map(str::trim_start)
            .filter(|l| l.starts_with("- [") || l.starts_with("* ["))
            .collect();
        let done = tasks
            .iter()
            .filter(|l| l.get(3..4).is_some_and(|c| c.eq_ignore_ascii_case("x")))
            .count();
        (tasks.len(), done)
    };

    let mut parts = Vec::new();
    // How many pictures the note has.
    match note.images.len() {
        0 => {}
        1 => parts.push("1 picture".to_string()),
        n => parts.push(format!("{n} pictures")),
    }
    if total > 0 {
        parts.push(format!("{} of {total} left", total - done));
    }
    if !tags.is_empty() {
        let names: Vec<String> = tags.iter().map(|tag| format!("#{}", tag.name)).collect();
        parts.push(names.join(" "));
    }
    parts.join(" · ")
}

/// A reminder's time as the app words it, `reminderTime` in `lib/when.ts`:
/// "Today, 4:30 pm", "Tomorrow, 9:00 am", "Thu 1 Oct, 10:00 am".
fn reminder_time(when: i64, now: i64) -> String {
    use chrono::{Datelike, Timelike};
    const MONTHS: [&str; 12] = [
        "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
    ];
    let (Some(at), Some(today)) = (
        Local.timestamp_millis_opt(when).single(),
        Local.timestamp_millis_opt(now).single(),
    ) else {
        return String::new();
    };
    let hour = at.hour();
    let clock = format!(
        "{}:{:02} {}",
        if hour % 12 == 0 { 12 } else { hour % 12 },
        at.minute(),
        if hour < 12 { "am" } else { "pm" }
    );
    match (at.date_naive() - today.date_naive()).num_days() {
        0 => format!("Today, {clock}"),
        1 => format!("Tomorrow, {clock}"),
        _ => {
            let mut date = format!("{} {}", at.day(), MONTHS[at.month0() as usize]);
            if at.year() != today.year() {
                date = format!("{date} {}", at.year());
            }
            format!("{} {date}, {clock}", at.format("%a"))
        }
    }
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize)]
pub struct DrawerState {
    pub visible: bool,
    /// The strip is open (D1 called it "expanded").
    pub open: bool,
    pub monitor: String,
    pub edge: String,
}

/// What the tag UI shows for "which app is Pinlo filtering for".
///
/// `supported: false` and an empty `identifier` is "this platform has no
/// foreground-detection API" (Wayland, today's macOS/X11 stub); `true` with
/// an empty `identifier` is "nothing is focused right now". Decision 5: the
/// UI must be able to tell those apart rather than showing the same blank
/// either way.
#[derive(Debug, Clone, Serialize)]
pub struct ForegroundStatus {
    pub supported: bool,
    pub identifier: String,
    pub window_title: String,
}

/// The apps installed on this machine, for
/// "Attach to…": the Start menu's All apps with each .exe and icon
/// (`pinlo_platform::apps`). Reading them takes a second or two, so it runs
/// on a worker thread and is kept for ten minutes; an app installed since
/// shows up after that.
///
/// The first read took 5.7 s on a PC with 187 apps, and a
/// name typed meanwhile attached as typed. So it is read once at start-up
/// ([`warm_installed_apps`]), and a list past its ten minutes is still
/// served at once while a fresh one is read behind it.
#[tauri::command]
pub async fn list_installed_apps() -> Result<Vec<pinlo_platform::apps::InstalledApp>, String> {
    let cached = INSTALLED_APPS
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone();
    match cached {
        Some((at, apps)) => {
            if at.elapsed() >= INSTALLED_APPS_KEEP && !READING_APPS.swap(true, Ordering::SeqCst) {
                tauri::async_runtime::spawn_blocking(read_installed_apps);
            }
            Ok(apps)
        }
        None => tauri::async_runtime::spawn_blocking(read_installed_apps)
            .await
            .map_err(|e| e.to_string()),
    }
}

type InstalledApps = Vec<pinlo_platform::apps::InstalledApp>;
static INSTALLED_APPS: Mutex<Option<(std::time::Instant, InstalledApps)>> = Mutex::new(None);
static READING_APPS: AtomicBool = AtomicBool::new(false);
const INSTALLED_APPS_KEEP: std::time::Duration = std::time::Duration::from_secs(600);

fn read_installed_apps() -> InstalledApps {
    let apps = pinlo_platform::apps::installed_apps();
    *INSTALLED_APPS.lock().unwrap_or_else(|e| e.into_inner()) =
        Some((std::time::Instant::now(), apps.clone()));
    READING_APPS.store(false, Ordering::SeqCst);
    apps
}

/// Reads the installed apps once, shortly after start-up and off every
/// thread that draws, so the app picker never waits for the first read.
pub fn warm_installed_apps() {
    READING_APPS.store(true, Ordering::SeqCst);
    let _ = std::thread::Builder::new()
        .name("pinlo-apps".into())
        .spawn(|| {
            std::thread::sleep(std::time::Duration::from_secs(15));
            read_installed_apps();
        });
}

/// Opens a link from a note in the default browser or mail app:
///  only http, https and mailto links (`pinlo_platform::apps::open_url`).
/// Opens the system's emoji picker at the focused field: a note's
/// emoji field was clicked. Refused unless Pinlo's own window is in front
/// (`pinlo_platform::emoji::open_emoji_panel`).
#[tauri::command]
pub fn open_emoji_panel() -> Result<(), String> {
    pinlo_platform::emoji::open_emoji_panel()
}

#[tauri::command]
pub fn open_url(url: String) -> Result<(), String> {
    pinlo_platform::apps::open_url(&url)
}

#[tauri::command]
pub fn foreground_status(surfaces: State<'_, SurfaceState>) -> ForegroundStatus {
    let report = surfaces.with_host(|host| host.report()).unwrap_or_default();
    ForegroundStatus {
        supported: report.foreground_supported,
        identifier: report.foreground_app,
        window_title: report.foreground_window_title,
    }
}

#[tauri::command]
pub fn overlay_visible(surfaces: State<'_, SurfaceState>) -> bool {
    *surfaces
        .overlay_visible
        .lock()
        .unwrap_or_else(|e| e.into_inner())
}

#[tauri::command]
pub fn set_overlay_visible<R: Runtime>(app: AppHandle<R>, visible: bool) -> Result<bool, String> {
    Ok(apply_overlay_visibility(&app, visible))
}

#[tauri::command]
pub fn toggle_overlay<R: Runtime>(app: AppHandle<R>) -> Result<bool, String> {
    let now = !*app
        .state::<SurfaceState>()
        .overlay_visible
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    Ok(apply_overlay_visibility(&app, now))
}

/// One place that changes overlay visibility, so the hotkeys, the tray and the
/// UI cannot disagree about what state it is in.
///
/// F1.4 s2 (amending ADR 0002): turning the overlay off
/// no longer takes the Drawer with it. The tab stays, its own eye closed and the
/// strip's struck through, because it is how the overlay comes back. The pointer is
/// still polled while it shows, as it already was whenever the overlay was
/// on; with the overlay off the poll serves the tab alone.
pub fn apply_overlay_visibility<R: Runtime>(app: &AppHandle<R>, visible: bool) -> bool {
    show_overlay(app, visible);
    let _ = app.state::<AppState>().store.set_setting(
        settings::OVERLAY_VISIBLE,
        if visible { "true" } else { "false" },
    );
    visible
}

/// Shows or hides the overlay for now, without saving it: focus mode's
/// entry. Saving it off there meant Pinlo killed mid-focus came
/// back with the overlay off; `overlay.visible` is the user's own choice.
fn show_overlay<R: Runtime>(app: &AppHandle<R>, visible: bool) {
    let surfaces = app.state::<SurfaceState>();
    *surfaces
        .overlay_visible
        .lock()
        .unwrap_or_else(|e| e.into_inner()) = visible;
    surfaces.with_host(|host| host.send(Command::SetOverlayVisible(visible)));
    let _ = app.emit(VISIBILITY_EVENT, visible);
}

/// A snapshot of both native surfaces, including live note rectangles.
///
/// `desktop/spike/passthrough-harness.ps1` reads this from disk to aim the
/// cursor at a real note rather than guessing. It is diagnostics rather than
/// spike scaffolding now: the passthrough verdict has to be re-checkable on any
/// machine, not only the one it was first measured on.
#[tauri::command]
pub fn overlay_report(surfaces: State<'_, SurfaceState>) -> SurfaceReport {
    surfaces.with_host(|host| host.report()).unwrap_or_default()
}

/// Mirrors the surface report to a file twice a second.
///
/// M0 called this spike scaffolding and made it debug-only. It is diagnostics
/// now: the passthrough verdict has to be re-checkable on any machine, not only
/// the one it was first measured on, and `passthrough-harness.ps1` cannot aim
/// the cursor at a note without knowing where the notes are. Still off by
/// default in release, because writing a file twice a second is exactly the
/// kind of idle work the budget check exists to catch.
pub fn mirror_report<R: Runtime>(app: &AppHandle<R>, path: std::path::PathBuf) {
    let app = app.clone();
    std::thread::Builder::new()
        .name("pinlo-surface-report".into())
        .spawn(move || loop {
            std::thread::sleep(std::time::Duration::from_millis(500));

            let report = app
                .state::<SurfaceState>()
                .with_host(|host| host.report())
                .unwrap_or_default();
            if let Ok(json) = serde_json::to_string_pretty(&report) {
                let _ = std::fs::write(&path, json);
            }
        })
        .ok();
}

#[tauri::command]
pub fn drawer_state(surfaces: State<'_, SurfaceState>) -> DrawerState {
    let report = surfaces.with_host(|host| host.report()).unwrap_or_default();
    DrawerState {
        visible: report.drawer_visible,
        open: report.drawer_open,
        monitor: report.drawer_monitor,
        edge: report.drawer_edge,
    }
}

#[tauri::command]
pub fn set_drawer_visible<R: Runtime>(app: AppHandle<R>, visible: bool) -> Result<(), String> {
    app.state::<SurfaceState>()
        .with_host(|host| host.send(Command::SetDrawerVisible(visible)));
    Ok(())
}

// ---------------------------------------------------------------------------
// Focus mode
// ---------------------------------------------------------------------------
//
// A transient webview per monitor — created here, destroyed on exit. ADR 0006
// records why this does not reopen ADR 0001/0002's argument: it is a
// user-invoked, short-lived exception, per-monitor and dimmed. The native
// overlay and drawer are hidden while it is up (decision 4 in the O1
// kickoff) and restored exactly as they were on exit.

/// A card's size on a board where it was never resized, in CSS px: the
/// drawing's free-layout cards (348 × 273 drawn, ÷ 1.5625).
pub const BOARD_CARD_SIZE: (i32, i32) = (224, 176);
/// Where the row of never-placed cards starts, from the work area's top-left
/// in CSS px: under the bar, level with the drawing's first column (107 and
/// 170 drawn, ÷ 1.5625).
const BOARD_ROW_START: (i32, i32) = (68, 108);
const BOARD_ROW_GAP: i32 = 16;
/// The sizes a card may be resized between, CSS px: the board's own limits
/// (`BoardCard.tsx`'s `MIN_CARD_SIZE` and `MAX_CARD_SIZE`). A stored size is
/// kept inside them.
const BOARD_CARD_MIN: (i32, i32) = (160, 110);
const BOARD_CARD_MAX: (i32, i32) = (520, 440);
/// How far from the work area's origin a card's spot may be stored, CSS px
/// either way: about ten wide screens, far past where Tidy or a pan takes a
/// card, and nowhere near overflowing (2147483647 was stored).
const BOARD_REACH: i32 = 20_000;

/// A card's size kept inside the board's limits.
fn card_size_within((w, h): (i32, i32)) -> (i32, i32) {
    (
        w.clamp(BOARD_CARD_MIN.0, BOARD_CARD_MAX.0),
        h.clamp(BOARD_CARD_MIN.1, BOARD_CARD_MAX.1),
    )
}

/// A stored spot kept inside the board's reach.
fn spot_within((x, y): (i32, i32)) -> (i32, i32) {
    (
        x.clamp(-BOARD_REACH, BOARD_REACH),
        y.clamp(-BOARD_REACH, BOARD_REACH),
    )
}

fn clamp_i32(value: i64) -> i32 {
    value.clamp(i64::from(i32::MIN), i64::from(i32::MAX)) as i32
}

/// A screen's work area in its focus window's CSS px: where a board's stored
/// positions are measured from (V12) and how far a card may go.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct BoardFrame {
    pub left: f64,
    pub top: f64,
    pub width: f64,
    pub height: f64,
}

impl BoardFrame {
    pub fn of(monitor: &Monitor) -> BoardFrame {
        let scale = if monitor.scale > 0.0 {
            monitor.scale
        } else {
            1.0
        };
        let (bounds, area) = (monitor.bounds, monitor.work_area);
        BoardFrame {
            left: f64::from(area.x - bounds.x) / scale,
            top: f64::from(area.y - bounds.y) / scale,
            width: f64::from(area.width) / scale,
            height: f64::from(area.height) / scale,
        }
    }

    /// A stored position (CSS px from the work area's origin) in the window.
    /// Not clamped into the screen: the board pans and
    /// zooms, so a card keeps its spot off the screen, and a layout made on
    /// a larger screen opens as it was, the rest a pan away.
    pub fn place(&self, x: i32, y: i32) -> (f64, f64) {
        (self.left + f64::from(x), self.top + f64::from(y))
    }

    /// A position in the window back to the stored space.
    pub fn store(&self, x: f64, y: f64) -> (i32, i32) {
        (
            (x - self.left).round() as i32,
            (y - self.top).round() as i32,
        )
    }

    /// Where the `index`th never-placed card goes, in the stored space: rows
    /// under the bar, left to right, wrapping at the work area's width. Every
    /// card in the row is the default size, so the row is even.
    pub fn row_spot(&self, index: usize) -> (i32, i32) {
        let (w, h) = BOARD_CARD_SIZE;
        let usable = self.width as i32 - BOARD_ROW_START.0 * 2 + BOARD_ROW_GAP;
        let per_row = (usable / (w + BOARD_ROW_GAP)).max(1) as usize;
        let (column, row) = ((index % per_row) as i32, (index / per_row) as i32);
        (
            BOARD_ROW_START.0 + column * (w + BOARD_ROW_GAP),
            BOARD_ROW_START.1 + row * (h + BOARD_ROW_GAP),
        )
    }

    /// Where never-placed cards of these `sizes` go, in order: shelves under
    /// the bar, left to right, a new shelf under the tallest card so far when
    /// the next one would pass the work area's width. With every card the
    /// default size this is `row_spot`'s even rows; a taller picture card
    ///  pushes the next shelf down instead of overlapping it.
    ///
    /// A card is never put over one of the `placed` cards (stored
    /// `(x, y, w, h)`): the shelf goes on past it, or under it when it fills
    /// the rest of the shelf.
    pub fn shelf_spots(
        &self,
        sizes: &[(i32, i32)],
        placed: &[(i32, i32, i32, i32)],
    ) -> Vec<(i32, i32)> {
        // In i64: a spot stored by an earlier build may sit at i32::MAX.
        let gap = i64::from(BOARD_ROW_GAP);
        let start = i64::from(BOARD_ROW_START.0);
        let right = self.width as i64 - start;
        let placed: Vec<[i64; 4]> = placed
            .iter()
            .filter(|p| p.2 > 0 && p.3 > 0)
            .map(|&(x, y, w, h)| [x.into(), y.into(), w.into(), h.into()])
            .collect();
        let (mut x, mut y, mut tallest) = (start, i64::from(BOARD_ROW_START.1), 0i64);
        let mut spots = Vec::with_capacity(sizes.len());
        for &(w, h) in sizes {
            let (w, h) = (i64::from(w), i64::from(h));
            loop {
                if x > start && x + w > right {
                    // The next shelf: under this one's tallest card, or, with
                    // nothing put on this one, under what filled it.
                    let below = if tallest > 0 {
                        y + tallest + gap
                    } else {
                        placed
                            .iter()
                            .filter(|p| p[1] < y + h + gap && y < p[1] + p[3] + gap)
                            .map(|p| p[1] + p[3] + gap)
                            .min()
                            .unwrap_or(y + gap)
                            .max(y + gap)
                    };
                    (x, y, tallest) = (start, below, 0);
                    continue;
                }
                let crowded = placed.iter().find(|p| {
                    x < p[0] + p[2] + gap
                        && p[0] < x + w + gap
                        && y < p[1] + p[3] + gap
                        && p[1] < y + h + gap
                });
                match crowded {
                    Some(p) => x = x.max(p[0] + p[2] + gap),
                    None => break,
                }
            }
            spots.push((clamp_i32(x), clamp_i32(y)));
            x += w + gap;
            tallest = tallest.max(h);
        }
        spots
    }
}

/// Whether focus mode puts a window on monitor `index`: every one when the
/// "every screen" setting is on, otherwise only `target` (the pointer's
/// screen, or the note's being opened).
fn focus_covers(all_screens: bool, index: usize, target: usize) -> bool {
    all_screens || index == target
}

/// Which monitor a note "lives on": the one its overlay position falls on, or
/// the primary monitor for a note that has never been placed (the same
/// fallback `to_visual`/`auto_place` use for the ambient layer).
fn monitor_for_note(note: &Note, monitors: &[Monitor]) -> usize {
    let primary_index = || monitors.iter().position(|m| m.is_primary).unwrap_or(0);
    match (note.overlay_x, note.overlay_y) {
        (Some(x), Some(y)) => monitors
            .iter()
            .position(|m| m.bounds.contains(x, y))
            .unwrap_or_else(primary_index),
        _ => primary_index(),
    }
}

/// A card's place in its focus window, CSS px.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct CardRect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// One card on the board: the full note (so the page can edit and display it
/// with no second round trip), where it sits, and the app it is attached to.
#[derive(Debug, Clone, Serialize)]
pub struct FocusNote {
    #[serde(flatten)]
    pub note: Note,
    /// In this window's CSS px, from its spot on this board; it may lie off
    /// the screen (the board pans to it).
    pub card: CardRect,
    /// The app the note is attached to (directly, or through an attachment
    /// tag), by its label: the card's "Also in <app>" chip. Attached to this
    /// board's own app wins over another.
    pub also_in: Option<String>,
    /// Whether the card has a spot saved on this board (V12); `false` for a
    /// card in the row of never-placed ones. Tidy's Undo puts those back
    /// there rather than saving the row's spot for them.
    pub placed: bool,
}

/// A board place the chip can switch to.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct FocusPlace {
    /// `desktop` or `app:<target>`.
    pub place: String,
    /// "Desktop", or the app as Pinlo names it ("Code").
    pub label: String,
    /// The app's icon as a data URL, from the installed apps;
    /// `None` for the desktop or an app the Start menu doesn't list.
    pub icon: Option<String>,
    /// How many notes the place holds: the desktop its desktop
    /// notes; an app those attached to it, directly or by a tag.
    pub count: usize,
}

#[derive(Debug, Clone, Serialize)]
pub struct FocusNotesResponse {
    /// The board's cards; empty on a screen that shows the glass alone.
    pub notes: Vec<FocusNote>,
    /// Whether this window shows cards. With "every screen" on every screen
    /// does, each its own (it was the pointer's
    /// screen alone).
    pub board: bool,
    /// Whether this window has the bar: the screen focus mode opened on.
    pub bar: bool,
    /// Whether a card dragged off this window goes to the screen under the
    /// pointer ("every screen" on).
    pub all_screens: bool,
    /// The other screens' focus windows with "every screen" on, in this
    /// window's CSS px: the sides a dragged card can leave by.
    pub others: Vec<CssRect>,
    /// The board's place and its label, for the chip.
    pub place: String,
    pub place_label: String,
    /// Every place the chip offers: Desktop, the app that was in front, then
    /// every app a note is attached to, A–Z.
    pub places: Vec<FocusPlace>,
    /// The places ticked in Filter, as `places` spells them: while there are
    /// any, the cards are theirs together, not `place`'s.
    pub picks: Vec<String>,
    /// This monitor's bounds, physical virtual-screen pixels.
    pub monitor: Rect,
    /// 1.0 at 100%.
    pub scale: f64,
    /// The note to open zoomed on this monitor, if `enter_focus` was asked to
    /// open one and it lives here.
    pub open_note_id: Option<String>,
    /// The app that was in front when this session was entered, empty
    /// when none was detected or detection is unsupported here — see
    /// `FocusSession::foreground_app`'s doc comment for why this cannot just
    /// be read live from inside the focus window.
    pub foreground_app: String,
}

/// Toggles focus mode: enters if it is not active, exits if it is. What both
/// hotkey and tray "Toggle Focus Mode" item call.
fn toggle_focus<R: Runtime>(app: &AppHandle<R>) {
    let active = app
        .state::<FocusState>()
        .session
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .is_some();

    let result = if active {
        exit_focus_inner(app)
    } else {
        enter_focus_inner(app, None)
    };
    if let Err(error) = result {
        eprintln!("could not toggle focus mode: {error}");
    }
}

/// Opens focus mode: the glass and the board on the pointer's screen (on
/// every screen, each with its own cards, when the "every screen" setting is
/// on), the user's notes as editable paper cards.
///
/// `note_id`, when given, opens that note zoomed on whichever monitor it
/// lives on. Idempotent while already active: a second entry (say, clicking
/// another read-only note while focus mode is already up) does not tear down
/// and recreate every window, it just asks the right page to open that note.
///
/// `async`, unlike every other command in this file — found the hard way
/// ("found while taking client progress screenshots"): a
/// synchronous `#[tauri::command]` invoked over IPC runs inline on the
/// webview's own event-loop thread, and `WebviewWindowBuilder::build()`
/// (below, in `enter_focus_inner`) needs that same event loop free to
/// process the new window's creation. Called synchronously, the command
/// blocks the thread the window creation is waiting on — a self-deadlock,
/// on Windows, forever. `async fn` makes Tauri run the command on its own
/// runtime instead, off the event-loop thread, so `build()`'s round trip to
/// the event loop can actually complete. The hotkey, the tray, the overlay
/// and the drawer call `enter_focus_inner` directly from Rust and are
/// unaffected — this only changes how the command reaches the function over
/// IPC. U2's Home was the one page that called it so (`enterFocus`); since
/// F1.1 none does, and the platform keeps it for the next.
#[tauri::command]
pub async fn enter_focus<R: Runtime>(
    app: AppHandle<R>,
    note_id: Option<String>,
) -> Result<(), String> {
    enter_focus_inner(&app, note_id)
}

fn enter_focus_inner<R: Runtime>(
    app: &AppHandle<R>,
    note_id: Option<String>,
) -> Result<(), String> {
    let focus = app.state::<FocusState>();
    if focus
        .session
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .is_some()
    {
        return Ok(());
    }

    let monitors = pinlo_platform::monitors().map_err(|e| e.to_string())?;
    if monitors.is_empty() {
        return Err("no monitors reported".into());
    }

    let surfaces = app.state::<SurfaceState>();
    let overlay_was_visible = *surfaces
        .overlay_visible
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    // Sampled here, before the focus window below takes OS activation for
    // itself — see `FocusSession::foreground_app`'s doc comment. The board
    // opens on that app's place, or the desktop's.
    let report = surfaces.with_host(|host| host.report()).unwrap_or_default();
    let foreground_app = report.foreground_app.clone();
    let own = std::env::current_exe()
        .ok()
        .and_then(|path| path.file_name().map(|n| n.to_string_lossy().into_owned()));
    let entry_app = paper_place(
        &report.foreground_app,
        &report.foreground_window_title,
        own.as_deref(),
    );
    let place = board_place(
        &app.state::<AppState>(),
        entry_app
            .as_ref()
            .map_or_else(|| DESKTOP_PLACE.to_string(), |app| app_place(&app.target)),
    );

    // Decision 4: the read-only layer and the drawer are hidden while focus
    // mode is up: the overlay for the session only (not saved), the
    // drawer on its own (since F1.4 s2 the first no longer hides the second).
    show_overlay(app, false);
    let _ = set_drawer_visible(app.clone(), false);

    // Found on real hardware, not in a test: if the main window is open when
    // focus mode is entered, WebView2/DWM can fail to composite the focus
    // window's transparent backdrop over it — the page's own DOM is provably
    // correct (a full-viewport 45%-black div, confirmed via the devtools
    // protocol), but the screen shows the main window's content anyway in
    // the exact rectangle it occupies. This reproduces reliably with the
    // main window open and never with it closed (the ordinary hotkey-from-
    // ambient path), so the fix is the same shape as the overlay/drawer
    // above: hide it for the session and restore it exactly as it was.
    let main_window_was_visible = app
        .get_webview_window("main")
        .map(|window| window.is_visible().unwrap_or(false))
        .unwrap_or(false);
    if main_window_was_visible {
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.hide();
        }
    }

    let open_monitor = note_id.as_ref().and_then(|id| {
        let state = app.state::<AppState>();
        let note = state.store.get_note(id).ok().flatten()?;
        Some(monitor_for_note(&note, &monitors))
    });
    let primary_index = monitors.iter().position(|m| m.is_primary).unwrap_or(0);
    // The screen the pointer is on (F1.4's lock), or the note's own when one
    // is to open zoomed.
    let pointer_monitor = app.cursor_position().ok().and_then(|p| {
        monitors
            .iter()
            .position(|m| m.bounds.contains(p.x.round() as i32, p.y.round() as i32))
    });
    let focus_target = open_monitor.or(pointer_monitor).unwrap_or(primary_index);
    // Settings → Floating notes: focus mode covers that
    // one screen, the rest left as they are, unless "every screen" is on.
    let all_screens = app
        .state::<AppState>()
        .store
        .get_setting(settings::FOCUS_ALL_SCREENS)
        .ok()
        .flatten()
        .is_some_and(|value| value == "true");

    // Set before any window is built: each page reads it (`focus_notes`) as
    // soon as it loads.
    *focus.session.lock().unwrap_or_else(|e| e.into_inner()) = Some(FocusSession {
        overlay_was_visible,
        main_window_was_visible,
        open_note_id: note_id,
        open_monitor,
        entered_at: Instant::now(),
        foreground_app,
        entry_app,
        place,
        board_monitor: focus_target,
        all_screens,
        picks: Picks::default(),
    });

    for (index, monitor) in monitors.iter().enumerate() {
        if !focus_covers(all_screens, index, focus_target) {
            continue;
        }
        let label = focus_window_label(index);
        if app.get_webview_window(&label).is_some() {
            continue;
        }

        let window = WebviewWindowBuilder::new(
            app,
            &label,
            WebviewUrl::App(format!("index.html?focus={index}").into()),
        )
        .initialization_script(window_script(app))
        // Off by default, and with it a trackpad's pinch never reaches the
        // page at all. The board zooms itself (`useBoardView.ts`), so the
        // browser's own page zoom, which comes with it, is kept off.
        .zoom_hotkeys_enabled(true)
        .initialization_script(NO_PAGE_ZOOM)
        .title("Pinlo focus")
        .transparent(true)
        .decorations(false)
        // No frame shadow: on an undecorated window Windows draws it outside
        // the client area, so each focus window spilled a band onto the
        // screen beside it (seen on three screens).
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .focused(true)
        // Built hidden: without this, the window is created (and painted)
        // at Tauri's own default size before the physical-pixel resize
        // below ever runs, so the very first frame — and, on at least one
        // machine, every frame after it until something else forced a
        // relayout — is smaller than the monitor. The backdrop and pill
        // only cover that smaller rect, and everything outside it is a
        // plain transparent window with nothing painted into it, which is
        // exactly "shows a chunk of the screen through, not the whole
        // display" rather than a dimming/opacity bug.
        .visible(false)
        .build()
        .map_err(|e| e.to_string())?;
        ignore_lone_alt_on(&window, "focus window");

        // Positioned and sized in *physical* pixels, not through the
        // builder's `position`/`inner_size` (logical pixels) — the one thing
        // that has to be exact across mixed DPI — and done while
        // still hidden so the window's first visible frame is already the
        // right size, not a resize-in-place the user (or a screenshot) can
        // catch mid-flight.
        //
        // Moved first, then sized (found on a 150 % screen): moving
        // a window onto a monitor of another scale makes Windows rescale it,
        // so a size set before the move came out 1.5x too big there.
        let _ = window.set_position(Position::Physical(PhysicalPosition {
            x: monitor.bounds.x,
            y: monitor.bounds.y,
        }));
        let _ = window.set_size(Size::Physical(PhysicalSize {
            width: monitor.bounds.width.max(1) as u32,
            height: monitor.bounds.height.max(1) as u32,
        }));
        // Rounded by a window region, 2.5 % of the screen's shorter side,
        //  so the corners show the live desktop and a click there
        // reaches whatever is behind. Set after the size, which a region does
        // not follow. A regioned window loses DWM's frame, so Windows would
        // paint Tao's (hidden) caption over the page: suppressed here.
        #[cfg(windows)]
        if let Ok(hwnd) = window.hwnd() {
            let hwnd = hwnd.0 as isize;
            let (width, height) = (monitor.bounds.width, monitor.bounds.height);
            // A subclass can only be set from the thread that owns the window
            // (the event loop's); this runs on the hotkey's or IPC's. Queued
            // ahead of `show` below, which goes through the same loop.
            let _ = window.run_on_main_thread(move || {
                if !glass::suppress_caption(hwnd) {
                    eprintln!("focus window: could not suppress its caption");
                }
            });
            if let Err(error) =
                glass::round_window(hwnd, width, height, glass::corner_radius(width, height))
            {
                eprintln!("focus window {index}: {error}");
            }
        }
        let _ = window.show();
        // On X11 the same corners as an input shape (the page's CSS radius
        // draws them): a click in a clear corner reaches what is behind.
        // After `show`: built hidden, the window has no X window until GTK
        // realizes it, and the platform keeps the shape set across GTK's
        // own resets from then on.
        if index == focus_target {
            give_focus(&window);
        }
    }
    crate::guide::did(app, "focus");

    Ok(())
}

/// Tears down every focus window and restores the read-only layer and the
/// drawer exactly as they were before focus mode was entered.
///
/// A no-op when focus mode is not active — Esc, the pill's ✕ and a
/// dimmed-space click all call this without checking first.
#[tauri::command]
pub fn exit_focus<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    exit_focus_inner(&app)
}

fn exit_focus_inner<R: Runtime>(app: &AppHandle<R>) -> Result<(), String> {
    let focus = app.state::<FocusState>();
    let Some(session) = focus
        .session
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .take()
    else {
        return Ok(());
    };

    // Close, not hide: a hidden webview keeps WebView2's floor alive, which is
    // the exact failure ADR 0006 measures `focus-cycle.ps1` against.
    for window in app.webview_windows().into_values() {
        if window.label().starts_with(FOCUS_WINDOW_PREFIX) {
            let _ = window.close();
        }
    }

    apply_overlay_visibility(app, session.overlay_was_visible);
    // The Drawer comes back unless the tray's `Toggle Drawer` hid it.
    //  Read from that choice, not from the host's report: a
    // snapshot that lags its command queue, so an exit and a quick re-entry
    // once recorded it hidden, and the next exit left it hidden until Pinlo
    // restarted.
    let _ = set_drawer_visible(app.clone(), !drawer_hidden(app));
    if session.main_window_was_visible {
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.show();
        }
    }
    refresh(app);
    let _ = app.emit(FOCUS_EXITED_EVENT, ());

    Ok(())
}

/// Keeps the browser's page zoom off in a window that takes a pinch: run
/// before the page, so there is no moment without it, and anywhere in the
/// window (the bar, a note). The page still gets the events; Ctrl Alt and a
/// number are the editor's.
const NO_PAGE_ZOOM: &str = r#"
addEventListener("wheel", (e) => { if (e.ctrlKey) e.preventDefault(); }, { capture: true, passive: false });
addEventListener("keydown", (e) => {
  if (e.ctrlKey && !e.altKey && ["0", "+", "=", "-", "_"].includes(e.key)) e.preventDefault();
}, { capture: true });
"#;

/// What one focus window (`index.html?focus=<monitor>`) shows: on the board's
/// screen, the bar and its place's cards; on any other ("every screen"), the
/// glass alone.
///
/// A place's cards are its notes wherever their squares sit: the Desktop
/// board holds the notes shown on desktop, an app's board the notes attached
/// to it (directly or by an attachment tag) or shown on desktop: the
/// overlay's own rule (`on_desktop_or_bound`).
#[tauri::command]
pub fn focus_notes<R: Runtime>(
    app: AppHandle<R>,
    monitor: usize,
) -> Result<FocusNotesResponse, String> {
    let monitors = pinlo_platform::monitors().map_err(|e| e.to_string())?;
    let target = monitors
        .get(monitor)
        .ok_or_else(|| format!("no monitor at index {monitor}"))?
        .clone();

    let (place, board_monitor, entry_app, open_note_id, foreground_app, all_screens) = {
        let session = app.state::<FocusState>();
        let session = session.session.lock().unwrap_or_else(|e| e.into_inner());
        match session.as_ref() {
            Some(s) => (
                s.place.clone(),
                Some(s.board_monitor),
                s.entry_app.clone(),
                s.open_note_id
                    .clone()
                    .filter(|_| s.open_monitor == Some(monitor)),
                s.foreground_app.clone(),
                s.all_screens,
            ),
            None => (
                DESKTOP_PLACE.to_string(),
                None,
                None,
                None,
                String::new(),
                false,
            ),
        }
    };
    // Outside a session (the IPC tests, or a page reloaded after exit) the
    // primary screen holds the board.
    let primary_index = monitors.iter().position(|m| m.is_primary).unwrap_or(0);
    let bar = board_monitor.unwrap_or(primary_index) == monitor;
    let board = bar || all_screens;

    let state = app.state::<AppState>();
    let picks = focus_picks(&app.state::<FocusState>());
    let mut places = board_places(&state, entry_app.as_ref());
    let picked = picks
        .as_ref()
        .map(|picks| list_picks(&mut places, picks))
        .unwrap_or_default();
    let place_label = places
        .iter()
        .find(|p| p.place == place)
        .map_or_else(|| place_label_of(&place), |p| p.label.clone());

    let screens = all_screens.then(|| ScreenPick {
        this: screen_key(&target),
        is_bar: bar,
        connected: monitors.iter().filter_map(screen_key).collect(),
    });
    let frame = BoardFrame::of(&target);
    let notes = match &picks {
        _ if !board => Vec::new(),
        Some(picks) => picked_cards(&state, picks, &frame, screens.as_ref())?,
        None => board_cards(&state, &place, &frame, screens.as_ref())?,
    };

    Ok(FocusNotesResponse {
        notes,
        board,
        bar,
        all_screens,
        others: if all_screens {
            other_screens(&monitors, monitor)
        } else {
            Vec::new()
        },
        place,
        place_label,
        places,
        picks: picked,
        monitor: target.bounds,
        scale: target.scale,
        open_note_id,
        foreground_app,
    })
}

/// The place a board reads and writes for `place`: an app's board under the
/// spelling its layout was saved with, whatever the case it came in.
fn board_place(state: &AppState, place: String) -> String {
    state.store.board_place_for(&place).unwrap_or(place)
}

/// A place's label when no note names its app: "Desktop", or the app's
/// name ([`app_name`]).
fn place_label_of(place: &str) -> String {
    match place.strip_prefix("app:") {
        Some(target) => app_name(target),
        None => "Desktop".to_string(),
    }
}

/// The places the chip offers: Desktop, the app that was in front when focus
/// mode opened, then every app a note or an attachment tag is attached to,
/// A–Z by label.
fn board_places(state: &AppState, entry_app: Option<&Attachment>) -> Vec<FocusPlace> {
    // Keyed by the lower-cased target, so an app is one place however its
    // .exe name was cased where it was attached; the first spelling
    // seen names the place.
    let mut apps: BTreeMap<String, (String, String)> = BTreeMap::new();
    let notes = state
        .store
        .list_notes(&NoteFilter {
            state: NoteState::Active,
            ..Default::default()
        })
        .unwrap_or_default();
    let tags = state.store.list_tags().unwrap_or_default();
    let attachments = notes
        .iter()
        .filter_map(|note| note.attachment())
        .chain(tags.iter().filter_map(|tag| tag.attachment()));
    for attached in attachments {
        apps.entry(attached.target.to_ascii_lowercase())
            .or_insert((attached.target, attached.label));
    }

    // Each app's notes, attached directly or by a tag, each note
    // counted once however many ways it is attached.
    let links = state.store.list_note_tags().unwrap_or_default();
    let mut counts: HashMap<String, usize> = HashMap::new();
    for target in note_apps(&notes, &tags, &links).into_values().flatten() {
        *counts.entry(target).or_default() += 1;
    }
    let app_place_of = |target: &str, stored: Option<&str>| FocusPlace {
        place: board_place(state, app_place(target)),
        label: place_name(target, stored),
        icon: installed_app(target).and_then(|app| app.icon),
        count: counts
            .get(&target.to_ascii_lowercase())
            .copied()
            .unwrap_or(0),
    };

    let mut places = vec![FocusPlace {
        place: DESKTOP_PLACE.to_string(),
        label: "Desktop".to_string(),
        icon: None,
        count: notes.iter().filter(|note| note.on_desktop).count(),
    }];
    if let Some(entry) = entry_app {
        // A name a note stored wins over the one guessed now.
        let stored = apps
            .remove(&entry.target.to_ascii_lowercase())
            .map(|(_, label)| label);
        places.push(app_place_of(
            &entry.target,
            stored.as_deref().or(Some(entry.label.as_str())),
        ));
    }
    let mut rest: Vec<FocusPlace> = apps
        .into_values()
        .map(|(target, label)| app_place_of(&target, Some(&label)))
        .collect();
    rest.sort_by_key(|p| p.label.to_lowercase());
    places.extend(rest);
    places
}

/// The apps each note is attached to, directly or by a tag, as lower-cased
/// targets (an .exe name is the same whatever its case).
fn note_apps(
    notes: &[Note],
    tags: &[Tag],
    links: &[pinlo_core::model::NoteTag],
) -> HashMap<String, BTreeSet<String>> {
    let tag_targets: HashMap<&str, String> = tags
        .iter()
        .filter_map(|tag| {
            let target = tag.attached_target.as_ref()?;
            Some((tag.id.as_str(), target.to_ascii_lowercase()))
        })
        .collect();
    let mut apps: HashMap<String, BTreeSet<String>> = notes
        .iter()
        .map(|note| {
            let own = note.attached_target.iter().map(|t| t.to_ascii_lowercase());
            (note.id.clone(), own.collect())
        })
        .collect();
    for link in links {
        if let (Some(set), Some(target)) = (
            apps.get_mut(&link.note_id),
            tag_targets.get(link.tag_id.as_str()),
        ) {
            set.insert(target.clone());
        }
    }
    apps
}

/// The picks as `places` spells them. A picked app that has just lost its
/// last note is no longer one of the places: it is put back, holding none,
/// so Filter still has its row to untick.
fn list_picks(places: &mut Vec<FocusPlace>, picks: &Picks) -> Vec<String> {
    let mut spelled = Vec::with_capacity(picks.places.len());
    for pick in &picks.places {
        if let Some(listed) = places.iter().find(|p| p.place.eq_ignore_ascii_case(pick)) {
            spelled.push(listed.place.clone());
            continue;
        }
        places.push(FocusPlace {
            place: pick.clone(),
            label: place_label_of(pick),
            icon: pick
                .strip_prefix("app:")
                .and_then(installed_app)
                .and_then(|app| app.icon),
            count: 0,
        });
        spelled.push(pick.clone());
    }
    spelled
}

/// The notes of every picked place, each once, in the board's order: an
/// app's are those attached to it (directly or by a tag), and the desktop's
/// come only when it is ticked too, unlike an app's own
/// board, which always has them.
fn picked_notes(state: &AppState, picks: &Picks) -> Result<Vec<Note>, String> {
    let store = &state.store;
    let notes = store
        .list_notes(&NoteFilter {
            state: NoteState::Active,
            sort: NoteSort::PinnedThenUpdated,
            ..Default::default()
        })
        .map_err(|e| e.to_string())?;
    let tags = store.list_tags().map_err(|e| e.to_string())?;
    let links = store.list_note_tags().map_err(|e| e.to_string())?;
    let apps = note_apps(&notes, &tags, &links);
    let wanted: BTreeSet<String> = picks
        .apps()
        .into_iter()
        .map(str::to_ascii_lowercase)
        .collect();
    Ok(notes
        .into_iter()
        .filter(|note| {
            (picks.desktop() && note.on_desktop)
                || apps
                    .get(&note.id)
                    .is_some_and(|own| !own.is_disjoint(&wanted))
        })
        .collect())
}

/// The picked places' cards on one board: in fresh rows, but for those moved
/// since the first tick.
fn picked_cards(
    state: &AppState,
    picks: &Picks,
    frame: &BoardFrame,
    screens: Option<&ScreenPick>,
) -> Result<Vec<FocusNote>, String> {
    let notes = picked_notes(state, picks)?;
    Ok(lay_out(
        state,
        notes,
        &picks.spots,
        &picks.apps(),
        frame,
        screens,
    ))
}

/// A place's cards, placed in the board window's CSS px: each where it was
/// left on this board (V12), or, never placed here, in the row under the bar.
fn board_cards(
    state: &AppState,
    place: &str,
    frame: &BoardFrame,
    screens: Option<&ScreenPick>,
) -> Result<Vec<FocusNote>, String> {
    let notes = state
        .store
        .list_notes(&board_filter(place, NoteSort::PinnedThenUpdated))
        .map_err(|e| e.to_string())?;
    let layout: HashMap<String, pinlo_core::BoardPosition> = state
        .store
        .board_layout(place)
        .map_err(|e| e.to_string())?
        .into_iter()
        .map(|p| (p.note_id.clone(), p))
        .collect();
    let app: Vec<&str> = place.strip_prefix("app:").into_iter().collect();
    Ok(lay_out(state, notes, &layout, &app, frame, screens))
}

/// Notes as a board's cards: at their spots in `layout`, or on the shelves
/// under the bar. `apps` are the board's own, for the "Also in" chip.
fn lay_out(
    state: &AppState,
    notes: Vec<Note>,
    layout: &HashMap<String, pinlo_core::BoardPosition>,
    apps: &[&str],
    frame: &BoardFrame,
    screens: Option<&ScreenPick>,
) -> Vec<FocusNote> {
    let context = VisualContext::load(state);
    // Every screen: this window's cards are the ones left on it,
    // and the bar's screen keeps the rest.
    let notes: Vec<Note> = notes
        .into_iter()
        .filter(|note| {
            screens.is_none_or(|pick| {
                pick.shows(layout.get(&note.id).and_then(|spot| spot.screen.as_deref()))
            })
        })
        .collect();

    // A card's size here: the one it was given, inside the board's limits (a
    // size stored by an earlier build may not be), else its own default.
    let size_of = |note: &Note| match layout.get(&note.id) {
        Some(pinlo_core::BoardPosition {
            w: Some(w),
            h: Some(h),
            ..
        }) => card_size_within((*w, *h)),
        _ => default_card_size(note),
    };
    // Never-placed cards flow onto shelves by their own sizes, around the
    // cards placed on this window.
    let placed: Vec<(i32, i32, i32, i32)> = notes
        .iter()
        .filter_map(|note| {
            let spot = layout.get(&note.id)?;
            let (x, y) = spot_within((spot.x, spot.y));
            let (w, h) = size_of(note);
            Some((x, y, w, h))
        })
        .collect();
    let unplaced_sizes: Vec<(i32, i32)> = notes
        .iter()
        .filter(|note| !layout.contains_key(&note.id))
        .map(default_card_size)
        .collect();
    let shelf = frame.shelf_spots(&unplaced_sizes, &placed);
    let mut unplaced = 0usize;
    let mut cards = Vec::with_capacity(notes.len());
    for note in notes {
        let spot = layout.get(&note.id);
        let size = size_of(&note);
        let (x, y) = match spot {
            Some(spot) => spot_within((spot.x, spot.y)),
            None => {
                unplaced += 1;
                shelf[unplaced - 1]
            }
        };
        let (x, y) = frame.place(x, y);
        let tags = context.tags.get(&note.id).map(Vec::as_slice).unwrap_or(&[]);
        let also_in = attached_app(&note, tags, apps);
        cards.push(FocusNote {
            card: CardRect {
                x,
                y,
                width: f64::from(size.0),
                height: f64::from(size.1),
            },
            also_in,
            placed: spot.is_some(),
            note,
        });
    }
    cards
}

/// A never-resized card's size: the board's, or for a note with pictures
///  one shaped by its first picture with room for a few lines
/// under it, inside the board's resize limits (520 × 440). A locked note's
/// card shows a lock and no pictures, so it is the board's size.
fn default_card_size(note: &Note) -> (i32, i32) {
    let Some(first) = note.images.first().filter(|_| !note.locked) else {
        return BOARD_CARD_SIZE;
    };
    let width = 280;
    let aspect = (first.height as f64 / first.width.max(1) as f64).clamp(0.5, 1.3);
    let picture = (f64::from(width - 16) * aspect).round() as i32;
    // The band (29), the picture, then the title and two lines (about 84).
    (width, (29 + 8 + picture + 84).min(440))
}

/// The app a note is attached to, by label, for its "Also in" chip: one of
/// this board's apps when the note is attached to it (directly or by a tag),
/// else its own attachment, else its first attachment tag's (A–Z).
fn attached_app(note: &Note, tags: &[Tag], board_apps: &[&str]) -> Option<String> {
    let mut attached: Vec<Attachment> = note.attachment().into_iter().collect();
    attached.extend(tags.iter().filter_map(Tag::attachment));
    let here = attached.iter().position(|a| {
        board_apps
            .iter()
            .any(|app| a.target.eq_ignore_ascii_case(app))
    });
    attached.into_iter().nth(here.unwrap_or(0)).map(|a| a.label)
}

/// Switches the board's place (the chip): that place alone, so whatever was
/// ticked in Filter is let go. The page reloads its cards after.
#[tauri::command]
pub fn set_focus_place<R: Runtime>(app: AppHandle<R>, place: String) -> Result<(), String> {
    if !pinlo_core::model::is_board_place(&place) {
        return Err(format!("not a board place: {place}"));
    }
    let place = board_place(&app.state::<AppState>(), place);
    let focus = app.state::<FocusState>();
    {
        let mut session = focus.session.lock().unwrap_or_else(|e| e.into_inner());
        match session.as_mut() {
            Some(session) => {
                session.place = place;
                session.picks = Picks::default();
            }
            None => return Err("focus mode is not open".into()),
        }
    }
    // Every screen follows the bar's place.
    let _ = app.emit(BOARD_CHANGED_EVENT, ());
    Ok(())
}

/// Ticks or unticks one place in Filter: the board shows the ticked places'
/// notes together, or, with none left, the drop-down's place again. One at a
/// time, so two quick ticks can't lose one another. The page reloads after.
#[tauri::command]
pub fn pick_focus_place<R: Runtime>(
    app: AppHandle<R>,
    place: String,
    on: bool,
) -> Result<(), String> {
    pick_place(&app.state::<FocusState>(), place, on)?;
    let _ = app.emit(BOARD_CHANGED_EVENT, ());
    Ok(())
}

fn pick_place(focus: &FocusState, place: String, on: bool) -> Result<(), String> {
    if !pinlo_core::model::is_board_place(&place) {
        return Err(format!("not a board place: {place}"));
    }
    let mut session = focus.session.lock().unwrap_or_else(|e| e.into_inner());
    match session.as_mut() {
        Some(session) => session.picks.set(place, on),
        None => return Err("focus mode is not open".into()),
    }
    Ok(())
}

/// Saves where a card was left on the board (dragged or resized), in the
/// board window's CSS px: stored for the session's place (V12), never on the
/// note's desktop square. With places ticked in Filter it is only remembered
/// for the session ([`Picks`]).
#[tauri::command]
pub fn move_board_card<R: Runtime>(
    app: AppHandle<R>,
    monitor: usize,
    note_id: String,
    x: f64,
    y: f64,
    width: Option<f64>,
    height: Option<f64>,
) -> Result<(), String> {
    let (frame, screen) = board_screen(monitor)?;
    let spot = BoardSpot {
        note_id,
        x,
        y,
        width,
        height,
    };
    let state = app.state::<AppState>();
    let focus = app.state::<FocusState>();
    let moved_screen = save_card(&state, &focus, &frame, screen, spot)?;
    crate::guide::did(&app, "board-moved");
    // A card that changed screens leaves one window and joins another: every
    // focus window reloads.
    if moved_screen && focus_all_screens(&app) {
        let _ = app.emit(BOARD_CHANGED_EVENT, ());
    }
    Ok(())
}

/// One card left at `spot`: saved for the session's place, or only
/// remembered with places ticked. Whether it is on another screen now.
fn save_card(
    state: &AppState,
    focus: &FocusState,
    frame: &BoardFrame,
    screen: Option<String>,
    spot: BoardSpot,
) -> Result<bool, String> {
    let place = focus_place(focus);
    let picks = focus_picks(focus);
    check_on_shown_board(
        state,
        &place,
        picks.as_ref(),
        std::slice::from_ref(&spot.note_id),
    )?;
    let mut spot = spot.stored(&place, frame, screen)?;
    let earlier = match &picks {
        Some(picks) => picks.spots.get(&spot.note_id).cloned(),
        None => state
            .store
            .board_layout(&place)
            .map_err(|e| e.to_string())?
            .into_iter()
            .find(|p| p.note_id == spot.note_id),
    };
    let moved_screen = earlier.as_ref().is_none_or(|p| p.screen != spot.screen);
    // A drag alone keeps the size the card was given here: found in F1.4 s4,
    // a resized card that was then moved went back to the default size.
    if spot.w.is_none() {
        if let Some(earlier) = &earlier {
            spot.w = earlier.w;
            spot.h = earlier.h;
        }
    }
    if picks.is_some() {
        keep_picked_spots(focus, vec![spot], &[]);
    } else {
        state
            .store
            .set_board_position(&spot)
            .map_err(|e| e.to_string())?;
    }
    Ok(moved_screen)
}

/// One card's spot as the board sends it: the board window's CSS px, and a
/// size when it has one here.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BoardSpot {
    pub note_id: String,
    pub x: f64,
    pub y: f64,
    #[serde(default)]
    pub width: Option<f64>,
    #[serde(default)]
    pub height: Option<f64>,
}

impl BoardSpot {
    /// The spot as stored: inside the board's reach and its card limits;
    ///  refused when a value is not a number.
    fn stored(
        self,
        place: &str,
        frame: &BoardFrame,
        screen: Option<String>,
    ) -> Result<pinlo_core::BoardPosition, String> {
        let numbers = [Some(self.x), Some(self.y), self.width, self.height];
        if numbers.into_iter().flatten().any(|n| !n.is_finite()) {
            return Err("a card's spot and size must be numbers".into());
        }
        let (x, y) = spot_within(frame.store(self.x, self.y));
        let size = self
            .width
            .zip(self.height)
            .map(|(w, h)| card_size_within((w.round() as i32, h.round() as i32)));
        Ok(pinlo_core::BoardPosition {
            place: place.to_string(),
            note_id: self.note_id,
            x,
            y,
            w: size.map(|s| s.0),
            h: size.map(|s| s.1),
            screen,
        })
    }
}

/// The notes a place's board holds: what [`board_cards`] lists.
fn board_filter(place: &str, sort: NoteSort) -> NoteFilter {
    NoteFilter {
        state: NoteState::Active,
        sort,
        app_target: place.strip_prefix("app:").map(str::to_string),
        on_desktop_or_bound: true,
        ..Default::default()
    }
}

/// Refuses a spot for a note that isn't on `place`'s board (B16:
/// "This week", on no board, was given a spot on the desktop's).
fn check_on_board(state: &AppState, place: &str, note_ids: &[String]) -> Result<(), String> {
    if note_ids.is_empty() {
        return Ok(());
    }
    let notes = state
        .store
        .list_notes(&board_filter(place, NoteSort::default()))
        .map_err(|e| e.to_string())?;
    check_among(&notes, note_ids)
}

/// [`check_on_board`] for the board as it is shown: the picked places' while
/// any are ticked, else `place`'s.
fn check_on_shown_board(
    state: &AppState,
    place: &str,
    picks: Option<&Picks>,
    note_ids: &[String],
) -> Result<(), String> {
    match picks {
        Some(picks) => check_among(&picked_notes(state, picks)?, note_ids),
        None => check_on_board(state, place, note_ids),
    }
}

/// Refuses a spot for a note that isn't one of the board's `notes`.
fn check_among(notes: &[Note], note_ids: &[String]) -> Result<(), String> {
    let on_board: HashSet<&str> = notes.iter().map(|note| note.id.as_str()).collect();
    match note_ids.iter().find(|id| !on_board.contains(id.as_str())) {
        Some(id) => Err(format!("note {id} is not on this board")),
        None => Ok(()),
    }
}

/// The session's place, or the desktop's outside one (the IPC tests).
fn focus_place(focus: &FocusState) -> String {
    focus
        .session
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .as_ref()
        .map_or_else(|| DESKTOP_PLACE.to_string(), |s| s.place.clone())
}

/// The session's picks, while any place is ticked in Filter.
fn focus_picks(focus: &FocusState) -> Option<Picks> {
    focus
        .session
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .as_ref()
        .map(|s| s.picks.clone())
        .filter(|picks| !picks.places.is_empty())
}

/// Remembers where the picked places' cards were left, for this session, and
/// forgets the `cleared` ones' spots.
fn keep_picked_spots(
    focus: &FocusState,
    spots: Vec<pinlo_core::BoardPosition>,
    cleared: &[String],
) {
    let mut session = focus.session.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(session) = session.as_mut() {
        for id in cleared {
            session.picks.spots.remove(id);
        }
        for spot in spots {
            session.picks.spots.insert(spot.note_id.clone(), spot);
        }
    }
}

/// A monitor's board frame and its screen key, for a card saved there.
fn board_screen(monitor: usize) -> Result<(BoardFrame, Option<String>), String> {
    let monitors = pinlo_platform::monitors().map_err(|e| e.to_string())?;
    monitors
        .get(monitor)
        .map(|m| (BoardFrame::of(m), screen_key(m)))
        .ok_or_else(|| format!("no monitor at index {monitor}"))
}

/// What a card remembers its screen by: the device path, which keeps when
/// Windows renumbers the screens, or the device name where there is none.
fn screen_key(monitor: &Monitor) -> Option<String> {
    [&monitor.id, &monitor.name]
        .into_iter()
        .find(|key| !key.is_empty())
        .cloned()
}

/// Which cards a window shows with focus mode on every screen:
/// the ones left on its screen; the bar's screen also keeps the cards left
/// nowhere yet and those whose screen is unplugged.
pub(crate) struct ScreenPick {
    pub this: Option<String>,
    pub is_bar: bool,
    pub connected: Vec<String>,
}

impl ScreenPick {
    pub fn shows(&self, screen: Option<&str>) -> bool {
        match screen {
            Some(key) if self.connected.iter().any(|c| c == key) => {
                self.this.as_deref() == Some(key)
            }
            _ => self.is_bar,
        }
    }
}

/// Whether the open session is on every screen.
fn focus_all_screens<R: Runtime>(app: &AppHandle<R>) -> bool {
    app.state::<FocusState>()
        .session
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .as_ref()
        .is_some_and(|s| s.all_screens)
}

/// Where a card dragged off window `source` would land: the focus window
/// under the pointer (`covered` says which screens have one), and the
/// pointer in that window's CSS px. `None` over the source's own screen, a
/// gap between screens, or a screen with no focus window.
pub(crate) fn drop_point(
    monitors: &[Monitor],
    cursor: (f64, f64),
    source: usize,
    covered: impl Fn(usize) -> bool,
) -> Option<(usize, f64, f64)> {
    let (x, y) = cursor;
    let target = monitors
        .iter()
        .position(|m| m.bounds.contains(x.round() as i32, y.round() as i32))?;
    if target == source || !covered(target) {
        return None;
    }
    let m = &monitors[target];
    let scale = scale_of(m);
    Some((
        target,
        (x - f64::from(m.bounds.x)) / scale,
        (y - f64::from(m.bounds.y)) / scale,
    ))
}

/// A rectangle in a window's CSS px.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct CssRect {
    pub left: f64,
    pub top: f64,
    pub right: f64,
    pub bottom: f64,
}

fn scale_of(monitor: &Monitor) -> f64 {
    if monitor.scale > 0.0 {
        monitor.scale
    } else {
        1.0
    }
}

/// Every screen but `this`, in that one's CSS px from its corner.
fn other_screens(monitors: &[Monitor], this: usize) -> Vec<CssRect> {
    let Some(here) = monitors.get(this) else {
        return Vec::new();
    };
    let scale = scale_of(here);
    let css = |at: i32, origin: i32| f64::from(at - origin) / scale;
    monitors
        .iter()
        .enumerate()
        .filter(|(index, _)| *index != this)
        .map(|(_, m)| CssRect {
            left: css(m.bounds.x, here.bounds.x),
            top: css(m.bounds.y, here.bounds.y),
            right: css(m.bounds.x + m.bounds.width, here.bounds.x),
            bottom: css(m.bounds.y + m.bounds.height, here.bounds.y),
        })
        .collect()
}

/// A point in `source`'s CSS px as a virtual-screen pixel, past its edges too.
fn screen_point(monitors: &[Monitor], source: usize, x: f64, y: f64) -> Option<(f64, f64)> {
    let m = monitors.get(source)?;
    let scale = scale_of(m);
    Some((
        f64::from(m.bounds.x) + x * scale,
        f64::from(m.bounds.y) + y * scale,
    ))
}

/// Gives every focus window but `source` (and `except`) the card being
/// dragged, with the pointer in that window's CSS px, so the part of it that
/// is over that screen is drawn there. `None` takes it away.
fn relay_ghost<R: Runtime>(
    app: &AppHandle<R>,
    monitors: &[Monitor],
    source: usize,
    ghost: Option<&BoardGhost>,
    except: Option<usize>,
) {
    let point = ghost.and_then(|ghost| screen_point(monitors, source, ghost.x, ghost.y));
    for (index, m) in monitors.iter().enumerate() {
        let label = focus_window_label(index);
        if index == source || except == Some(index) || app.get_webview_window(&label).is_none() {
            continue;
        }
        let here = ghost.zip(point).map(|(ghost, (x, y))| BoardGhost {
            x: (x - f64::from(m.bounds.x)) / scale_of(m),
            y: (y - f64::from(m.bounds.y)) / scale_of(m),
            ..ghost.clone()
        });
        let _ = app.emit_to(&label, BOARD_GHOST_EVENT, here);
    }
}

/// A card dragged across screens: the pointer (`x`, `y`, CSS px of the
/// window it comes from, then of the one it is sent to), where the card was
/// held (`grab_x`, `grab_y`, board units), its size, and what the page needs
/// to draw it (passed on as it is).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BoardGhost {
    pub note_id: String,
    #[serde(default)]
    pub x: f64,
    #[serde(default)]
    pub y: f64,
    pub grab_x: f64,
    pub grab_y: f64,
    pub width: f64,
    pub height: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub face: Option<serde_json::Value>,
}

/// While a dragged card is past its window's edge (every screen on): the
/// other windows draw what is over them. `ghost: null`: it is back.
#[tauri::command]
pub fn board_drag_hover<R: Runtime>(
    app: AppHandle<R>,
    monitor: usize,
    ghost: Option<BoardGhost>,
) -> Result<(), String> {
    if !focus_all_screens(&app) {
        return Ok(());
    }
    let monitors = pinlo_platform::monitors().map_err(|e| e.to_string())?;
    relay_ghost(&app, &monitors, monitor, ghost.as_ref(), None);
    Ok(())
}

/// A card let go outside its window: if the pointer is over another
/// screen's focus window, that window takes the card (it saves the spot,
/// which moves the card to its screen) and this returns true; otherwise
/// false, and the card goes back. Every other window stops drawing it; the
/// one that takes it does so itself once its board has the card.
#[tauri::command]
pub fn board_drag_drop<R: Runtime>(
    app: AppHandle<R>,
    monitor: usize,
    ghost: BoardGhost,
) -> Result<bool, String> {
    if !focus_all_screens(&app) {
        return Ok(false);
    }
    let monitors = pinlo_platform::monitors().map_err(|e| e.to_string())?;
    let landing = screen_point(&monitors, monitor, ghost.x, ghost.y).and_then(|point| {
        drop_point(&monitors, point, monitor, |i| {
            app.get_webview_window(&focus_window_label(i)).is_some()
        })
    });
    relay_ghost(&app, &monitors, monitor, None, landing.map(|(i, _, _)| i));
    let Some((target, x, y)) = landing else {
        return Ok(false);
    };
    let arrival = BoardGhost { x, y, ..ghost };
    app.emit_to(
        focus_window_label(target),
        BOARD_CARD_ARRIVED_EVENT,
        arrival,
    )
    .map_err(|e| e.to_string())?;
    Ok(true)
}

/// Saves a whole board at once: Tidy's columns, or its Undo, which
/// also forgets the spots of cards that had none before (`cleared`, back to
/// the row). All or nothing, for the session's place; with places ticked in
/// Filter, only remembered for the session ([`Picks`]).
#[tauri::command]
pub fn set_board_layout<R: Runtime>(
    app: AppHandle<R>,
    monitor: usize,
    positions: Vec<BoardSpot>,
    cleared: Vec<String>,
) -> Result<(), String> {
    let (frame, screen) = board_screen(monitor)?;
    save_layout(
        &app.state::<AppState>(),
        &app.state::<FocusState>(),
        &frame,
        screen,
        positions,
        &cleared,
    )
}

fn save_layout(
    state: &AppState,
    focus: &FocusState,
    frame: &BoardFrame,
    screen: Option<String>,
    positions: Vec<BoardSpot>,
    cleared: &[String],
) -> Result<(), String> {
    let place = focus_place(focus);
    let picks = focus_picks(focus);
    let ids: Vec<String> = positions.iter().map(|spot| spot.note_id.clone()).collect();
    check_on_shown_board(state, &place, picks.as_ref(), &ids)?;
    let positions: Vec<pinlo_core::BoardPosition> = positions
        .into_iter()
        .map(|spot| spot.stored(&place, frame, screen.clone()))
        .collect::<Result<_, _>>()?;
    if picks.is_some() {
        keep_picked_spots(focus, positions, cleared);
        return Ok(());
    }
    state
        .store
        .set_board_layout(&place, &positions, cleared)
        .map_err(|e| e.to_string())
}

/// Leaves focus mode from the board: the "Focus is on" card's × (`overlay: true`) drops
/// the glass and leaves the click-through squares; ✕ (`overlay: false`)
/// closes the board and turns the overlay off too.
/// Either way Pinlo stays in the tray, as it was.
#[tauri::command]
pub fn leave_focus<R: Runtime>(app: AppHandle<R>, overlay: bool) -> Result<(), String> {
    exit_focus_inner(&app)?;
    apply_overlay_visibility(&app, overlay);
    Ok(())
}

/// The page's own "I have painted" signal — cold/warm start is measured as
/// hotkey-press to this call, not to window creation, because window creation
/// finishing says nothing about whether WebView2 has actually rendered
/// anything yet.
#[tauri::command]
pub fn focus_ready<R: Runtime>(app: AppHandle<R>, monitor: usize) -> Result<(), String> {
    let elapsed_ms = app
        .state::<FocusState>()
        .session
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .as_ref()
        .map(|session| session.entered_at.elapsed().as_millis());

    if let Some(ms) = elapsed_ms {
        println!("focus-ready: monitor {monitor} painted {ms} ms after enter_focus");
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Where a note made now belongs
// ---------------------------------------------------------------------------
//
// The Drawer's quick paper was retired in F1.8:
//  the Drawer's New note opens the full New note window.

/// The app a note made now belongs to (the New note window, focus mode), or
/// `None` for the desktop: nothing in front, the desktop itself
/// ([`is_desktop`]), or Pinlo's own window, which counts as no app, as the
/// status card already counts it. Written in this
/// platform's vocabulary (`pinlo_platform::CURRENT_PLATFORM`).
pub fn paper_place(
    identifier: &str,
    window_title: &str,
    own_exe: Option<&str>,
) -> Option<Attachment> {
    let id = identifier.trim();
    if id.is_empty() || own_exe.is_some_and(|own| own.eq_ignore_ascii_case(id)) {
        return None;
    }
    if is_desktop(id, window_title) {
        return None;
    }
    Some(Attachment {
        platform: pinlo_platform::CURRENT_PLATFORM.into(),
        target: id.to_string(),
        label: app_name(id),
    })
}

/// Whether the window in front is the desktop itself rather than an app:
/// Explorer's "Program Manager", or an Explorer window with no title.
fn is_desktop(identifier: &str, window_title: &str) -> bool {
    let title = window_title.trim();
    identifier.eq_ignore_ascii_case("explorer.exe")
        && (title.is_empty() || title == "Program Manager")
}

/// The name an app is shown by: its own ([`known_app_name`]), else the label
/// made from the identifier (`code.exe` → "Code").
fn app_name(identifier: &str) -> String {
    known_app_name(identifier).unwrap_or_else(|| app_label(identifier))
}

/// An app's own name, when it is known: the Start menu's for its .exe, from
/// the installed apps read at start-up. It is the name "Attach to…" already
/// shows, and needs no path to the .exe.
fn known_app_name(identifier: &str) -> Option<String> {
    installed_app(identifier)
        .map(|app| app.name)
        .filter(|name| !name.trim().is_empty())
}

/// A board place's name: the app's own, else the one a note or
/// tag stored, else the label made from its .exe. A guessed name never
/// replaces a stored one.
fn place_name(target: &str, stored: Option<&str>) -> String {
    known_app_name(target)
        .or_else(|| {
            stored
                .map(str::trim)
                .filter(|label| !label.is_empty())
                .map(str::to_string)
        })
        .unwrap_or_else(|| app_label(target))
}

/// The installed app whose .exe is `identifier` (any case), from the list
/// already read: this never reads it, so a board waits on nothing.
fn installed_app(identifier: &str) -> Option<pinlo_platform::apps::InstalledApp> {
    let exe = pinlo_platform::apps::exe_name(identifier.trim());
    INSTALLED_APPS
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .as_ref()?
        .1
        .iter()
        .find(|app| pinlo_platform::apps::exe_name(&app.exe).eq_ignore_ascii_case(exe))
        .cloned()
}

// ---------------------------------------------------------------------------
// New note from anywhere (Ctrl Shift Alt N)
// ---------------------------------------------------------------------------
//
// The main app's New note form (F1.2's Add overlay) in a transient webview of
// its own, `index.html?compose=1`, over the screen the pointer is on (ADR 0012
// part 2's transient role). Placed where it is made: over the desktop it
// starts with Show on desktop on; over an app, the note is attached to that
// app (`paper_place`). Since F1.8 it is also the Drawer's New note, and a
// square's note opens its View here (`open_note_on_desktop`). While focus
// mode is open, the board opens its own New note instead.

/// The New note window's label.
pub const NEW_NOTE_LABEL: &str = "new-note";
/// Asks the Focused board to open its New note (Ctrl Shift Alt N in focus mode).
pub const FOCUS_NEW_NOTE_EVENT: &str = "pinlo://focus-new-note";

/// The New note window's address: where the note was made, as query
/// parameters the page reads (`desktop`, the app's `attach` / `label`).
pub fn new_note_url(attach: Option<&Attachment>, on_desktop: bool) -> String {
    let mut url = String::from("index.html?compose=1");
    url.push_str(if on_desktop {
        "&desktop=1"
    } else {
        "&desktop=0"
    });
    if let Some(app) = attach {
        url.push_str("&attach=");
        url.push_str(&encode_query(&app.target));
        url.push_str("&label=");
        url.push_str(&encode_query(&app.label));
    }
    url
}

/// Percent-encodes a query value (everything but unreserved characters).
fn encode_query(value: &str) -> String {
    value
        .bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                (b as char).to_string()
            }
            _ => format!("%{b:02X}"),
        })
        .collect()
}

/// Opens the New note window over the pointer's screen, or brings back the
/// one already up; in focus mode, asks the board to open its own.
pub fn open_new_note<R: Runtime>(app: &AppHandle<R>) -> Result<(), String> {
    let focus_open = app
        .state::<FocusState>()
        .session
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .is_some();
    if focus_open {
        let _ = app.emit(FOCUS_NEW_NOTE_EVENT, ());
        return Ok(());
    }
    if let Some(window) = app.get_webview_window(NEW_NOTE_LABEL) {
        let _ = window.show();
        give_focus(&window);
        return Ok(());
    }

    // Sampled before the window takes the foreground for itself.
    let report = app
        .state::<SurfaceState>()
        .with_host(|host| host.report())
        .unwrap_or_default();
    let own = std::env::current_exe()
        .ok()
        .and_then(|path| path.file_name().map(|n| n.to_string_lossy().into_owned()));
    let attach = paper_place(
        &report.foreground_app,
        &report.foreground_window_title,
        own.as_deref(),
    );
    let on_desktop = attach.is_none();
    // A new note floats: a window of the form's own size,
    // moved and resized, with nothing blurred behind it. A square's note
    // (`open_note_on_desktop`) keeps the full-screen overlay.
    let url = format!("{}{FLOAT_PARAM}", new_note_url(attach.as_ref(), on_desktop));
    build_new_note_window(app, &url)
}

/// What marks the New note window as floating, in its address.
const FLOAT_PARAM: &str = "&float=1";

/// How long a floating New note window waits, hidden, for its page to size
/// it (`fit_new_note`) before it is shown anyway, so a page that fails still
/// shows its error rather than an invisible window.
const FLOAT_SHOW_FALLBACK: std::time::Duration = std::time::Duration::from_secs(3);

/// The window's title, which screen readers and window lists read:
///  a note shown over the desktop is "Pinlo note", not a new one.
/// Never the note's own title, which would put its text in a window list.
fn form_window_title(url: &str) -> &'static str {
    if url.contains("&note=") {
        "Pinlo note"
    } else {
        "Pinlo new note"
    }
}

/// The New note window itself, over the pointer's screen's work area. It
/// also shows a note over the desktop; its title says which.
///
/// A floating one (a new note, `FLOAT_PARAM`) is resizable, Tauri's own
/// borders taking the edges of the frameless window, and starts hidden over
/// the work area: its page works out the form's size from there and asks
/// for it (`fit_new_note`), which centres and shows it.
fn build_new_note_window<R: Runtime>(app: &AppHandle<R>, url: &str) -> Result<(), String> {
    let floating = url.contains(FLOAT_PARAM);
    let monitors = pinlo_platform::monitors().map_err(|e| e.to_string())?;
    let pointer = app.cursor_position().ok();
    let screen = pointer
        .and_then(|p| {
            monitors
                .iter()
                .find(|m| m.bounds.contains(p.x.round() as i32, p.y.round() as i32))
        })
        .or_else(|| monitors.iter().find(|m| m.is_primary))
        .or_else(|| monitors.first())
        .ok_or("no monitors reported")?;
    let area = screen.work_area;

    let window = WebviewWindowBuilder::new(app, NEW_NOTE_LABEL, WebviewUrl::App(url.into()))
        .initialization_script(window_script(app))
        .title(form_window_title(url))
        .transparent(true)
        .decorations(false)
        // Floating, Windows draws the panel's shadow, and with it the
        // window's resize zone sits on and just outside its edge, as any
        // window's does; without it, Tauri's zone is the window's outer 8 px
        // (it sat away from the corner).
        .shadow(floating)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(floating)
        // No taskbar button to bring a minimised one back from.
        .minimizable(false)
        .focused(true)
        // Built hidden, moved then sized in physical pixels (ADR 0006's first
        // bug, and F1.4 s2's 150 % one).
        .visible(false)
        // The page takes dropped pictures itself (as the main window).
        .disable_drag_drop_handler()
        .build()
        .map_err(|e| e.to_string())?;
    ignore_lone_alt_on(&window, "New note window");
    let _ = window.set_position(Position::Physical(PhysicalPosition {
        x: area.x,
        y: area.y,
    }));
    let _ = window.set_size(Size::Physical(PhysicalSize {
        width: area.width.max(1) as u32,
        height: area.height.max(1) as u32,
    }));

    // However it goes, the main window catches up with the new note (it
    // reloads on this event).
    let handle = app.clone();
    window.on_window_event(move |event| {
        if matches!(event, tauri::WindowEvent::Destroyed) {
            let _ = handle.emit(DESKTOP_FORM_CLOSED_EVENT, ());
        }
    });
    if floating {
        let handle = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(FLOAT_SHOW_FALLBACK);
            if let Some(window) = handle.get_webview_window(NEW_NOTE_LABEL) {
                if !window.is_visible().unwrap_or(true) {
                    let _ = window.show();
                    give_focus(&window);
                }
            }
        });
        return Ok(());
    }
    let _ = window.show();
    give_focus(&window);
    Ok(())
}

/// How long the floating New note window takes to grow or shrink between
/// Simple and Complex ("smooth and fast").
const FLOAT_SWITCH: Duration = Duration::from_millis(170);

/// Sizes the floating New note window to what its form asks for (CSS
/// pixels), never past its screen's work area, and sets the smallest it may
/// be resized to. Hidden (the first call), it is centred on that screen and
/// shown. Shown (a switch between Simple and Complex), its top-left corner
/// stays put and its right and bottom edges move, over `FLOAT_SWITCH` when
/// `animate` (keeping its centre moved it a long way, in
/// one jump); it moves only if the new size would cross the screen's edge.
/// Resolves once the window has its new size.
#[tauri::command]
pub async fn fit_new_note<R: Runtime>(
    app: AppHandle<R>,
    width: f64,
    height: f64,
    min_width: f64,
    min_height: f64,
    animate: Option<bool>,
) -> Result<(), String> {
    let Some(window) = app.get_webview_window(NEW_NOTE_LABEL) else {
        return Ok(());
    };
    let scale = window.scale_factor().map_err(|e| e.to_string())?;
    // The page, not the frame: with Windows' shadow the frame has invisible
    // resize borders round it, `border` to its left and top, `extra` in all.
    let position = window.inner_position().map_err(|e| e.to_string())?;
    let size = window.inner_size().map_err(|e| e.to_string())?;
    let frame = window.outer_position().map_err(|e| e.to_string())?;
    let outer = window.outer_size().map_err(|e| e.to_string())?;
    let border = (position.x - frame.x, position.y - frame.y);
    let extra = (
        outer.width as i32 - size.width as i32,
        outer.height as i32 - size.height as i32,
    );
    let current = Rect {
        x: position.x,
        y: position.y,
        width: size.width as i32,
        height: size.height as i32,
    };
    let (cx, cy) = (
        current.x + current.width / 2,
        current.y + current.height / 2,
    );
    let monitors = pinlo_platform::monitors().map_err(|e| e.to_string())?;
    let work = monitors
        .iter()
        .find(|m| m.bounds.contains(cx, cy))
        .or_else(|| monitors.iter().find(|m| m.is_primary))
        .or_else(|| monitors.first())
        .ok_or("no monitors reported")?
        .work_area;
    let shown = window.is_visible().unwrap_or(false);
    let physical = |css: f64| (css.max(1.0) * scale).round() as i32;
    let fitted = fit_float_window(
        work,
        shown.then_some(current),
        physical(width),
        physical(height),
    );
    // The floor is the frame's: Tao gives Windows the size asked for as the
    // smallest frame, borders and all, so they are added here, or the page
    // could be made 14 px narrower than its form at the floor
    // ("Save note" clipped). Never larger than the screen.
    let floor = Size::Physical(PhysicalSize {
        width: (physical(min_width).min(work.width.max(1)) + extra.0) as u32,
        height: (physical(min_height).min(work.height.max(1)) + extra.1) as u32,
    });
    // Set first when the window is already at least that big, so a smaller
    // form's floor does not stop the window shrinking to it; otherwise last,
    // so a bigger one does not snap the window to it before it grows.
    let floor_now = physical(min_width) <= current.width && physical(min_height) <= current.height;
    if floor_now {
        let _ = window.set_min_size(Some(floor));
    }
    if shown && animate.unwrap_or(false) && current != fitted {
        let start = Instant::now();
        let moving = window.clone();
        tauri::async_runtime::spawn_blocking(move || loop {
            let t = start.elapsed().as_secs_f64() / FLOAT_SWITCH.as_secs_f64();
            if t >= 1.0 {
                break;
            }
            place_float_window(
                &moving,
                float_switch_step(current, fitted, t),
                border,
                extra,
            );
            thread::sleep(Duration::from_millis(8));
        })
        .await
        .map_err(|e| e.to_string())?;
    }
    place_float_window(&window, fitted, border, extra);
    if !floor_now {
        let _ = window.set_min_size(Some(floor));
    }
    if !shown {
        let _ = window.show();
        give_focus(&window);
    }
    Ok(())
}

/// Puts the floating window's page at `rect`: its frame is `border` up and
/// left of it and `extra` bigger (Windows' invisible resize borders).
fn place_float_window<R: Runtime>(
    window: &WebviewWindow<R>,
    rect: Rect,
    border: (i32, i32),
    extra: (i32, i32),
) {
    let frame = Rect {
        x: rect.x - border.0,
        y: rect.y - border.1,
        width: rect.width + extra.0,
        height: rect.height + extra.1,
    };
    #[cfg(windows)]
    if let Ok(hwnd) = window.hwnd() {
        if pinlo_platform::place_window(hwnd.0 as isize, frame) {
            return;
        }
    }
    let _ = window.set_size(Size::Physical(PhysicalSize {
        width: rect.width as u32,
        height: rect.height as u32,
    }));
    let _ = window.set_position(Position::Physical(PhysicalPosition {
        x: frame.x,
        y: frame.y,
    }));
}

/// Where a floating window of `width` x `height` goes on a screen's work
/// area: its top-left corner where `around` (the window as it is) has its,
/// or centred on the work area the first time; no bigger than the work area,
/// and moved back inside it if it would cross an edge.
fn fit_float_window(work: Rect, around: Option<Rect>, width: i32, height: i32) -> Rect {
    let width = width.clamp(1, work.width.max(1));
    let height = height.clamp(1, work.height.max(1));
    let (x, y) = match around {
        Some(window) => (window.x, window.y),
        None => (
            work.x + (work.width - width) / 2,
            work.y + (work.height - height) / 2,
        ),
    };
    Rect {
        x: x.clamp(work.x, work.x + work.width - width),
        y: y.clamp(work.y, work.y + work.height - height),
        width,
        height,
    }
}

/// The window `t` of the way (0 to 1) from `from` to `to`, eased out: quick
/// to start, settling gently.
fn float_switch_step(from: Rect, to: Rect, t: f64) -> Rect {
    let eased = 1.0 - (1.0 - t.clamp(0.0, 1.0)).powi(3);
    let mix = |a: i32, b: i32| a + ((b - a) as f64 * eased).round() as i32;
    Rect {
        x: mix(from.x, to.x),
        y: mix(from.y, to.y),
        width: mix(from.width, to.width),
        height: mix(from.height, to.height),
    }
}

/// Closes the New note window (saved, discarded, or Esc). Close, not hide:
/// a hidden webview keeps WebView2's floor alive.
#[tauri::command]
pub fn close_new_note<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    if let Some(window) = app.get_webview_window(NEW_NOTE_LABEL) {
        window.close().map_err(|e| e.to_string())?;
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Tray and hotkeys
// ---------------------------------------------------------------------------

/// The tray menu, in order: id, label, and the shortcut shown beside it.
/// Open Pinlo first, the three switches named alike as
/// toggles, and every item with keys shows them, as New note did.
const TRAY_ITEMS: [(&str, &str, Option<&str>); 6] = [
    ("open", "Open Pinlo", None),
    ("new-note", "New note", Some(NEW_NOTE_SHORTCUT)),
    ("focus", "Toggle Focus Mode", Some(FOCUS_SHORTCUT)),
    (
        "overlay",
        "Toggle Desktop Notes",
        Some(OVERLAY_TOGGLE_SHORTCUT),
    ),
    ("drawer", "Toggle Drawer", Some(DRAWER_SHORTCUT)),
    ("quit", "Quit", None),
];

pub fn install_tray(app: &AppHandle) -> tauri::Result<()> {
    use tauri::menu::{IsMenuItem, Menu, MenuItem};
    use tauri::tray::TrayIconBuilder;

    let items = TRAY_ITEMS
        .iter()
        .map(|(id, label, keys)| MenuItem::with_id(app, *id, *label, true, *keys))
        .collect::<tauri::Result<Vec<_>>>()?;
    let refs: Vec<&dyn IsMenuItem<_>> = items.iter().map(|item| item as _).collect();
    let menu = Menu::with_items(app, &refs)?;

    let mut builder = TrayIconBuilder::with_id("pinlo")
        .tooltip("Pinlo")
        .menu(&menu)
        .show_menu_on_left_click(true)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "new-note" => {
                if let Err(error) = open_new_note(app) {
                    eprintln!("could not open the New note window from the tray: {error}");
                }
            }
            "focus" => toggle_focus(app),
            "overlay" => {
                let _ = toggle_overlay(app.clone());
            }
            "drawer" => toggle_drawer_hidden(app),
            "open" => show_main_window(app),
            "quit" => app.exit(0),
            _ => {}
        });

    // The frame drawn for the tray's size (Tauri's own picture is the first
    // in icon.ico, whatever the screen's scale).
    if let Some((rgba, side)) = pinlo_platform::app_icon::tray_icon_rgba() {
        builder = builder.icon(tauri::image::Image::new_owned(rgba, side, side));
    } else if let Some(icon) = app.default_window_icon().cloned() {
        builder = builder.icon(icon);
    }
    builder.build(app)?;
    Ok(())
}

/// The main window's taskbar icon from the exe's own, at its screen's sizes
/// rather than Tauri's one stretched picture (the logo
/// was soft), and again when the window moves to a screen of another scale.
fn sharpen_icon_on<R: Runtime>(window: &WebviewWindow<R>) {
    #[cfg(windows)]
    {
        let sharpen = |window: &WebviewWindow<R>| {
            if let Ok(hwnd) = window.hwnd() {
                let hwnd = hwnd.0 as isize;
                let _ = window.run_on_main_thread(move || {
                    if !pinlo_platform::app_icon::sharpen_window_icon(hwnd) {
                        eprintln!("main window: the exe's icon could not be set");
                    }
                });
            }
        };
        sharpen(window);
        let again = window.clone();
        window.on_window_event(move |event| {
            if matches!(event, tauri::WindowEvent::ScaleFactorChanged { .. }) {
                sharpen(&again);
            }
        });
    }
}

/// Opens the main window, creating it if this was an ambient start.
///
/// The main window is built here rather than declared in `tauri.conf.json`
/// because a declared window is created at startup, and creating it starts
/// WebView2 — about 240 MB of fixed overhead, in child processes, whether or
/// not the window is visible. An ambient Pinlo has to have *no webview at
/// all*, or ADR 0001's whole argument evaporates and the budget check passes
/// on a technicality.
///
/// `decorations(false)`: the OS title bar and border are gone, and
/// `TitleBar.tsx` draws its own drag region and − □ × instead. This is the
/// only window that loses its decorations for a title strip of its own.
/// `resizable(true)`
/// still has to carry the whole job of edge-resize, Win+arrow snap and
/// double-click-maximise with no OS frame doing any of it for free; that is
/// what U0's done-when checks by hand.
pub fn show_main_window<R: Runtime>(app: &AppHandle<R>) {
    open_main_window(app, None);
}

/// Opens `id` in the main window's View overlay — the target of a click
/// on a square. An open window is told by event; a closed one is created
/// knowing the note, since an event sent before its page listens is lost.
pub fn open_note_in_main<R: Runtime>(app: &AppHandle<R>, id: &str) {
    if app.get_webview_window("main").is_some() {
        open_main_window(app, None);
        let _ = app.emit_to("main", OPEN_NOTE_EVENT, id);
    } else {
        open_main_window(app, Some(id));
    }
}

/// A square's Set emoji…: the main window, on that note's Edit form
/// with its emoji field focused.
pub fn open_note_emoji_in_main<R: Runtime>(app: &AppHandle<R>, id: &str) {
    if app.get_webview_window("main").is_some() {
        open_main_window(app, None);
        let _ = app.emit_to("main", OPEN_NOTE_EMOJI_EVENT, id);
    } else {
        open_main_window_for(app, Some(id), true);
    }
}

/// The script every window this file builds runs first: which platform's
/// vocabulary attachments are written in (`ui/src/lib/platform.ts` reads it
/// synchronously, before the first render). A compile-time constant, so the
/// UI and the shell cannot disagree.
fn platform_script() -> String {
    format!(
        "window.__PINLO_PLATFORM__ = \"{}\";",
        pinlo_platform::CURRENT_PLATFORM
    )
}

/// What every window this file builds runs before its page: the platform
/// ([`platform_script`]), and the theme and faces this profile's settings
/// hold, which `ui/src/store/theme.ts` falls back to when the webview's own
/// storage has none. That storage is kept per identifier, so after a
/// restore into a new data folder it starts empty while the
/// settings came across; without this the first window would write its
/// defaults back over them. Only known words are written into the script.
pub(crate) fn window_script<R: Runtime>(app: &AppHandle<R>) -> String {
    let read = |key| {
        app.try_state::<AppState>()
            .and_then(|state| state.store.get_setting(key).ok().flatten())
    };
    appearance_script(
        read(settings::APPEARANCE_THEME).as_deref(),
        read(settings::APPEARANCE_TYPEFACE).as_deref(),
    )
}

fn appearance_script(theme: Option<&str>, typeface: Option<&str>) -> String {
    let theme = match theme {
        Some("light") => "light",
        Some("dark") => "dark",
        _ => "system",
    };
    let typeface = match typeface {
        Some("outfit") => "outfit",
        _ => "comfortaa",
    };
    format!(
        "{} window.__PINLO_APPEARANCE__ = {{ theme: \"{theme}\", typeface: \"{typeface}\" }};",
        platform_script()
    )
}

/// The script that hands a just-created main window the note to open
/// (`lib/openNote.ts` reads it once). Only an id of the store's own shape
/// is ever written into script text.
fn open_note_script(id: &str, emoji: bool) -> Option<String> {
    let safe = is_store_id(id);
    let emoji = if emoji {
        " window.__PINLO_OPEN_NOTE_EMOJI__ = true;"
    } else {
        ""
    };
    safe.then(|| format!("window.__PINLO_OPEN_NOTE__ = \"{id}\";{emoji}"))
}

/// An id of the store's own shape (a UUID: letters, digits, `-`, `_`), the
/// only kind ever written into a script or an address.
fn is_store_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// How a square's note opens over the desktop.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DesktopNote {
    /// Its View (a click on a square or an open card, Open note).
    View,
    /// Its Edit form (a click on its peek).
    Edit,
    /// Its Edit form at the emoji field (Set emoji…).
    Emoji,
}

/// The New note window's address for a square's note: its View over
/// the desktop, its Edit form, or Edit at the emoji field.
fn desktop_note_url(id: &str, mode: DesktopNote) -> Option<String> {
    is_store_id(id).then(|| {
        format!(
            "index.html?compose=1&note={id}{}",
            match mode {
                DesktopNote::View => "",
                DesktopNote::Edit => "&edit=1",
                DesktopNote::Emoji => "&emoji=1",
            }
        )
    })
}

/// A click on a square, an open card or a peek, and the square's Open note
/// and Set emoji…: the note's View (or Edit) over
/// the desktop, in the New note window's slot, rather than in the main
/// window. Edit is a key away there, Simple and Complex alike; closing it is
/// back to the desktop. One such window at a time: an open one (a New note
/// being written, another note) is brought forward rather than replaced,
/// so nothing typed in it is lost.
pub fn open_note_on_desktop<R: Runtime>(app: &AppHandle<R>, id: &str, mode: DesktopNote) {
    let Some(url) = desktop_note_url(id, mode) else {
        return;
    };
    if let Some(window) = app.get_webview_window(NEW_NOTE_LABEL) {
        let _ = window.show();
        give_focus(&window);
        return;
    }
    if let Err(error) = build_new_note_window(app, &url) {
        eprintln!("could not open note {id} over the desktop: {error}");
    } else {
        crate::guide::did(app, "opened");
    }
}

/// A lone Alt puts a frameless window into Windows' menu mode, and while that
/// loop runs the event loop every Pinlo webview shares stops answering: one
/// Alt in the main window (#4) or in a focus window, the quick paper (since
/// retired) or the New note window stalled every page until the window lost
/// activation. Every webview window Pinlo builds goes through this. The
/// subclass must be set from the thread that owns the window; callers run on
/// the tray's, a hotkey's or IPC's, so it is queued there (ahead of a `show`
/// that follows, which goes through the same loop).
pub(crate) fn ignore_lone_alt_on<R: Runtime>(window: &WebviewWindow<R>, what: &'static str) {
    // Menu mode is Windows' own; elsewhere a lone Alt does nothing to a window.
    #[cfg(windows)]
    if let Ok(hwnd) = window.hwnd() {
        let hwnd = hwnd.0 as isize;
        let _ = window.run_on_main_thread(move || {
            if !keymenu::ignore_lone_alt(hwnd) {
                eprintln!("{what}: could not ignore a lone Alt");
            }
        });
    }
}

fn open_main_window<R: Runtime>(app: &AppHandle<R>, open_note: Option<&str>) {
    open_main_window_for(app, open_note, false);
}

fn open_main_window_for<R: Runtime>(app: &AppHandle<R>, open_note: Option<&str>, emoji: bool) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        give_focus(&window);
        return;
    }

    let mut builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
        .initialization_script(window_script(app));
    if let Some(script) = open_note.and_then(|id| open_note_script(id, emoji)) {
        builder = builder.initialization_script(&script);
    }
    match builder
        .title("Pinlo")
        .inner_size(1000.0, 720.0)
        .min_inner_size(480.0, 400.0)
        .resizable(true)
        .decorations(false)
        .center()
        // Tauri's file-drop handler stops every drag inside a
        // Windows webview — a card dragged to the sidebar went nowhere. Off,
        // the page's own drop events carry dropped pictures (NoteForm).
        .disable_drag_drop_handler()
        .build()
    {
        Ok(window) => {
            ignore_lone_alt_on(&window, "main window");
            sharpen_icon_on(&window);
            give_focus(&window);
        }
        Err(error) => eprintln!("the main window could not be opened: {error}"),
    }
}

/// Registers the focus/overlay-toggle hotkeys.
///
/// O1 renames what these do (see [`FOCUS_SHORTCUT`]/[`OVERLAY_TOGGLE_SHORTCUT`]'s
/// own doc comment) but keeps two shortcuts rather than one: `Ctrl+Shift+Alt+G`
/// and `Ctrl+Shift+Alt+H` are now both toggles, but two different ones — focus mode and
/// the read-only layer are two different things to get in and out of, and a
/// single shared toggle would be ambiguous about which one it means.
pub fn install_hotkeys(app: &AppHandle) -> Result<(), String> {
    use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

    let focus: Shortcut = FOCUS_SHORTCUT
        .parse()
        .map_err(|e| format!("bad focus shortcut: {e:?}"))?;
    let overlay: Shortcut = OVERLAY_TOGGLE_SHORTCUT
        .parse()
        .map_err(|e| format!("bad overlay-toggle shortcut: {e:?}"))?;
    let new_note: Shortcut = NEW_NOTE_SHORTCUT
        .parse()
        .map_err(|e| format!("bad new-note shortcut: {e:?}"))?;
    let drawer: Shortcut = DRAWER_SHORTCUT
        .parse()
        .map_err(|e| format!("bad find-the-drawer shortcut: {e:?}"))?;

    app.plugin(
        tauri_plugin_global_shortcut::Builder::new()
            .with_handler(move |app, shortcut, event| {
                // Only on press: a hotkey that also fires on release toggles
                // twice per keystroke.
                if event.state() != ShortcutState::Pressed {
                    return;
                }
                if shortcut == &focus {
                    toggle_focus(app);
                } else if shortcut == &overlay {
                    let _ = toggle_overlay(app.clone());
                } else if shortcut == &new_note {
                    if let Err(error) = open_new_note(app) {
                        eprintln!("could not open a new note: {error}");
                    }
                } else if shortcut == &drawer {
                    find_drawer(app);
                }
            })
            .build(),
    )
    .map_err(|e| format!("global-shortcut plugin: {e}"))?;

    // Each on its own: one taken by another app must not stop the others.
    let manager = app.global_shortcut();
    let mut failed = Vec::new();
    for (shortcut, name) in [
        (focus, FOCUS_SHORTCUT),
        (overlay, OVERLAY_TOGGLE_SHORTCUT),
        (new_note, NEW_NOTE_SHORTCUT),
        (drawer, DRAWER_SHORTCUT),
    ] {
        if let Err(e) = manager.register(shortcut) {
            failed.push(format!("{name} could not be registered: {e}"));
            if let Some(taken) = app.try_state::<TakenShortcuts>() {
                taken
                    .0
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .push(name.to_string());
            }
        }
    }
    if failed.is_empty() {
        Ok(())
    } else {
        Err(failed.join("; "))
    }
}

/// Shows the keyboard focus on `window` (the notes must be immediately
/// typeable).
fn give_focus<R: Runtime>(window: &WebviewWindow<R>) {
    let _ = window.set_focus();
}

#[cfg(test)]
mod tests {
    use super::*;
    use pinlo_core::model::ChecklistItem;
    use pinlo_core::{NoteDraft, SqliteStore};

    fn store() -> SqliteStore {
        SqliteStore::open_in_memory().unwrap()
    }

    #[test]
    fn the_tray_opens_pinlo_first_and_shows_each_items_keys() {
        // New note with its keys, Open Pinlo above it, the switches as toggles, and the
        // keys of every item that has them.
        assert_eq!(
            TRAY_ITEMS,
            [
                ("open", "Open Pinlo", None),
                ("new-note", "New note", Some(NEW_NOTE_SHORTCUT)),
                ("focus", "Toggle Focus Mode", Some(FOCUS_SHORTCUT)),
                (
                    "overlay",
                    "Toggle Desktop Notes",
                    Some(OVERLAY_TOGGLE_SHORTCUT)
                ),
                ("drawer", "Toggle Drawer", Some(DRAWER_SHORTCUT)),
                ("quit", "Quit", None),
            ]
        );
    }

    /// The tray can hide the Drawer, and the find-the-Drawer
    /// keys sit beside the other three.
    #[test]
    fn the_tray_can_hide_the_drawer_and_a_shortcut_finds_it() {
        assert!(TRAY_ITEMS.iter().any(|(id, _, _)| *id == "drawer"));
        let keys = [
            FOCUS_SHORTCUT,
            OVERLAY_TOGGLE_SHORTCUT,
            NEW_NOTE_SHORTCUT,
            DRAWER_SHORTCUT,
        ];
        let distinct: HashSet<&str> = keys.into_iter().collect();
        assert_eq!(distinct.len(), 4);
        assert!(DRAWER_SHORTCUT
            .parse::<tauri_plugin_global_shortcut::Shortcut>()
            .is_ok());
    }

    /// A lone Alt in any of Pinlo's frameless webviews (the main
    /// window, the focus windows, the New note window; the quick paper's until
    /// F1.8 retired it) put
    /// it into menu mode and stalled every page until it lost activation.
    /// Each window this file builds must go through `ignore_lone_alt_on`.
    #[test]
    fn every_webview_window_ignores_a_lone_alt() {
        let source = include_str!("surfaces.rs");
        let code = &source[..source.find("#[cfg(test)]\nmod tests").unwrap()];
        let built = code.matches("WebviewWindowBuilder::new(").count();
        let guarded = code.matches("ignore_lone_alt_on(&window").count();
        assert_eq!(built, 3, "the main, focus and New note windows");
        assert_eq!(guarded, built, "a window built without the lone-Alt guard");
        // And each is told its platform before its page runs.
        let told = code
            .matches(".initialization_script(window_script(app))")
            .count();
        assert_eq!(told, built, "a window built without the platform script");
        // One that takes a pinch must not zoom its page with it.
        assert_eq!(code.matches(".zoom_hotkeys_enabled(true)").count(), 1);
        assert_eq!(
            code.matches(".initialization_script(NO_PAGE_ZOOM)").count(),
            1
        );
    }

    /// Every window this file focuses goes through `give_focus`, so there
    /// is one place that decides how.
    #[test]
    fn every_focus_goes_through_give_focus() {
        let source = include_str!("surfaces.rs");
        let code = &source[..source.find("#[cfg(test)]\nmod tests").unwrap()];
        assert_eq!(
            code.matches(".set_focus()").count(),
            1,
            "only inside `give_focus`"
        );
    }

    fn monitors() -> Vec<pinlo_platform::Monitor> {
        vec![pinlo_platform::Monitor {
            name: "DISPLAY1".into(),
            id: String::new(),
            bounds: Rect::new(0, 0, 1920, 1080),
            work_area: Rect::new(0, 0, 1920, 1032),
            scale: 1.0,
            is_primary: true,
        }]
    }

    /// Two screens side by side: 1920 wide at 100 %, then 2560 wide at 150 %.
    fn two_screens() -> Vec<pinlo_platform::Monitor> {
        let mut screens = monitors();
        screens[0].id = "path-1".into();
        screens.push(pinlo_platform::Monitor {
            name: "DISPLAY2".into(),
            id: "path-2".into(),
            bounds: Rect::new(1920, 0, 2560, 1440),
            work_area: Rect::new(1920, 0, 2560, 1392),
            scale: 1.5,
            is_primary: false,
        });
        screens
    }

    /// Three screens as on a real desk: the left one at 150 % and higher up.
    /// A point past a window's edge is the next screen's, whatever the
    /// scales, and each window knows where the others are.
    #[test]
    fn a_drag_crosses_screens_of_different_scales() {
        let mut screens = monitors();
        screens[0].bounds = Rect::new(-4480, -521, 2560, 1600);
        screens[0].scale = 1.5;
        for x in [-1920, 0] {
            let mut screen = monitors().remove(0);
            screen.bounds = Rect::new(x, 0, 1920, 1080);
            screens.push(screen);
        }
        let all = |_: usize| true;
        let over = |source, x, y| {
            drop_point(
                &screens,
                screen_point(&screens, source, x, y).unwrap(),
                source,
                all,
            )
        };
        // From the centre, 30 px past its left edge.
        let (target, x, y) = over(1, -30.0, 450.0).unwrap();
        assert_eq!(target, 0);
        assert!((x - 2530.0 / 1.5).abs() < 0.01 && (y - 971.0 / 1.5).abs() < 0.01);
        // And back, from the left one's own px; and on to the right.
        assert_eq!(over(0, 2590.0 / 1.5, 971.0 / 1.5).unwrap().0, 1);
        assert_eq!(over(1, 1950.0, 450.0), Some((2, 30.0, 450.0)));
        assert_eq!(over(1, 900.0, 450.0), None);

        let beside = other_screens(&screens, 1);
        assert_eq!(beside.len(), 2);
        assert_eq!((beside[0].right, beside[1].left), (0.0, 1920.0));
        assert_eq!((beside[0].top, beside[0].bottom), (-521.0, 1079.0));
    }

    /// With focus mode on every screen, each window shows the
    /// cards left on its screen; the bar's keeps the unplaced ones and those
    /// whose screen is gone.
    #[test]
    fn every_screen_shows_its_own_cards_and_the_bar_keeps_the_rest() {
        let connected = vec!["path-1".to_string(), "path-2".to_string()];
        let bar = ScreenPick {
            this: Some("path-1".into()),
            is_bar: true,
            connected: connected.clone(),
        };
        let other = ScreenPick {
            this: Some("path-2".into()),
            is_bar: false,
            connected,
        };
        assert!(bar.shows(Some("path-1")) && !other.shows(Some("path-1")));
        assert!(other.shows(Some("path-2")) && !bar.shows(Some("path-2")));
        assert!(
            bar.shows(None) && !other.shows(None),
            "never placed: the bar's"
        );
        assert!(bar.shows(Some("unplugged")) && !other.shows(Some("unplugged")));
        assert_eq!(screen_key(&two_screens()[0]).as_deref(), Some("path-1"));
        assert_eq!(
            screen_key(&monitors()[0]).as_deref(),
            Some("DISPLAY1"),
            "no path: the name"
        );
    }

    /// A card let go over the other screen lands there, in that window's CSS
    /// px; over its own screen, or a screen with no focus window, nowhere.
    #[test]
    fn a_card_dropped_over_another_screen_lands_in_its_css_px() {
        let screens = two_screens();
        let all = |_: usize| true;
        assert_eq!(
            drop_point(&screens, (1920.0 + 300.0, 150.0), 0, all),
            Some((1, 200.0, 100.0)),
            "150 %: physical px / 1.5"
        );
        assert_eq!(
            drop_point(&screens, (500.0, 500.0), 1, all),
            Some((0, 500.0, 500.0))
        );
        assert_eq!(
            drop_point(&screens, (500.0, 500.0), 0, all),
            None,
            "its own screen"
        );
        assert_eq!(
            drop_point(&screens, (2000.0, 50.0), 0, |i| i == 0),
            None,
            "no window there"
        );
        assert_eq!(
            drop_point(&screens, (9000.0, 50.0), 0, all),
            None,
            "off every screen"
        );
    }

    #[test]
    fn an_unplaced_note_is_auto_tiled_and_a_placed_one_is_not() {
        let store = store();
        let note = store.create_note(NoteDraft::simple("A", "")).unwrap();

        let context = VisualContext::default();
        let tiled = to_visual(&note, 0, &monitors(), &context);
        assert_eq!(tiled.rect, auto_place(&monitors(), 0, (56, 56)));

        let moved = store
            .update_note(NotePatch::move_on_overlay(&note.id, 700, 400))
            .unwrap();
        let placed = to_visual(&moved, 0, &monitors(), &context);
        assert_eq!(placed.rect, Rect::new(700, 400, 56, 56), "a 56 px square");
    }

    #[test]
    fn a_square_on_a_scaled_monitor_is_56_px_times_its_scale() {
        let mut screens = monitors();
        screens.push(pinlo_platform::Monitor {
            name: "DISPLAY2".into(),
            id: String::new(),
            bounds: Rect::new(-2560, -251, 2560, 1600),
            work_area: Rect::new(-2560, -251, 2560, 1552),
            scale: 1.5,
            is_primary: false,
        });
        let store = store();
        let note = store.create_note(NoteDraft::simple("A", "")).unwrap();
        let moved = store
            .update_note(NotePatch::move_on_overlay(&note.id, -1000, 100))
            .unwrap();
        let visual = to_visual(&moved, 0, &screens, &VisualContext::default());
        assert_eq!((visual.rect.width, visual.rect.height), (84, 84));
    }

    #[test]
    fn a_note_kept_open_is_drawn_as_its_card_at_its_saved_size() {
        let store = store();
        let note = store
            .create_note(NoteDraft::simple("Groceries", "milk"))
            .unwrap();
        store
            .update_note(NotePatch::move_on_overlay(&note.id, 700, 400))
            .unwrap();
        let square = to_visual(
            &store.get_note(&note.id).unwrap().unwrap(),
            0,
            &monitors(),
            &VisualContext::default(),
        );
        assert!(square.card.is_none(), "a square until kept open");

        let open = store
            .update_note(NotePatch {
                overlay_open: Some(true),
                ..NotePatch::for_note(&note.id)
            })
            .unwrap();
        let card = to_visual(&open, 0, &monitors(), &VisualContext::default())
            .card
            .expect("an open card");
        assert_eq!((card.scale, card.size), (1.0, None), "fits its content");
        assert!(!card.full_strength, "fades with the rest until set");

        let full = store
            .update_note(NotePatch {
                overlay_full: Some(true),
                ..NotePatch::for_note(&note.id)
            })
            .unwrap();
        let card = to_visual(&full, 0, &monitors(), &VisualContext::default())
            .card
            .unwrap();
        assert!(card.full_strength, "stays whole while the user types");
        let shrunk = store
            .update_note(NotePatch {
                overlay_open: Some(false),
                ..NotePatch::for_note(&note.id)
            })
            .unwrap();
        assert!(
            to_visual(&shrunk, 0, &monitors(), &VisualContext::default())
                .card
                .is_none(),
            "a square fades as ever, whatever its card's setting"
        );
        store
            .update_note(NotePatch {
                overlay_open: Some(true),
                overlay_full: Some(false),
                ..NotePatch::for_note(&note.id)
            })
            .unwrap();

        let resized = store
            .update_note(NotePatch::resize_on_overlay(&note.id, 300, 200))
            .unwrap();
        let card = to_visual(&resized, 0, &monitors(), &VisualContext::default())
            .card
            .unwrap();
        assert_eq!(card.size, Some((300, 200)));
    }

    #[test]
    fn a_note_with_pictures_is_a_square_of_its_face_and_its_card_shows_one_at_a_time() {
        let store = store();
        let mut draft = NoteDraft::simple("Mocha", "");
        draft.emoji = Some("(╯°□°)╯︵ ┻━┻".into());
        let note = store.create_note(draft).unwrap();
        let picture = |id: &str, w, h| pinlo_core::model::NoteImage {
            id: id.into(),
            file: format!("{id}.png"),
            width: w,
            height: h,
        };
        let note = store
            .update_note(NotePatch {
                images: Some(vec![picture("a", 800, 400)]),
                overlay_open: Some(true),
                overlay_x: Some(700),
                overlay_y: Some(400),
                ..NotePatch::for_note(&note.id)
            })
            .unwrap();
        let context = VisualContext {
            images_dir: "C:/pinlo/images".into(),
            ..Default::default()
        };
        let visual = to_visual(&note, 0, &monitors(), &context);
        assert_eq!(visual.pictures.len(), 1);
        assert_eq!(
            visual.pictures[0].path,
            std::path::Path::new("C:/pinlo/images").join("a.png")
        );
        // The square is its face (the kaomoji's longer square), never a
        // picture; only the open card shows pictures.
        assert!(visual.thumb.is_none(), "no picture on the square");
        assert_eq!(visual.rect.width, 140, "the kaomoji's long square");
        assert_eq!(visual.card.as_ref().unwrap().aspect, Some(0.5));
        assert_eq!(visual.peek.summary, "1 picture");

        // Three: the card shows the one it was left on, and knows how many.
        let three = store
            .update_note(NotePatch {
                images: Some(vec![
                    picture("a", 800, 400),
                    picture("b", 300, 600),
                    picture("c", 500, 500),
                ]),
                overlay_picture: Some(1),
                ..NotePatch::for_note(&note.id)
            })
            .unwrap();
        let visual = to_visual(&three, 0, &monitors(), &context);
        assert_eq!(visual.pictures.len(), 1, "one at a time");
        assert!(visual.pictures[0].path.ends_with("b.png"));
        let card = visual.card.as_ref().unwrap();
        assert_eq!((card.picture_index, card.picture_count), (1, 3));
        // The frame stays the first picture's, so the arrows stay put as the
        // pictures change; each is fitted whole inside it.
        assert_eq!(card.aspect, Some(0.5), "the first picture's shape");
        let frame = card.size.expect("a steady frame");
        let (w, h, _) = pinlo_platform::paint::card::picture_geometry(&[(800, 400)], 1.0, None);
        assert_eq!(frame, (w as i32, h as i32));
        assert!(visual.peek.summary.starts_with("3 pictures"));
        // Left past the last (a picture removed since): the last one.
        let past = store
            .update_note(NotePatch {
                overlay_picture: Some(9),
                ..NotePatch::for_note(&note.id)
            })
            .unwrap();
        let visual = to_visual(&past, 0, &monitors(), &context);
        assert!(visual.pictures[0].path.ends_with("c.png"));
        assert_eq!(visual.card.as_ref().unwrap().picture_index, 2);
        // Showing its text: no picture, still a card that knows its count.
        let text = store
            .update_note(NotePatch {
                overlay_text: Some(true),
                ..NotePatch::for_note(&note.id)
            })
            .unwrap();
        let visual = to_visual(&text, 0, &monitors(), &context);
        assert!(
            visual.pictures.is_empty(),
            "its text, laid out as a text card"
        );
        assert_eq!(visual.card.as_ref().unwrap().picture_count, 3);
        // Locked: none of it.
        let locked = store
            .update_note(NotePatch {
                locked: Some(true),
                ..NotePatch::for_note(&note.id)
            })
            .unwrap();
        assert!(to_visual(&locked, 0, &monitors(), &context)
            .pictures
            .is_empty());
    }

    #[test]
    fn a_kaomoji_lengthens_its_square_and_an_emoji_does_not() {
        let store = store();
        let make = |face: &str| {
            let mut draft = NoteDraft::simple("Groceries", "");
            draft.emoji = Some(face.into());
            let note = store.create_note(draft).unwrap();
            store
                .update_note(NotePatch::move_on_overlay(&note.id, 700, 400))
                .unwrap()
        };
        let context = VisualContext::default();
        let long = to_visual(&make("(╯°□°)╯︵ ┻━┻"), 0, &monitors(), &context);
        assert_eq!(long.rect, Rect::new(700, 400, 140, 56));
        let emoji = to_visual(&make("🛒"), 0, &monitors(), &context);
        assert_eq!(emoji.rect, Rect::new(700, 400, 56, 56));
    }

    #[test]
    fn the_badges_follow_desktop_reminders_and_attachments_direct_or_by_tag() {
        let state = app_state();
        let note = state
            .store
            .create_note(NoteDraft::simple("Groceries", ""))
            .unwrap();
        let plain = to_visual(&note, 0, &monitors(), &VisualContext::load(&state));
        assert!(!plain.kept_on_desktop && !plain.reminder && !plain.attached);

        let kept = state
            .store
            .update_note(NotePatch {
                on_desktop: Some(true),
                ..NotePatch::for_note(&note.id)
            })
            .unwrap();
        clock_reminder(&state, &note.id, pinlo_core::model::now_ms() + 3_600_000);
        let mut tag = Tag {
            id: "t-work".into(),
            name: "work".into(),
            color: "#E8C86A".into(),
            kind: pinlo_core::model::TagKind::Manual,
            attached_platform: None,
            attached_target: None,
            attached_label: None,
        };
        tag.set_attachment(Some(pinlo_core::model::Attachment {
            platform: "windows".into(),
            target: "code.exe".into(),
            label: "Code".into(),
        }));
        let tag = state.store.upsert_tag(&tag).unwrap();
        state
            .store
            .set_note_tags(&note.id, std::slice::from_ref(&tag.id))
            .unwrap();

        let badged = to_visual(&kept, 0, &monitors(), &VisualContext::load(&state));
        assert!(badged.kept_on_desktop, "ink dot");
        assert!(badged.reminder, "bell");
        assert!(badged.attached, "code badge, through the attachment tag");
        assert_eq!(badged.peek.summary, "#work");
        assert_eq!(badged.peek.band[0].text, "Kept on desktop");
        let when = &badged.peek.band[1].text;
        assert!(
            when.starts_with("Today, ") || when.starts_with("Tomorrow, "),
            "{when}"
        );
    }

    #[test]
    fn a_locked_note_peeks_with_no_content() {
        let mut note = store()
            .create_note(NoteDraft::simple("Bank", "PIN is 1234"))
            .unwrap();
        note.locked = true;
        let peek = peek_source(&note, &[], &VisualContext::default());
        assert_eq!(peek.content, PeekContent::Locked);
        assert_eq!(peek.summary, "");
        assert_eq!(peek.title, "Bank");
    }

    #[test]
    fn a_note_of_pictures_peeks_with_them_and_a_locked_one_without() {
        // The peek shows the first three; it is given them all, so
        // it can count the rest.
        let mut note = store()
            .create_note(NoteDraft::simple("Trip photos", ""))
            .unwrap();
        note.images = (0..6)
            .map(|i| pinlo_core::model::NoteImage {
                id: format!("p{i}"),
                file: format!("p{i}.png"),
                width: 1600,
                height: 900,
            })
            .collect();
        let context = VisualContext {
            images_dir: "C:/pinlo/images".into(),
            ..Default::default()
        };
        let peek = peek_source(&note, &[], &context);
        assert_eq!(peek.pictures.len(), 6);
        assert_eq!(
            peek.pictures[0].path,
            std::path::Path::new("C:/pinlo/images").join("p0.png")
        );
        assert_eq!(
            (peek.pictures[5].width, peek.pictures[5].height),
            (1600, 900)
        );
        note.locked = true;
        assert!(peek_source(&note, &[], &context).pictures.is_empty());
    }

    #[test]
    fn reminder_times_are_worded_as_the_app_words_them() {
        let at = |y, mo, d, h, mi| {
            Local
                .with_ymd_and_hms(y, mo, d, h, mi, 0)
                .single()
                .unwrap()
                .timestamp_millis()
        };
        let now = at(2026, 10, 6, 9, 0);
        assert_eq!(
            reminder_time(at(2026, 10, 6, 18, 30), now),
            "Today, 6:30 pm"
        );
        assert_eq!(
            reminder_time(at(2026, 10, 7, 0, 5), now),
            "Tomorrow, 12:05 am"
        );
        assert_eq!(
            reminder_time(at(2026, 10, 8, 10, 0), now),
            "Thu 8 Oct, 10:00 am"
        );
        assert_eq!(
            reminder_time(at(2027, 1, 4, 12, 0), now),
            "Mon 4 Jan 2027, 12:00 pm"
        );
    }

    #[test]
    fn a_complex_notes_summary_counts_its_task_lines() {
        let mut note = store().create_note(NoteDraft::simple("Plan", "")).unwrap();
        note.kind = NoteKind::Complex;
        note.body_md = "# Plan\n- [x] book\n- [ ] pack\n  - [ ] socks".into();
        assert_eq!(summary_line(&note, &[]), "2 of 3 left");
    }

    #[test]
    fn a_checklist_note_shows_its_items_rather_than_an_empty_card() {
        let mut note = store()
            .create_note(NoteDraft::simple("Shopping", ""))
            .unwrap();
        note.checklist = vec![
            ChecklistItem {
                id: "1".into(),
                text: "milk".into(),
                done: true,
                depth: 0,
            },
            ChecklistItem {
                id: "2".into(),
                text: "eggs".into(),
                done: false,
                depth: 1,
            },
        ];

        // The peek carries the items, ticks and nesting; it draws real tick
        // boxes rather than marker characters.
        let peek = peek_source(&note, &[], &VisualContext::default());
        let PeekContent::Simple { checklist, .. } = &peek.content else {
            panic!("a Simple note peeks as Simple");
        };
        assert_eq!(checklist.len(), 2);
        assert_eq!(
            (checklist[0].text.as_str(), checklist[0].done),
            ("milk", true)
        );
        assert_eq!(
            (checklist[1].text.as_str(), checklist[1].depth),
            ("eggs", 1)
        );
        assert_eq!(peek.summary, "1 of 2 left");
    }

    #[test]
    fn a_plain_note_shows_its_body() {
        let mut note = store().create_note(NoteDraft::simple("A", "")).unwrap();
        note.body_md = "remember the milk".into();
        let peek = peek_source(&note, &[], &VisualContext::default());
        assert_eq!(
            peek.content,
            PeekContent::Simple {
                body: "remember the milk".into(),
                checklist: vec![]
            }
        );
    }

    #[test]
    fn a_colour_the_picker_could_not_produce_falls_back_rather_than_blanking_the_note() {
        let mut note = store().create_note(NoteDraft::simple("A", "")).unwrap();
        note.color = "chartreuse".into();

        let visual = to_visual(&note, 0, &monitors(), &VisualContext::default());
        assert_eq!(
            visual.color,
            Color::parse_hex(pinlo_core::model::DEFAULT_NOTE_COLOR).unwrap()
        );
    }

    #[test]
    fn every_character_the_overlay_can_emit_exists_in_the_system_font() {
        // The renderer has no font fallback, so a character absent from the
        // face is a tofu box on a note rather than a glyph borrowed from
        // somewhere else. U+2713 CHECK MARK shipped that way until a
        // screenshot caught it.
        // Since F1.4 the overlay draws in the embedded faces (the system face
        // only as a per-glyph fallback), and tick boxes are drawn, not typed.
        let Ok(fonts) = pinlo_platform::paint::FontSet::load(
            pinlo_platform::appearance::Typeface::Comfortaa,
            None,
        ) else {
            return;
        };
        let font = fonts.face(pinlo_platform::paint::Face::Body);

        for ch in [pinlo_platform::paint::text::ELLIPSIS, '·', '•', '#'] {
            assert!(
                font.has_glyph(ch),
                "U+{:04X} is not in the system UI font and would draw as tofu",
                ch as u32
            );
        }
    }

    #[test]
    fn only_an_id_shaped_note_id_is_ever_written_into_the_open_script() {
        assert_eq!(
            open_note_script("8e8cd4bb-552a-42ed-a056-797698cdaeda", false).as_deref(),
            Some("window.__PINLO_OPEN_NOTE__ = \"8e8cd4bb-552a-42ed-a056-797698cdaeda\";")
        );
        // A square's Set emoji… adds the flag, and nothing else.
        assert_eq!(
            open_note_script("8e8cd4bb-552a-42ed-a056-797698cdaeda", true).as_deref(),
            Some("window.__PINLO_OPEN_NOTE__ = \"8e8cd4bb-552a-42ed-a056-797698cdaeda\"; window.__PINLO_OPEN_NOTE_EMOJI__ = true;")
        );
        assert_eq!(open_note_script("\";alert(1);//", true), None);
        // A square's note opens over the desktop, in the New note
        // window's slot, under the same rule.
        assert_eq!(
            desktop_note_url("8e8cd4bb-552a-42ed-a056-797698cdaeda", DesktopNote::View).as_deref(),
            Some("index.html?compose=1&note=8e8cd4bb-552a-42ed-a056-797698cdaeda")
        );
        assert_eq!(
            desktop_note_url("n1", DesktopNote::Emoji).as_deref(),
            Some("index.html?compose=1&note=n1&emoji=1")
        );
        assert_eq!(
            desktop_note_url("n1", DesktopNote::Edit).as_deref(),
            Some("index.html?compose=1&note=n1&edit=1")
        );
        assert_eq!(desktop_note_url("a&desktop=1", DesktopNote::View), None);
        assert_eq!(desktop_note_url("", DesktopNote::Edit), None);
        assert_eq!(open_note_script("", false), None);
    }

    #[test]
    fn the_window_says_whether_it_holds_a_new_note_or_a_note() {
        // Groceries over the desktop was
        // announced as "Pinlo new note". Never the note's own title: a window
        // list would show its text.
        for mode in [DesktopNote::View, DesktopNote::Edit, DesktopNote::Emoji] {
            let url = desktop_note_url("n1", mode).unwrap();
            assert_eq!(form_window_title(&url), "Pinlo note");
        }
        assert_eq!(
            form_window_title(&new_note_url(None, true)),
            "Pinlo new note"
        );
    }

    #[test]
    fn the_status_card_is_not_for_pinlo_itself_or_for_nothing() {
        let some = Shown {
            attached: 3,
            kept: 2,
        };
        assert!(status_card_due("code.exe", some));
        assert!(!status_card_due("", some), "no app detected");
        assert!(
            !status_card_due("code.exe", Shown::default()),
            "nothing to show"
        );
        let own = std::env::current_exe().unwrap();
        let own = own.file_name().unwrap().to_string_lossy().to_uppercase();
        assert!(!status_card_due(&own, some), "Pinlo's own windows");
    }

    // ---- O3: resizable focus-mode cards ----

    #[test]
    fn a_card_never_placed_on_a_board_is_the_default_size_in_the_row() {
        let state = app_state();
        let note = state.store.create_note(NoteDraft::simple("A", "")).unwrap();
        state
            .store
            .update_note(NotePatch {
                on_desktop: Some(true),
                ..NotePatch::for_note(&note.id)
            })
            .unwrap();
        let frame = BoardFrame::of(&monitors()[0]);
        let cards = board_cards(&state, DESKTOP_PLACE, &frame, None).unwrap();
        assert_eq!(cards.len(), 1);
        let card = cards[0].card;
        assert_eq!((card.width, card.height), (224.0, 176.0));
        assert_eq!((card.x, card.y), (68.0, 108.0));
    }

    #[test]
    fn a_card_keeps_its_spot_and_size_per_place() {
        let state = app_state();
        let note = state.store.create_note(NoteDraft::simple("A", "")).unwrap();
        state
            .store
            .update_note(NotePatch {
                on_desktop: Some(true),
                ..NotePatch::for_note(&note.id)
            })
            .unwrap();
        state
            .store
            .set_board_position(&pinlo_core::BoardPosition {
                place: "desktop".into(),
                note_id: note.id.clone(),
                x: 400,
                y: 300,
                w: Some(360),
                h: Some(300),
                screen: None,
            })
            .unwrap();
        let frame = BoardFrame::of(&monitors()[0]);
        let desktop = board_cards(&state, DESKTOP_PLACE, &frame, None).unwrap();
        assert_eq!(
            desktop[0].card,
            CardRect {
                x: 400.0,
                y: 300.0,
                width: 360.0,
                height: 300.0
            }
        );
        // The same note on an app's board has no spot there yet.
        let app = board_cards(&state, "app:code.exe", &frame, None).unwrap();
        assert_eq!((app[0].card.x, app[0].card.y), (68.0, 108.0));
    }

    #[test]
    fn the_desktop_board_holds_desktop_notes_and_an_apps_board_adds_its_own() {
        let state = app_state();
        let kept = state
            .store
            .create_note(NoteDraft::simple("Kept", ""))
            .unwrap();
        state
            .store
            .update_note(NotePatch {
                on_desktop: Some(true),
                ..NotePatch::for_note(&kept.id)
            })
            .unwrap();
        let attached = state
            .store
            .create_note(NoteDraft::simple("Attached", ""))
            .unwrap();
        state
            .store
            .update_note(NotePatch {
                attach: Some(Some(Attachment {
                    platform: "windows".into(),
                    target: "code.exe".into(),
                    label: "Code".into(),
                })),
                ..NotePatch::for_note(&attached.id)
            })
            .unwrap();
        state
            .store
            .create_note(NoteDraft::simple("Only in Pinlo", ""))
            .unwrap();

        let frame = BoardFrame::of(&monitors()[0]);
        let titles = |place: &str| -> Vec<String> {
            let mut t: Vec<String> = board_cards(&state, place, &frame, None)
                .unwrap()
                .into_iter()
                .map(|c| c.note.title)
                .collect();
            t.sort();
            t
        };
        assert_eq!(titles("desktop"), vec!["Kept"]);
        assert_eq!(titles("app:code.exe"), vec!["Attached", "Kept"]);
        assert_eq!(titles("app:other.exe"), vec!["Kept"]);

        let on_app = board_cards(&state, "app:code.exe", &frame, None).unwrap();
        let chip = |title: &str| {
            on_app
                .iter()
                .find(|c| c.note.title == title)
                .and_then(|c| c.also_in.clone())
        };
        assert_eq!(chip("Attached"), Some("Code".to_string()));
        assert_eq!(chip("Kept"), None);
    }

    #[test]
    fn a_stored_spot_is_measured_from_the_work_area_and_kept_off_the_screen() {
        // A 150 % screen whose work area starts 40 physical px down.
        let screen = pinlo_platform::Monitor {
            name: "DISPLAY1".into(),
            id: String::new(),
            bounds: Rect::new(-2560, -521, 2560, 1600),
            work_area: Rect::new(-2560, -481, 2560, 1560),
            scale: 1.5,
            is_primary: false,
        };
        let frame = BoardFrame::of(&screen);
        assert_eq!(
            (frame.left, frame.top, frame.width, frame.height),
            (0.0, 40.0 / 1.5, 2560.0 / 1.5, 1040.0)
        );
        let (x, y) = frame.place(100, 50);
        assert_eq!((x, y), (100.0, 50.0 + 40.0 / 1.5));
        assert_eq!(frame.store(x, y), (100, 50));
        // A spot past this screen's edge (a wider screen's, or panned to on
        // the board) is kept as it is: the board pans to it.
        let (x, y) = frame.place(5000, -300);
        assert_eq!((x, y), (5000.0, -300.0 + 40.0 / 1.5));
        assert_eq!(frame.store(x, y), (5000, -300));
    }

    #[test]
    fn the_row_wraps_at_the_work_areas_width() {
        let frame = BoardFrame::of(&monitors()[0]);
        // (1920 - 136 + 16) / 240 = 7 cards a row at 100 %.
        assert_eq!(frame.row_spot(0), (68, 108));
        assert_eq!(frame.row_spot(6), (68 + 6 * 240, 108));
        // Shelves match the row for default cards, and a tall card pushes
        // the next shelf below itself.
        let even = frame.shelf_spots(&[BOARD_CARD_SIZE; 8], &[]);
        assert_eq!(even[6], frame.row_spot(6));
        assert_eq!(even[7], frame.row_spot(7));
        let mixed = frame.shelf_spots(&[(280, 400), (224, 176), (1500, 176), (224, 176)], &[]);
        assert_eq!(mixed[1], (68 + 280 + 16, 108));
        assert_eq!(
            mixed[2],
            (68, 108 + 400 + 16),
            "the wide one wraps under the tall one"
        );
        assert_eq!(
            mixed[3],
            (68 + 1500 + 16, 108 + 400 + 16),
            "and the next fits beside it"
        );
        assert_eq!(frame.row_spot(7), (68, 108 + 192));
    }

    #[test]
    fn the_chip_offers_the_desktop_the_app_in_front_then_every_attached_app() {
        let state = app_state();
        let note = state.store.create_note(NoteDraft::simple("A", "")).unwrap();
        state
            .store
            .update_note(NotePatch {
                attach: Some(Some(Attachment {
                    platform: "windows".into(),
                    target: "winword.exe".into(),
                    label: "Word".into(),
                })),
                ..NotePatch::for_note(&note.id)
            })
            .unwrap();
        let entry = Attachment {
            platform: "windows".into(),
            target: "code.exe".into(),
            label: "Code".into(),
        };
        let places = board_places(&state, Some(&entry));
        let labels: Vec<&str> = places.iter().map(|p| p.label.as_str()).collect();
        assert_eq!(labels, vec!["Desktop", "Code", "Word"]);
        assert_eq!(places[2].place, "app:winword.exe");
        assert_eq!(place_label_of("app:powershell.exe"), "Powershell");
    }

    /// One app is one place, however its .exe name was cased where
    /// it was attached (`code.exe` typed, `Code.exe` detected in front).
    #[test]
    fn the_chip_offers_an_app_once_whatever_its_case() {
        let state = app_state();
        for (title, target) in [("A", "code.exe"), ("B", "CODE.EXE"), ("C", "WinWord.exe")] {
            let note = state
                .store
                .create_note(NoteDraft::simple(title, ""))
                .unwrap();
            state
                .store
                .update_note(NotePatch {
                    attach: Some(Some(Attachment {
                        platform: "windows".into(),
                        target: target.into(),
                        label: app_label(target),
                    })),
                    ..NotePatch::for_note(&note.id)
                })
                .unwrap();
        }
        let entry = Attachment {
            platform: "windows".into(),
            target: "Code.exe".into(),
            label: "Code".into(),
        };
        let places: Vec<String> = board_places(&state, Some(&entry))
            .into_iter()
            .map(|p| p.place)
            .collect();
        assert_eq!(places, vec!["desktop", "app:Code.exe", "app:WinWord.exe"]);

        // With a layout saved as `app:code.exe`, entering over
        // `Code.exe` opens that board, and the chip offers that spelling.
        let note = state.store.list_notes(&NoteFilter::default()).unwrap()[0].clone();
        state
            .store
            .set_board_position(&pinlo_core::BoardPosition {
                place: "app:code.exe".into(),
                note_id: note.id,
                x: 0,
                y: 0,
                w: None,
                h: None,
                screen: None,
            })
            .unwrap();
        assert_eq!(board_place(&state, app_place("Code.exe")), "app:code.exe");
        let places: Vec<String> = board_places(&state, Some(&entry))
            .into_iter()
            .map(|p| p.place)
            .collect();
        assert_eq!(places, vec!["desktop", "app:code.exe", "app:WinWord.exe"]);
    }

    // ---- the overlay, Focused ----

    /// A burst of writes reloads the board once, and a write after
    /// that reload asks for another.
    #[test]
    fn a_burst_of_writes_reloads_the_board_once() {
        static DUE: AtomicBool = AtomicBool::new(false);
        let runs = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let run = || {
            let runs = Arc::clone(&runs);
            move || {
                runs.fetch_add(1, Ordering::SeqCst);
            }
        };
        for _ in 0..17 {
            gather(&DUE, Duration::from_millis(60), run());
        }
        thread::sleep(Duration::from_millis(400));
        assert_eq!(runs.load(Ordering::SeqCst), 1);
        gather(&DUE, Duration::from_millis(60), run());
        thread::sleep(Duration::from_millis(400));
        assert_eq!(runs.load(Ordering::SeqCst), 2);
    }

    fn desktop_note(state: &AppState, title: &str) -> Note {
        let note = state
            .store
            .create_note(NoteDraft::simple(title, ""))
            .unwrap();
        state
            .store
            .update_note(NotePatch {
                on_desktop: Some(true),
                ..NotePatch::for_note(&note.id)
            })
            .unwrap()
    }

    fn attach(state: &AppState, note: &Note, target: &str, label: &str) {
        state
            .store
            .update_note(NotePatch {
                attach: Some(Some(Attachment {
                    platform: "windows".into(),
                    target: target.into(),
                    label: label.into(),
                })),
                ..NotePatch::for_note(&note.id)
            })
            .unwrap();
    }

    /// Whether two stored rects overlap, the board's gap included.
    fn crowds(a: (i32, i32, i32, i32), b: (i32, i32, i32, i32)) -> bool {
        a.0 < b.0 + b.2 + BOARD_ROW_GAP
            && b.0 < a.0 + a.2 + BOARD_ROW_GAP
            && a.1 < b.1 + b.3 + BOARD_ROW_GAP
            && b.1 < a.1 + a.3 + BOARD_ROW_GAP
    }

    /// A locked card shows a lock and "Enter PIN to open", so it
    /// is a text card's size whatever pictures the note holds.
    #[test]
    fn a_locked_note_with_pictures_is_a_text_cards_size() {
        let state = app_state();
        let note = desktop_note(&state, "Locked");
        let picture = pinlo_core::model::NoteImage {
            id: "a".into(),
            file: "a.png".into(),
            width: 400,
            height: 800,
        };
        let mut note = state
            .store
            .update_note(NotePatch {
                images: Some(vec![picture]),
                ..NotePatch::for_note(&note.id)
            })
            .unwrap();
        assert_ne!(default_card_size(&note), BOARD_CARD_SIZE);
        note.locked = true;
        assert_eq!(default_card_size(&note), BOARD_CARD_SIZE);
    }

    /// The never-placed cards' rows went over a card dragged into
    /// them (Kaomoji at 728, 358 in the mockups).
    #[test]
    fn the_row_leaves_room_for_the_placed_cards() {
        let frame = BoardFrame::of(&monitors()[0]);
        let (w, h) = BOARD_CARD_SIZE;
        let kaomoji = (728, 358, w, h);
        let spots = frame.shelf_spots(&[BOARD_CARD_SIZE; 12], &[kaomoji]);
        for (i, &(x, y)) in spots.iter().enumerate() {
            assert!(!crowds((x, y, w, h), kaomoji), "card {i} at ({x}, {y})");
            for &(ox, oy) in &spots[..i] {
                assert!(!crowds((x, y, w, h), (ox, oy, w, h)), "card {i} on another");
            }
        }
        // The first row is clear of it, so it is the row it always was.
        assert_eq!(
            spots[..7],
            frame.shelf_spots(&[BOARD_CARD_SIZE; 7], &[])[..]
        );
        // A card held at the row's start moves the first one along.
        let first = frame.shelf_spots(&[BOARD_CARD_SIZE], &[(68, 108, w, h)]);
        assert_eq!(first[0], (68 + w + BOARD_ROW_GAP, 108));
        // A spot stored before the board checked its writes (B15) is passed
        // at once rather than stepped down a few pixels at a time.
        let huge = frame.shelf_spots(&[BOARD_CARD_SIZE], &[(0, 0, i32::MAX, 1_000_000_000)]);
        assert_eq!(huge[0], (68, 1_000_000_000 + BOARD_ROW_GAP));
    }

    #[test]
    fn the_board_puts_the_row_around_a_placed_card() {
        let state = app_state();
        let placed = desktop_note(&state, "Placed");
        desktop_note(&state, "In the row");
        state
            .store
            .set_board_position(&pinlo_core::BoardPosition {
                place: "desktop".into(),
                note_id: placed.id.clone(),
                x: 68,
                y: 108,
                w: None,
                h: None,
                screen: None,
            })
            .unwrap();
        let frame = BoardFrame::of(&monitors()[0]);
        let cards = board_cards(&state, DESKTOP_PLACE, &frame, None).unwrap();
        let row = cards.iter().find(|c| !c.placed).unwrap();
        assert_eq!((row.card.x, row.card.y), (68.0 + 224.0 + 16.0, 108.0));
    }

    /// A spot or size past any board was stored as given.
    #[test]
    fn a_card_is_stored_inside_the_boards_limits() {
        let frame = BoardFrame::of(&monitors()[0]);
        let spot = |x, y, width, height| BoardSpot {
            note_id: "n".into(),
            x,
            y,
            width,
            height,
        };
        let stored = spot(2_147_483_647.0, -2_147_483_648.0, Some(1e9), Some(-5.0))
            .stored("desktop", &frame, None)
            .unwrap();
        assert_eq!((stored.x, stored.y), (BOARD_REACH, -BOARD_REACH));
        assert_eq!((stored.w, stored.h), (Some(520), Some(110)));
        let ordinary = spot(300.0, 200.0, Some(360.0), Some(300.0))
            .stored("desktop", &frame, None)
            .unwrap();
        assert_eq!(
            (ordinary.x, ordinary.y, ordinary.w, ordinary.h),
            (300, 200, Some(360), Some(300))
        );
        assert!(spot(f64::NAN, 0.0, None, None)
            .stored("desktop", &frame, None)
            .is_err());
        assert!(spot(0.0, 0.0, Some(f64::INFINITY), Some(200.0))
            .stored("desktop", &frame, None)
            .is_err());
    }

    /// A note not on the board was given a spot on it.
    #[test]
    fn the_board_saves_spots_only_for_its_own_notes() {
        let state = app_state();
        let kept = desktop_note(&state, "Kept");
        let elsewhere = state
            .store
            .create_note(NoteDraft::simple("This week", ""))
            .unwrap();
        let coded = state
            .store
            .create_note(NoteDraft::simple("Coded", ""))
            .unwrap();
        attach(&state, &coded, "code.exe", "Code");
        let ids = |notes: &[&Note]| notes.iter().map(|n| n.id.clone()).collect::<Vec<_>>();
        assert!(check_on_board(&state, DESKTOP_PLACE, &ids(&[&kept])).is_ok());
        assert!(check_on_board(&state, DESKTOP_PLACE, &ids(&[&kept, &elsewhere])).is_err());
        assert!(check_on_board(&state, DESKTOP_PLACE, &ids(&[&coded])).is_err());
        assert!(check_on_board(&state, "app:Code.exe", &ids(&[&kept, &coded])).is_ok());
        assert!(check_on_board(&state, DESKTOP_PLACE, &["no-such-note".to_string()]).is_err());
    }

    /// On Windows an app's name was its file's ("Msedge"), and it
    /// replaced the name a note had stored. Each place has its
    /// app's icon.
    #[test]
    fn an_app_is_named_by_its_installed_name_then_its_stored_one() {
        // Only this test writes the installed apps, and only Edge.
        {
            let mut cache = INSTALLED_APPS.lock().unwrap_or_else(|e| e.into_inner());
            let apps = &mut cache
                .get_or_insert_with(|| (std::time::Instant::now(), Vec::new()))
                .1;
            apps.push(pinlo_platform::apps::InstalledApp {
                name: "Microsoft Edge".into(),
                exe: "msedge.exe".into(),
                icon: Some("data:image/png;base64,AA==".into()),
            });
        }
        assert_eq!(app_name("msedge.exe"), "Microsoft Edge");
        assert_eq!(app_name("MSEdge.EXE"), "Microsoft Edge");
        assert_eq!(place_label_of("app:msedge.exe"), "Microsoft Edge");
        assert_eq!(app_name("notepad.exe"), "Notepad");

        let state = app_state();
        let edge = desktop_note(&state, "Edge");
        attach(&state, &edge, "msedge.exe", "Msedge");
        let notes = desktop_note(&state, "Notes");
        attach(&state, &notes, "notepad.exe", "My notepad");
        let entry = Attachment {
            platform: "windows".into(),
            target: "Notepad.exe".into(),
            label: "Notepad".into(),
        };
        let places = board_places(&state, Some(&entry));
        let label = |place: &str| {
            places
                .iter()
                .find(|p| p.place.eq_ignore_ascii_case(place))
                .map(|p| (p.label.clone(), p.icon.clone()))
                .unwrap()
        };
        assert_eq!(
            label("app:msedge.exe"),
            (
                "Microsoft Edge".to_string(),
                Some("data:image/png;base64,AA==".to_string())
            )
        );
        assert_eq!(label("app:notepad.exe"), ("My notepad".to_string(), None));
        assert_eq!(label("desktop"), ("Desktop".to_string(), None));
    }

    /// Each place says how many notes it holds: the desktop its
    /// desktop notes, an app those attached to it directly or by a tag.
    #[test]
    fn each_place_counts_its_notes() {
        let state = app_state();
        desktop_note(&state, "Kept");
        let direct = state
            .store
            .create_note(NoteDraft::simple("Direct", ""))
            .unwrap();
        attach(&state, &direct, "code.exe", "Code");
        let mut tag = Tag {
            id: "t-work".into(),
            name: "work".into(),
            color: "#E8C86A".into(),
            kind: pinlo_core::model::TagKind::Manual,
            attached_platform: None,
            attached_target: None,
            attached_label: None,
        };
        tag.set_attachment(Some(Attachment {
            platform: "windows".into(),
            target: "Code.exe".into(),
            label: "Code".into(),
        }));
        let tag = state.store.upsert_tag(&tag).unwrap();
        let tagged = state
            .store
            .create_note(NoteDraft::simple("Tagged", ""))
            .unwrap();
        state
            .store
            .set_note_tags(&tagged.id, std::slice::from_ref(&tag.id))
            .unwrap();
        // Attached both ways: one note.
        let both = state
            .store
            .create_note(NoteDraft::simple("Both", ""))
            .unwrap();
        attach(&state, &both, "CODE.EXE", "Code");
        state
            .store
            .set_note_tags(&both.id, std::slice::from_ref(&tag.id))
            .unwrap();
        let word = desktop_note(&state, "Word");
        attach(&state, &word, "winword.exe", "Word");
        // An archived note is on no board.
        let archived = state
            .store
            .create_note(NoteDraft::simple("Archived", ""))
            .unwrap();
        attach(&state, &archived, "code.exe", "Code");
        state.store.archive_note(&archived.id).unwrap();

        let counts: Vec<(String, usize)> = board_places(&state, None)
            .into_iter()
            .map(|p| (p.label, p.count))
            .collect();
        assert_eq!(
            counts,
            vec![
                ("Desktop".to_string(), 2),
                ("Code".to_string(), 3),
                ("Word".to_string(), 1)
            ]
        );
    }

    // ---- Filter's apps: several places on one board ----

    fn picks(places: &[&str]) -> Picks {
        let mut picks = Picks::default();
        for place in places {
            picks.set((*place).to_string(), true);
        }
        picks
    }

    fn titles(cards: Vec<FocusNote>) -> Vec<String> {
        let mut titles: Vec<String> = cards.into_iter().map(|c| c.note.title).collect();
        titles.sort();
        titles
    }

    /// A desktop note, two of Code's (one by a tag), one of Word's, one that
    /// is both Code's and Word's, and one on no board.
    fn notes_of_two_apps(state: &AppState) {
        desktop_note(state, "Kept");
        let make = |title: &str| {
            state
                .store
                .create_note(NoteDraft::simple(title, ""))
                .unwrap()
        };
        make("Loose");
        attach(state, &make("Coded"), "code.exe", "Code");
        attach(state, &make("Letter"), "winword.exe", "Word");
        let mut tag = Tag {
            id: "t-dev".into(),
            name: "dev".into(),
            color: "#E8C86A".into(),
            kind: pinlo_core::model::TagKind::Manual,
            attached_platform: None,
            attached_target: None,
            attached_label: None,
        };
        // Detected as the file is named on disk.
        tag.set_attachment(Some(Attachment {
            platform: "windows".into(),
            target: "Code.exe".into(),
            label: "Code".into(),
        }));
        let tag = state.store.upsert_tag(&tag).unwrap();
        let tagged = make("Tagged");
        let both = make("Both");
        attach(state, &both, "winword.exe", "Word");
        for note in [&tagged, &both] {
            state
                .store
                .set_note_tags(&note.id, std::slice::from_ref(&tag.id))
                .unwrap();
        }
        let archived = make("Archived");
        attach(state, &archived, "code.exe", "Code");
        state.store.archive_note(&archived.id).unwrap();
    }

    #[test]
    fn ticked_apps_show_their_notes_together_and_the_desktops_only_when_ticked() {
        let state = app_state();
        notes_of_two_apps(&state);
        let frame = BoardFrame::of(&monitors()[0]);
        let shown =
            |places: &[&str]| titles(picked_cards(&state, &picks(places), &frame, None).unwrap());
        assert_eq!(shown(&["app:code.exe"]), ["Both", "Coded", "Tagged"]);
        assert_eq!(shown(&["app:winword.exe"]), ["Both", "Letter"]);
        // A note of both apps is one card.
        assert_eq!(
            shown(&["app:CODE.EXE", "app:winword.exe"]),
            ["Both", "Coded", "Letter", "Tagged"]
        );
        assert_eq!(
            shown(&["app:winword.exe", "desktop"]),
            ["Both", "Kept", "Letter"]
        );
        assert_eq!(shown(&["desktop"]), ["Kept"]);
        // Code's own board still has the desktop's notes, as before.
        assert_eq!(
            titles(board_cards(&state, "app:code.exe", &frame, None).unwrap()),
            ["Both", "Coded", "Kept", "Tagged"]
        );

        // The chip names the ticked app, whichever way the note is its.
        let chip = |places: &[&str], title: &str| {
            picked_cards(&state, &picks(places), &frame, None)
                .unwrap()
                .into_iter()
                .find(|c| c.note.title == title)
                .and_then(|c| c.also_in)
        };
        assert_eq!(chip(&["app:code.exe"], "Both").as_deref(), Some("Code"));
        assert_eq!(chip(&["app:winword.exe"], "Both").as_deref(), Some("Word"));
    }

    #[test]
    fn ticked_apps_start_in_fresh_rows_and_leave_each_apps_own_board_alone() {
        let state = app_state();
        notes_of_two_apps(&state);
        let frame = BoardFrame::of(&monitors()[0]);
        let coded = state
            .store
            .list_notes(&NoteFilter::default())
            .unwrap()
            .into_iter()
            .find(|n| n.title == "Coded")
            .unwrap();
        // Coded has a spot and a size of its own on Code's board.
        let own = pinlo_core::BoardPosition {
            place: "app:code.exe".into(),
            note_id: coded.id.clone(),
            x: 900,
            y: 600,
            w: Some(400),
            h: Some(300),
            screen: None,
        };
        state.store.set_board_position(&own).unwrap();

        let mut picks = picks(&["app:code.exe", "app:winword.exe"]);
        let cards = picked_cards(&state, &picks, &frame, None).unwrap();
        assert!(cards.iter().all(|c| !c.placed));
        let rects: Vec<(i32, i32, i32, i32)> = cards
            .iter()
            .map(|c| {
                let r = c.card;
                (r.x as i32, r.y as i32, r.width as i32, r.height as i32)
            })
            .collect();
        for (i, a) in rects.iter().enumerate() {
            for b in &rects[i + 1..] {
                assert!(!crowds(*a, *b), "{a:?} on {b:?}");
            }
        }

        // Moved here, it stays there while places are ticked, whatever else
        // is ticked after, and the rows go round it.
        picks.spots.insert(
            coded.id.clone(),
            pinlo_core::BoardPosition {
                x: 68,
                y: 108,
                w: None,
                h: None,
                ..own.clone()
            },
        );
        picks.set(DESKTOP_PLACE.into(), true);
        let cards = picked_cards(&state, &picks, &frame, None).unwrap();
        for card in &cards {
            let at = (card.card.x, card.card.y);
            assert_eq!(card.note.id == coded.id, at == (68.0, 108.0), "{at:?}");
            assert_eq!(card.placed, card.note.id == coded.id);
        }
        assert_eq!(state.store.board_layout("app:code.exe").unwrap(), [own]);

        // The last tick gone, so are the spots.
        for place in ["app:Code.exe", "app:winword.exe", "desktop"] {
            assert!(!picks.spots.is_empty());
            picks.set(place.into(), false);
        }
        assert!(picks.places.is_empty() && picks.spots.is_empty());
    }

    #[test]
    fn a_ticked_app_keeps_its_row_in_filter_after_its_last_note_goes() {
        let state = app_state();
        let note = desktop_note(&state, "A");
        attach(&state, &note, "code.exe", "Code");
        let picks = picks(&["app:CODE.exe", "app:winword.exe"]);
        assert_eq!(picks.places.len(), 2);
        let mut places = board_places(&state, None);
        // Spelled as the places list spells it, so the row reads as ticked.
        assert_eq!(
            list_picks(&mut places, &picks),
            ["app:code.exe", "app:winword.exe"]
        );
        let last = places.last().unwrap();
        assert_eq!((last.place.as_str(), last.count), ("app:winword.exe", 0));
        assert_eq!(places.len(), 3);
    }

    /// With a session open: a card moved, and a whole board tidied, while
    /// apps are ticked are remembered and never saved; the drop-down's place
    /// comes back as it was.
    #[test]
    fn nothing_moved_while_apps_are_ticked_is_saved() {
        let state = app_state();
        notes_of_two_apps(&state);
        let focus = FocusState::default();
        let frame = BoardFrame::of(&monitors()[0]);
        let pick = |place: &str, on| pick_place(&focus, place.into(), on);
        assert!(pick("desktop", true).is_err(), "no session yet");
        let code = "app:code.exe";
        *focus.session.lock().unwrap() = Some(FocusSession {
            overlay_was_visible: false,
            main_window_was_visible: false,
            open_note_id: None,
            open_monitor: None,
            entered_at: Instant::now(),
            foreground_app: String::new(),
            entry_app: None,
            place: code.into(),
            board_monitor: 0,
            all_screens: false,
            picks: Picks::default(),
        });
        // The cards as `focus_notes` answers them.
        let board = || match focus_picks(&focus) {
            Some(picks) => picked_cards(&state, &picks, &frame, None).unwrap(),
            None => board_cards(&state, &focus_place(&focus), &frame, None).unwrap(),
        };
        let card_of = |title: &str| board().into_iter().find(|c| c.note.title == title).unwrap();
        let id_of = |title: &str| {
            let notes = state.store.list_notes(&NoteFilter::default()).unwrap();
            notes.into_iter().find(|n| n.title == title).unwrap().id
        };
        let spot = |title: &str, x: f64, y: f64, size: Option<(f64, f64)>| BoardSpot {
            note_id: id_of(title),
            x,
            y,
            width: size.map(|s| s.0),
            height: size.map(|s| s.1),
        };
        let left = |spot| save_card(&state, &focus, &frame, None, spot);
        let tidied =
            |spots, cleared: &[String]| save_layout(&state, &focus, &frame, None, spots, cleared);

        assert!(pick("elsewhere", true).is_err());
        pick("app:winword.exe", true).unwrap();
        pick("desktop", true).unwrap();
        assert_eq!(focus_place(&focus), code, "the drop-down's is kept");
        assert_eq!(titles(board()), ["Both", "Kept", "Letter"]);

        // Letter is on this board, not on the drop-down's; Coded the reverse.
        left(spot("Letter", 500.0, 400.0, Some((300.0, 200.0)))).unwrap();
        left(spot("Letter", 520.0, 410.0, None)).unwrap();
        assert!(left(spot("Coded", 10.0, 10.0, None)).is_err());
        let letter = card_of("Letter");
        assert!(letter.placed);
        assert_eq!((letter.card.x, letter.card.y), (520.0, 410.0));
        assert_eq!((letter.card.width, letter.card.height), (300.0, 200.0));

        // Tidy, then its undo for a card that had no spot.
        let size = Some((240.0, 150.0));
        tidied(
            vec![
                spot("Letter", 368.0, 148.0, size),
                spot("Kept", 668.0, 148.0, size),
            ],
            &[],
        )
        .unwrap();
        assert_eq!(card_of("Kept").card.x, 668.0);
        assert!(tidied(vec![spot("Coded", 68.0, 148.0, size)], &[]).is_err());
        tidied(vec![], &[id_of("Kept")]).unwrap();
        assert!(!card_of("Kept").placed && card_of("Letter").placed);
        assert!(state.store.board_places().unwrap().is_empty(), "saved");

        // Every tick gone, Code's own board, and fresh rows the next time.
        pick("desktop", false).unwrap();
        pick("app:WINWORD.exe", false).unwrap();
        assert_eq!(titles(board()), ["Both", "Coded", "Kept", "Tagged"]);
        pick("app:winword.exe", true).unwrap();
        assert!(!card_of("Letter").placed);
        pick("app:winword.exe", false).unwrap();

        // With nothing ticked, a card moved is saved, as before.
        left(spot("Coded", 10.0, 10.0, None)).unwrap();
        tidied(vec![spot("Kept", 68.0, 148.0, size)], &[]).unwrap();
        assert_eq!(state.store.board_places().unwrap(), [(code.to_string(), 2)]);
    }

    fn app_state() -> AppState {
        AppState { store: store() }
    }

    fn clock_reminder(state: &AppState, note_id: &str, fire_at: i64) -> pinlo_core::Reminder {
        state
            .store
            .create_reminder(
                &note_id.to_string(),
                pinlo_core::model::ReminderDraft {
                    kind: pinlo_core::model::ReminderKind::Clock,
                    fire_at,
                    rrule: None,
                    alert: None,
                },
            )
            .unwrap()
    }
    // ---- where a note made now belongs ----

    #[test]
    fn a_paper_made_over_an_app_is_attached_to_it() {
        let place = paper_place("Code.exe", "main.rs - pinlo", Some("pinlo-desktop.exe")).unwrap();
        assert_eq!(place.platform, pinlo_platform::CURRENT_PLATFORM);
        assert_eq!(place.target, "Code.exe");
        assert_eq!(place.label, app_name("Code.exe"));
    }

    #[test]
    fn an_app_is_named_by_its_label_where_the_platform_has_no_better_name() {
        assert_eq!(app_name("code.exe"), app_label("code.exe"));
        assert_eq!(
            app_name("no-such-app-anywhere"),
            app_label("no-such-app-anywhere")
        );
    }

    #[test]
    fn every_window_is_told_its_platform() {
        assert_eq!(
            platform_script(),
            format!(
                "window.__PINLO_PLATFORM__ = \"{}\";",
                pinlo_platform::CURRENT_PLATFORM
            )
        );
    }

    #[test]
    fn every_window_is_told_the_profiles_look_in_known_words_only() {
        let script = appearance_script(Some("dark"), Some("outfit"));
        assert!(script.starts_with(&platform_script()));
        assert!(script
            .ends_with("window.__PINLO_APPEARANCE__ = { theme: \"dark\", typeface: \"outfit\" };"));
        // Nothing stored, or anything else, is the defaults: never raw text.
        assert!(appearance_script(None, None)
            .ends_with("{ theme: \"system\", typeface: \"comfortaa\" };"));
        assert!(appearance_script(Some("\"; alert(1); \""), Some("x"))
            .ends_with("{ theme: \"system\", typeface: \"comfortaa\" };"));
    }

    #[test]
    fn a_paper_made_on_the_desktop_or_over_pinlo_belongs_to_the_desktop() {
        let own = Some("pinlo-desktop.exe");
        assert_eq!(paper_place("", "", own), None, "nothing in front");
        assert_eq!(
            paper_place("pinlo-desktop.exe", "Pinlo", own),
            None,
            "Pinlo"
        );
        assert_eq!(paper_place("PINLO-DESKTOP.EXE", "", own), None, "any case");
        assert_eq!(
            paper_place("explorer.exe", "Program Manager", own),
            None,
            "the desktop"
        );
        assert_eq!(
            paper_place("explorer.exe", "", own),
            None,
            "the desktop, untitled"
        );
        assert!(
            paper_place("explorer.exe", "Downloads", own).is_some(),
            "a File Explorer window is an app like any other"
        );
    }

    #[test]
    fn a_floating_new_note_opens_centred_and_stays_on_its_screen() {
        // A 1920 x 1080 screen to the right of another, its taskbar 40 high.
        let work = Rect::new(1920, 0, 1920, 1040);
        // First fit: centred on the work area.
        assert_eq!(
            fit_float_window(work, None, 800, 700),
            Rect::new(1920 + 560, 170, 800, 700)
        );
        // Grown in place (Simple to Complex): the same top-left corner, the
        // right and bottom edges moving out; and back again.
        let simple = Rect::new(2400, 100, 800, 700);
        let complex = fit_float_window(work, Some(simple), 1200, 860);
        assert_eq!(complex, Rect::new(2400, 100, 1200, 860));
        assert_eq!(fit_float_window(work, Some(complex), 800, 700), simple);
        // Near an edge: moved back inside the screen, only as far as it must.
        let low = Rect::new(3000, 600, 800, 400);
        assert_eq!(
            fit_float_window(work, Some(low), 1200, 860),
            Rect::new(2640, 180, 1200, 860)
        );
        // Never bigger than the screen.
        assert_eq!(fit_float_window(work, None, 4000, 3000), work);
    }

    #[test]
    fn a_floating_new_note_eases_between_its_sizes() {
        let from = Rect::new(100, 100, 800, 700);
        let to = Rect::new(100, 100, 1200, 860);
        assert_eq!(float_switch_step(from, to, 0.0), from);
        assert_eq!(float_switch_step(from, to, 1.0), to);
        // Eased out: past halfway at the halfway mark, and never past the end.
        let half = float_switch_step(from, to, 0.5);
        assert!(half.width > 1000 && half.width < 1200, "{half:?}");
        assert_eq!((half.x, half.y), (100, 100));
        assert_eq!(float_switch_step(from, to, 2.0), to);
    }

    #[test]
    fn the_new_note_window_is_told_where_the_note_was_made() {
        assert_eq!(new_note_url(None, true), "index.html?compose=1&desktop=1");
        let app = Attachment {
            platform: "windows".into(),
            target: "my app.exe".into(),
            label: "Café & Co".into(),
        };
        assert_eq!(
            new_note_url(Some(&app), false),
            "index.html?compose=1&desktop=0&attach=my%20app.exe&label=Caf%C3%A9%20%26%20Co"
        );
    }

    #[test]
    fn focus_mode_covers_one_screen_unless_every_screen_is_asked_for() {
        // Three screens, the pointer on the second.
        let covered = |all| {
            (0..3)
                .filter(|&i| focus_covers(all, i, 1))
                .collect::<Vec<_>>()
        };
        assert_eq!(covered(false), vec![1]);
        assert_eq!(covered(true), vec![0, 1, 2]);
    }
}
