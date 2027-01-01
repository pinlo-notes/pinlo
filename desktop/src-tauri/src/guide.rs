//! The guide: a short, hands-on tour of Pinlo's main features.
//!
//! Its card is one small window of its own (`index.html?guide=1`), because the
//! tour leaves Pinlo's main window: it follows the user to the desktop, into
//! Notepad and onto the Focused board. The page
//! (`ui/src/components/guide/GuideWindow.tsx`) owns the steps; this file opens
//! the window, passes messages between Pinlo's windows, and says what the user
//! did where no page can see it (a square dragged, focus mode opened).
//!
//! The window never takes the focus. Clicking Next must not take the caret
//! out of a note being written, nor put Pinlo in front of Notepad, which would
//! send Notepad's notes away in the middle of the step about them.

use std::sync::Mutex;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{
    AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, Position, Runtime, Size,
    WebviewUrl, WebviewWindow, WebviewWindowBuilder,
};

use pinlo_platform::Rect;

use crate::surfaces;

/// The guide window's label.
pub const GUIDE_LABEL: &str = "guide";

/// Everything the guide's windows tell each other: see [`GuideMessage`].
pub const GUIDE_EVENT: &str = "pinlo://guide";

/// The card's width, and its gap from the screen's corner, in CSS pixels. The
/// page's own shadow is drawn inside that width.
const WIDTH: f64 = 400.0;
const GAP: f64 = 12.0;
/// Until the page says how tall it is ([`fit_guide`]).
const FIRST_HEIGHT: f64 = 260.0;

/// One message on [`GUIDE_EVENT`]:
///
/// - `step`: the guide is on the step `value` now (empty: it is over), about
///   the practice note `note`, if there is one;
/// - `did`: the user did what `value` names;
/// - `ask`: the guide asks the page on screen for something (`picture`);
/// - `page`: what the page shows now, and how much of it was looked at.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct GuideMessage {
    pub kind: String,
    pub value: String,
    pub note: Option<String>,
}

/// The step the guide is on, for a window opened in the middle of it.
#[derive(Default)]
pub struct GuideState(Mutex<GuideMessage>);

impl GuideState {
    fn set(&self, message: GuideMessage) {
        *self.0.lock().unwrap_or_else(|e| e.into_inner()) = message;
    }

    fn get(&self) -> GuideMessage {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }
}

fn guide_window<R: Runtime>(app: &AppHandle<R>) -> Option<WebviewWindow<R>> {
    app.get_webview_window(GUIDE_LABEL)
}

/// The user did `what`, told to an open guide. Nothing at all without one.
pub fn did<R: Runtime>(app: &AppHandle<R>, what: &str) {
    if guide_window(app).is_none() {
        return;
    }
    let _ = app.emit(
        GUIDE_EVENT,
        GuideMessage {
            kind: "did".into(),
            value: what.into(),
            note: None,
        },
    );
    // Focus mode's window and a note over the desktop are always on top too,
    // and newer, so they open over the card.
    raise_soon(app);
}

/// Puts the card back over Pinlo's other always-on-top windows, once the one
/// being opened has had time to show.
fn raise_soon<R: Runtime>(app: &AppHandle<R>) {
    let app = app.clone();
    std::thread::spawn(move || {
        for wait in [250, 900] {
            std::thread::sleep(Duration::from_millis(wait));
            if let Some(window) = guide_window(&app) {
                // Off and on: asking for what is already so changes nothing.
                let _ = window.set_always_on_top(false);
                let _ = window.set_always_on_top(true);
            }
        }
    });
}

/// Opens the guide, or leaves the one already open as it is.
///
/// `async` for the reason `surfaces::enter_focus` gives: a window built from a
/// synchronous command waits for the very loop it is blocking.
#[tauri::command]
pub async fn open_guide<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    if guide_window(&app).is_some() {
        raise_soon(&app);
        return Ok(());
    }
    let window = WebviewWindowBuilder::new(
        &app,
        GUIDE_LABEL,
        WebviewUrl::App("index.html?guide=1".into()),
    )
    .initialization_script(surfaces::window_script(&app))
    .title("Pinlo guide")
    .inner_size(WIDTH, FIRST_HEIGHT)
    .transparent(true)
    .decorations(false)
    .shadow(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .resizable(false)
    .minimizable(false)
    .focused(false)
    .focusable(false)
    // Shown once its page knows its height (`fit_guide`).
    .visible(false)
    .build()
    .map_err(|e| e.to_string())?;
    surfaces::ignore_lone_alt_on(&window, "guide window");

    // However it goes, the other windows put their light out.
    let handle = app.clone();
    window.on_window_event(move |event| {
        if matches!(event, tauri::WindowEvent::Destroyed) {
            if let Some(state) = handle.try_state::<GuideState>() {
                state.set(GuideMessage::default());
            }
            let _ = handle.emit(
                GUIDE_EVENT,
                GuideMessage {
                    kind: "step".into(),
                    ..GuideMessage::default()
                },
            );
        }
    });
    Ok(())
}

/// Closes the guide, and has the main window read its notes again: the guide
/// may just have moved its practice notes to the trash.
#[tauri::command]
pub fn close_guide<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    if let Some(window) = guide_window(&app) {
        window.close().map_err(|e| e.to_string())?;
        surfaces::notes_changed(&app);
    }
    Ok(())
}

/// Passes one of [`GuideMessage`]'s kinds on to every window.
#[tauri::command]
pub fn guide_tell<R: Runtime>(
    app: AppHandle<R>,
    kind: String,
    value: String,
    note: Option<String>,
) -> Result<(), String> {
    let message = GuideMessage { kind, value, note };
    if message.kind == "step" {
        if let Some(state) = app.try_state::<GuideState>() {
            state.set(message.clone());
        }
    }
    app.emit(GUIDE_EVENT, message).map_err(|e| e.to_string())
}

/// The step the guide is on; an empty `value` when it isn't running.
#[tauri::command]
pub fn guide_now<R: Runtime>(app: AppHandle<R>) -> GuideMessage {
    app.try_state::<GuideState>()
        .map(|state| state.get())
        .unwrap_or_default()
}

/// Sets the scene for a step: `app` brings Pinlo's window up; `desktop` puts
/// it away and shows the desktop's notes; `drawer` also shows where the Drawer
/// is, as its shortcut does.
#[tauri::command]
pub async fn guide_place<R: Runtime>(app: AppHandle<R>, place: String) -> Result<(), String> {
    match place.as_str() {
        "app" => surfaces::show_main_window(&app),
        "desktop" | "drawer" => {
            if let Some(main) = app.get_webview_window("main") {
                let _ = main.minimize();
            }
            surfaces::apply_overlay_visibility(&app, true);
            if place == "drawer" {
                surfaces::find_drawer(&app);
            }
        }
        other => return Err(format!("no such place: {other}")),
    }
    raise_soon(&app);
    Ok(())
}

/// Opens Notepad for the step about notes in apps. Only while the guide is
/// open: nothing else in Pinlo starts a program.
#[tauri::command]
pub fn guide_open_notepad<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    if guide_window(&app).is_none() {
        return Err("The guide isn't open.".into());
    }
    pinlo_platform::apps::open_notepad()
}

/// Sizes the card to its page (`height`, CSS pixels), keeping the edge nearer
/// the screen's where it is, and shows it the first time: in the bottom right corner of the
/// main window's screen.
#[tauri::command]
pub fn fit_guide<R: Runtime>(app: AppHandle<R>, height: f64) -> Result<(), String> {
    let Some(window) = guide_window(&app) else {
        return Ok(());
    };
    let text = |e: tauri::Error| e.to_string();
    let height = height.clamp(80.0, 900.0);
    if window.is_visible().map_err(text)? {
        let was = window.outer_size().map_err(text)?;
        let at = window.outer_position().map_err(text)?;
        let scale = window.scale_factor().map_err(text)?;
        let card = Rect::new(at.x, at.y, was.width as i32, was.height as i32);
        let area = screen_of(card).map_or(card, |screen| screen.work_area);
        let y = grown(card, (height * scale).round() as i32, area);
        window
            .set_size(Size::Logical(LogicalSize::new(WIDTH, height)))
            .map_err(text)?;
        return window
            .set_position(Position::Physical(PhysicalPosition::new(at.x, y)))
            .map_err(text);
    }

    let monitors = pinlo_platform::monitors().map_err(|e| e.to_string())?;
    let middle = app.get_webview_window("main").and_then(|main| {
        let at = main.outer_position().ok()?;
        let size = main.outer_size().ok()?;
        Some((at.x + size.width as i32 / 2, at.y + size.height as i32 / 2))
    });
    let screen = middle
        .and_then(|(x, y)| monitors.iter().find(|m| m.bounds.contains(x, y)))
        .or_else(|| monitors.iter().find(|m| m.is_primary))
        .or_else(|| monitors.first())
        .ok_or("no monitors reported")?;
    // Moved first, then sized, as every window here (ADR 0006): a move to a
    // screen of another scale rescales the window.
    window
        .set_position(Position::Physical(PhysicalPosition::new(
            screen.work_area.x,
            screen.work_area.y,
        )))
        .map_err(text)?;
    window
        .set_size(Size::Logical(LogicalSize::new(WIDTH, height)))
        .map_err(text)?;
    let scale = window.scale_factor().map_err(text)?;
    let (x, y) = corner(screen.work_area, scale, height);
    window
        .set_position(Position::Physical(PhysicalPosition::new(x, y)))
        .map_err(text)?;
    window.show().map_err(text)
}

/// A part of a window the card should not cover, in that window's CSS pixels.
#[derive(Debug, Clone, Copy, Deserialize)]
pub struct Spot {
    left: f64,
    top: f64,
    width: f64,
    height: f64,
}

/// Moves the card to another corner of its screen when it covers any of
/// `spots` in the window that asks: what the user is told to look at must not
/// be under what tells them. Where every corner covers something, the one
/// that covers least.
#[tauri::command]
pub fn guide_keep_clear<R: Runtime>(
    window: WebviewWindow<R>,
    spots: Vec<Spot>,
) -> Result<(), String> {
    let Some(guide) = guide_window(window.app_handle()) else {
        return Ok(());
    };
    let text = |e: tauri::Error| e.to_string();
    let origin = window.inner_position().map_err(text)?;
    let scale = window.scale_factor().map_err(text)?;
    let px = |css: f64| (css * scale).round() as i32;
    let spots: Vec<Rect> = spots
        .iter()
        .map(|s| {
            Rect::new(
                origin.x + px(s.left),
                origin.y + px(s.top),
                px(s.width),
                px(s.height),
            )
        })
        .collect();
    let at = guide.outer_position().map_err(text)?;
    let size = guide.outer_size().map_err(text)?;
    let card = Rect::new(at.x, at.y, size.width as i32, size.height as i32);
    let Some(screen) = screen_of(card) else {
        return Ok(());
    };
    let gap = (GAP * guide.scale_factor().map_err(text)?).round() as i32;
    let best = clear_of(card, &spots, screen.work_area, gap);
    if (best.x, best.y) == (card.x, card.y) {
        return Ok(());
    }
    guide
        .set_position(Position::Physical(PhysicalPosition::new(best.x, best.y)))
        .map_err(text)
}

/// The screen the middle of `card` is on.
fn screen_of(card: Rect) -> Option<pinlo_platform::Monitor> {
    let (x, y) = (card.x + card.width / 2, card.y + card.height / 2);
    pinlo_platform::monitors()
        .ok()?
        .into_iter()
        .find(|m| m.bounds.contains(x, y))
}

/// The card's new top when it becomes `height` tall: at the foot of `area` it
/// grows up, at the head down, and never off either.
fn grown(card: Rect, height: i32, area: Rect) -> i32 {
    let low = card.y + card.height / 2 > area.y + area.height / 2;
    let y = if low {
        card.y + card.height - height
    } else {
        card.y
    };
    y.min(area.y + area.height - height).max(area.y)
}

/// Where `card` covers the least of `spots`: where it is, if it covers none.
fn clear_of(card: Rect, spots: &[Rect], area: Rect, gap: i32) -> Rect {
    let covered = |r: &Rect| -> i64 {
        spots
            .iter()
            .map(|s| {
                let w = (r.x + r.width).min(s.x + s.width) - r.x.max(s.x);
                let h = (r.y + r.height).min(s.y + s.height) - r.y.max(s.y);
                i64::from(w.max(0)) * i64::from(h.max(0))
            })
            .sum()
    };
    let (left, top) = (area.x + gap, area.y + gap);
    let right = (area.x + area.width - card.width - gap).max(area.x);
    let bottom = (area.y + area.height - card.height - gap).max(area.y);
    let mut best = card;
    for (x, y) in [(right, bottom), (left, bottom), (right, top), (left, top)] {
        let there = Rect { x, y, ..card };
        if covered(&there) < covered(&best) {
            best = there;
        }
    }
    best
}

/// Where a card `height` CSS pixels tall sits in `area`'s bottom right corner.
fn corner(area: Rect, scale: f64, height: f64) -> (i32, i32) {
    let px = |css: f64| (css * scale).round() as i32;
    (
        (area.x + area.width - px(WIDTH + GAP)).max(area.x),
        (area.y + area.height - px(height + GAP)).max(area.y),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_card_moves_off_what_it_talks_about_and_only_then() {
        let area = Rect::new(0, 0, 1920, 1040);
        let card = Rect::new(1508, 828, 400, 200);
        let dock = Rect::new(700, 900, 900, 60);
        let side = Rect::new(0, 200, 300, 840);
        assert_eq!(clear_of(card, &[side], area, 12), card);
        // The two lower corners are taken: the upper right one.
        let there = clear_of(card, &[dock, side], area, 12);
        assert_eq!((there.x, there.y), (1508, 12));
        // Everything is covered: it stays rather than wander.
        assert_eq!(clear_of(card, &[area], area, 12), card);
    }

    #[test]
    fn the_card_grows_away_from_its_screen_edge() {
        let area = Rect::new(0, 0, 1920, 1040);
        assert_eq!(grown(Rect::new(0, 828, 400, 200), 300, area), 728);
        assert_eq!(grown(Rect::new(0, 12, 400, 200), 300, area), 12);
        assert_eq!(grown(Rect::new(0, 500, 400, 200), 900, area), 0);
    }

    #[test]
    fn the_card_sits_in_the_screens_bottom_right_corner_at_any_scale() {
        let area = Rect::new(0, 0, 1920, 1040);
        assert_eq!(corner(area, 1.0, 200.0), (1508, 828));
        let (x, y) = corner(area, 1.5, 200.0);
        assert_eq!((x + 618, y + 318), (1920, 1040));
        // A second screen to the left, and one too small for the card.
        assert_eq!(corner(Rect::new(-1280, 0, 1280, 700), 1.0, 200.0).0, -412);
        assert_eq!(corner(Rect::new(0, 0, 300, 150), 1.0, 200.0), (0, 0));
    }

    /// Next is clicked with a note half written, or with Notepad in front.
    #[test]
    fn the_guide_never_takes_the_focus() {
        let source = include_str!("guide.rs");
        let code = &source[..source.find("#[cfg(test)]\nmod tests").unwrap()];
        assert!(code.contains(".focusable(false)"));
        assert!(!code.contains("set_focus("));
    }
}
