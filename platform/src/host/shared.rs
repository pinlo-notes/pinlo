//! The half of the native surface host that is the same on every OS:
//!  the overlay, the Drawer, its tooltip and a square's menu, driven
//! from one cursor poll, exactly as the Win32 host has done since M2.
//!
//! Everything here was `host/windows.rs` until 2026-11-11, moved without a
//! change in behaviour. What stayed there, and what a macOS or Linux host
//! writes for itself, is the short list in [`Backend`] and [`Surface`]: where
//! a canvas goes on screen, what the pointer and the buttons are doing, and
//! what is in front. The loop that calls [`Host::poll_cursor`] and
//! [`Host::poll_foreground`] is the backend's too, because each OS waits for
//! input in its own way (see the top of `windows.rs` for why the Win32 one is
//! a timeout and not a posted message).

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

use super::{
    foreground_changed, note_menu_rows, Command, Event, NoteMenuAction, NoteRegion, SurfaceReport,
    TipRegion,
};
use crate::appearance::{os_prefers_light, Appearance, ResolvedTheme, Typeface};
use crate::drawer::{self, DrawerModel};
use crate::geometry::{monitor_at, Rect};
use crate::overlay::rules::{TypingDetector, TYPING_FADE};
use crate::overlay::{Effects, OverlayModel, Pointer};
use crate::paint::drawer::{
    edge_name, glow_frame, glow_window, layout_tip, paint_drawer, paint_glow, paint_tip,
    DrawerLook, Tip,
};
use crate::paint::menu::{layout_menu, paint_menu, MenuItem, MenuLayout};
use crate::paint::peek::{layout_peek, place_peek, PeekLayout, Side};
use crate::paint::{
    layout_card, layout_pictures, paint_notes, Canvas, Clay, Font, FontSet, NoteVisual,
    OverlayScene, PeekPlacement, StatusCard,
};
use crate::{ForegroundWatcher, PlatformError, Result};

/// How often the cursor is sampled while a surface is showing something.
///
/// 8 ms tracks a 120 Hz pointer without the flag lagging visibly behind it. The
/// M0 spike measured the cost of exactly this interval at 0.02% of the machine.
pub(super) const POLL_INTERVAL: Duration = Duration::from_millis(8);

/// How often the foreground application is sampled — far coarser than the 8
/// ms cursor poll, because switching apps is a human-timescale event and
/// `GetForegroundWindow` plus a process query is a heavier call than reading
/// a point. Runs on the same window-thread wait rather than a second thread,
/// per M3: two pollers would double the only background work Pinlo does at
/// idle, and only while `PollGate` already wants the cursor watched — a
/// hidden overlay and a hidden drawer have nothing to filter.
pub(super) const FOREGROUND_POLL_INTERVAL: Duration = Duration::from_millis(300);

/// How long the status card shows after an app comes to the front.
const STATUS_FOR: Duration = Duration::from_secs(3);

/// A point in physical virtual-screen pixels, the space every surface and
/// model works in.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct Point {
    pub x: i32,
    pub y: i32,
}

/// What the host asks whether it is held right now.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Input {
    /// The primary mouse button, as the user has set it up (left-handed
    /// swapped buttons included).
    Primary,
    /// The secondary mouse button, likewise.
    Secondary,
    /// Any of the three mouse buttons, physical: the typing fade's "a button
    /// is down, so this input is not typing".
    AnyButton,
    Escape,
}

/// One native window of the host's, and the bitmap behind it.
pub(super) trait Surface {
    /// Shows `canvas` with its top-left at `origin`. Does not show a hidden
    /// window; [`Surface::show`] does.
    fn present(&mut self, canvas: &Canvas, origin: (i32, i32));
    /// Shows the window without taking the foreground.
    fn show(&mut self);
    fn hide(&mut self);
    /// Lets the pointer through the whole window, or not.
    fn set_passthrough(&mut self, passthrough: bool);
    /// Moves and sizes the window to `rect`, ready for a canvas that size.
    fn resize(&mut self, rect: Rect) -> Result<()>;
    /// Where the window really is, when the OS can say.
    fn window_rect(&self) -> Option<Rect>;
    /// Puts the window back at `rect`, on top.
    fn place(&mut self, rect: Rect);
    /// Whether a window that is not on top has got above this one.
    fn buried(&self) -> bool;
    /// Back on top.
    fn raise(&mut self);
    fn destroy(&mut self);
    /// Frees what the window holds besides itself (the Win32 bitmap).
    fn release(&mut self);
    /// The memory the window is shown from, when a canvas may paint straight
    /// into it (one copy of the pixels, not two): `width * height`
    /// pixels for the size last created or resized, valid until the next
    /// `resize` or `release`. `None` keeps the canvas's own memory.
    fn bits(&mut self) -> Option<std::ptr::NonNull<u32>> {
        None
    }
}

/// A canvas for a window of `rect`'s size: over the window's own bitmap
/// when it lends one, else in memory of its own.
fn canvas_for<S: Surface>(surface: &mut S, rect: Rect) -> Canvas {
    let (width, height) = (rect.width.max(1) as u32, rect.height.max(1) as u32);
    match surface.bits() {
        // SAFETY: `Surface::bits` lends `width * height` pixels until the
        // next `resize` or `release`, and `Layer` replaces its canvas at
        // both (`Layer::resize`, `Layer::release`) before painting again.
        Some(bits) => unsafe { Canvas::over(width, height, bits) },
        None => Canvas::new(width, height),
    }
}

/// What the host asks the OS, besides its windows.
pub(super) trait Backend {
    type Surface: Surface;
    /// Where the pointer is, anywhere on the desktop.
    fn cursor(&self) -> Option<Point>;
    fn held(&self, input: Input) -> bool;
    /// The system's last-input time, as a tick that changes on any input
    /// (the typing fade; never a key hook).
    fn last_input_tick(&self) -> Option<u32>;
    /// The system's double-click time, in ms.
    fn double_click_ms(&self) -> u64;
    /// Whether one of Pinlo's own windows is in front.
    fn own_window_in_front(&self) -> bool;
    /// Whether a full-screen app is in front.
    fn full_screen_in_front(&self) -> bool;
    /// The monitor of the window in front, in physical pixels.
    fn foreground_monitor_rect(&self) -> Option<Rect>;
    /// Whether a click at `point` goes to one of the host's own windows.
    /// False when another window above them holds the point: a form over
    /// the desktop, any always-on-top window. The buttons are
    /// read by polling, so a press there reaches the poll as well.
    fn ours_at(&self, point: Point) -> bool;
    /// Whether a window above `surface` holds `point`: over a
    /// square, the pointer is then that window's, and the square neither
    /// grows nor peeks. Unlike [`Backend::ours_at`] this holds while the
    /// overlay is still click-through, before a square is hovered.
    fn covered_at(&self, point: Point, surface: &Self::Surface) -> bool;
    /// Ends the backend's loop, after the surfaces are destroyed.
    fn quit(&mut self);
}

/// Lets the poll thread sleep for free while nothing needs hit-testing, and
/// wake immediately when something does — the M0 spike's deferred item 5.
pub(super) struct PollGate {
    enabled: AtomicBool,
    stopped: AtomicBool,
}

impl PollGate {
    pub(super) fn new() -> PollGate {
        PollGate {
            enabled: AtomicBool::new(false),
            stopped: AtomicBool::new(false),
        }
    }

    fn set(&self, enabled: bool) {
        self.enabled.store(enabled, Ordering::Release);
    }

    pub(super) fn wanted(&self) -> bool {
        self.enabled.load(Ordering::Acquire) && !self.stopped.load(Ordering::Acquire)
    }

    pub(super) fn stop(&self) {
        self.stopped.store(true, Ordering::Release);
    }
}

pub(super) type Ready = Arc<(Mutex<Option<std::result::Result<(), String>>>, Condvar)>;

pub(super) fn publish_ready(ready: &Ready, outcome: std::result::Result<(), String>) {
    let (lock, signal) = &**ready;
    let mut slot = lock.lock().unwrap_or_else(|e| e.into_inner());
    if slot.is_none() {
        *slot = Some(outcome);
    }
    signal.notify_all();
}

/// Blocks until the surfaces' windows exist, so a caller can send commands
/// immediately and a failure surfaces here rather than as silence.
pub(super) fn wait_until_ready(ready: &Ready) -> Result<()> {
    let (lock, signal) = &**ready;
    let mut state = lock.lock().unwrap_or_else(|e| e.into_inner());
    while state.is_none() {
        let (next, timeout) = signal
            .wait_timeout(state, Duration::from_secs(5))
            .unwrap_or_else(|e| e.into_inner());
        state = next;
        if state.is_none() && timeout.timed_out() {
            return Err(PlatformError::Failed(
                "native surfaces did not start within 5s".into(),
            ));
        }
    }
    if let Some(Err(error)) = state.take() {
        return Err(PlatformError::Failed(error));
    }
    Ok(())
}

/// Handle to the running surfaces. Dropping it shuts the window thread down.
pub struct SurfaceHost {
    queue: Arc<Mutex<Vec<Command>>>,
    report: Arc<Mutex<SurfaceReport>>,
    polling: Arc<PollGate>,
    /// Wakes the backend's loop to drain the queue.
    wake: Box<dyn Fn() + Send + Sync>,
}

impl SurfaceHost {
    pub(super) fn new(
        queue: Arc<Mutex<Vec<Command>>>,
        report: Arc<Mutex<SurfaceReport>>,
        polling: Arc<PollGate>,
        wake: impl Fn() + Send + Sync + 'static,
    ) -> SurfaceHost {
        SurfaceHost {
            queue,
            report,
            polling,
            wake: Box::new(wake),
        }
    }

    pub fn send(&self, command: Command) {
        self.queue
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .push(command);
        (self.wake)();
    }

    pub fn report(&self) -> SurfaceReport {
        self.report
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    }
}

impl Drop for SurfaceHost {
    fn drop(&mut self) {
        self.send(Command::Shutdown);
        self.polling.stop();
    }
}

/// A square's menu, open: whose, laid out, what each row does, the row
/// under the pointer, and whether the primary button went down on it.
struct OpenMenu {
    note: String,
    layout: MenuLayout,
    actions: Vec<NoteMenuAction>,
    hovered: Option<usize>,
    pressed: bool,
}

/// One native window and the canvas drawn into it.
pub(super) struct Layer<S: Surface> {
    pub(super) surface: S,
    canvas: Canvas,
    /// Top-left of the canvas in physical virtual-screen pixels.
    origin: (i32, i32),
    pub(super) shown: bool,
    passthrough: bool,
}

impl<S: Surface> Layer<S> {
    /// A hidden layer over `rect`, letting the pointer through, as a new
    /// window starts.
    pub(super) fn new(mut surface: S, rect: Rect) -> Layer<S> {
        let canvas = canvas_for(&mut surface, rect);
        Layer {
            surface,
            canvas,
            origin: (rect.x, rect.y),
            shown: false,
            passthrough: true,
        }
    }

    fn bounds(&self) -> Rect {
        Rect::new(
            self.origin.0,
            self.origin.1,
            self.canvas.width() as i32,
            self.canvas.height() as i32,
        )
    }

    fn set_passthrough(&mut self, passthrough: bool) {
        self.passthrough = passthrough;
        self.surface.set_passthrough(passthrough);
    }

    fn resize(&mut self, rect: Rect) -> Result<()> {
        if rect.is_empty() || rect == self.bounds() {
            return Ok(());
        }
        self.surface.resize(rect)?;
        // The old bitmap is gone: the canvas over it goes before anything
        // paints.
        self.canvas = canvas_for(&mut self.surface, rect);
        self.origin = (rect.x, rect.y);
        Ok(())
    }

    fn hide(&mut self) {
        if !self.shown {
            return;
        }
        self.shown = false;
        self.surface.hide();
    }

    /// Frees the window's bitmap, and first the canvas that may paint into
    /// it.
    fn release(&mut self) {
        self.canvas = Canvas::new(1, 1);
        self.surface.release();
    }

    /// Pushes the canvas to the screen and shows the window if it was hidden.
    fn present(&mut self) {
        let width = self.canvas.width() as i32;
        let height = self.canvas.height() as i32;
        if width <= 0 || height <= 0 {
            return;
        }
        self.surface.present(&self.canvas, self.origin);
        if !self.shown {
            // An ambient surface appearing must never take the foreground
            // away from what the user is doing.
            self.surface.show();
            // And it comes up on top: a window shown again keeps its old
            // place, under whatever was raised since.
            self.surface.raise();
            self.shown = true;
        }
    }
}

/// Everything the window thread owns.
pub(super) struct Host<B: Backend> {
    pub(super) backend: B,
    pub(super) overlay: Layer<B::Surface>,
    overlay_model: OverlayModel,
    pub(super) drawer: Layer<B::Surface>,
    drawer_model: DrawerModel,
    /// The Drawer's tooltip: its own small window, always
    /// click-through, so the Drawer's bounds stay what the pointer can hit.
    pub(super) tip: Layer<B::Surface>,
    tip_layout: Option<Tip>,
    /// Ctrl+Shift+Alt+D's outline round the tab: its own
    /// click-through window, a little larger than the tab, so the outline can
    /// grow past it; and when it started, on `clock`, while it runs.
    pub(super) glow: Layer<B::Surface>,
    glow_since: Option<u64>,
    /// A square's menu (Pinlo's own look): its window, and the
    /// menu while it is open.
    pub(super) menu: Layer<B::Surface>,
    open_menu: Option<OpenMenu>,
    font: Option<Font>,
    queue: Arc<Mutex<Vec<Command>>>,
    report: Arc<Mutex<SurfaceReport>>,
    pub(super) polling: Arc<PollGate>,
    events: Box<dyn Fn(Event) + Send>,
    pub(super) running: bool,
    pub(super) mouse_messages: u64,
    /// Last sampled state of the left button, for edge detection.
    button_down: bool,
    /// The secondary button: its last state, and the square it went
    /// down on — released on the same square, it opens that square's menu.
    secondary_down: bool,
    secondary_on: Option<String>,
    /// `pub(super)` so a backend can hand in a watcher of its own: X11's
    /// answers from the front-window cache its events keep current.
    pub(super) foreground: Box<dyn ForegroundWatcher + Send>,
    /// `None` is "nothing focused" or "not sampled yet" — both read the same
    /// to `foreground_changed`, which is what keeps a quiet desktop from
    /// emitting an event it has no new information for.
    foreground_current: Option<String>,
    foreground_window_title: String,
    /// Sticky once `false`: a Wayland-shaped "unsupported here" answer does
    /// not change while the process runs, so there is no reason to keep
    /// paying for the call every 300 ms once it is known.
    pub(super) foreground_supported: bool,
    /// What Settings → Appearance chose, and the theme it resolves to
    /// right now — "system" is re-resolved on `WM_SETTINGCHANGE`.
    appearance: Appearance,
    theme: ResolvedTheme,
    /// The chosen typeface pair, each face falling back to `font`.
    /// `None` only if the embedded faces failed to parse, when the overlay
    /// draws in the system face as before.
    fonts: Option<FontSet>,
    /// The overlay model's clock starts here (the peek's 0.4 s).
    clock: Instant,
    /// The open peek, laid out once when it opens: whose, how, which side.
    peek_layout: Option<(String, PeekLayout, Side)>,
    /// The typing fade's reading of the last-input time (no hook).
    typing: TypingDetector,
    /// Whether one of Pinlo's own windows is in front: no fade, no card.
    pinlo_in_front: bool,
    /// The status card and when it tucks away.
    status: Option<(StatusCard, Instant)>,
    /// How many times the Drawer's window was found somewhere other than
    /// where the model put it, and put back (see `keep_drawer_in_place`).
    drawer_strays: u64,
}

/// The five windows a host is made of.
pub(super) struct Layers<S: Surface> {
    pub overlay: Layer<S>,
    pub drawer: Layer<S>,
    pub tip: Layer<S>,
    pub menu: Layer<S>,
    pub glow: Layer<S>,
}

impl<B: Backend> Host<B> {
    #[allow(clippy::too_many_arguments)]
    pub(super) fn new(
        backend: B,
        layers: Layers<B::Surface>,
        overlay_model: OverlayModel,
        drawer_model: DrawerModel,
        queue: Arc<Mutex<Vec<Command>>>,
        report: Arc<Mutex<SurfaceReport>>,
        polling: Arc<PollGate>,
        on_event: impl Fn(Event) + Send + 'static,
    ) -> Host<B> {
        let system_font = Font::system().ok();
        let fonts = FontSet::load(Typeface::default(), system_font.as_ref()).ok();
        Host {
            backend,
            overlay: layers.overlay,
            overlay_model,
            drawer: layers.drawer,
            drawer_model,
            tip: layers.tip,
            tip_layout: None,
            glow: layers.glow,
            glow_since: None,
            menu: layers.menu,
            open_menu: None,
            font: system_font,
            queue,
            report,
            polling,
            events: Box::new(on_event),
            running: true,
            mouse_messages: 0,
            button_down: false,
            secondary_down: false,
            secondary_on: None,
            foreground: crate::foreground_watcher(),
            foreground_current: None,
            foreground_window_title: String::new(),
            foreground_supported: true,
            appearance: Appearance::default(),
            theme: Appearance::default().theme.resolve(os_prefers_light()),
            fonts,
            clock: Instant::now(),
            peek_layout: None,
            typing: TypingDetector::default(),
            pinlo_in_front: false,
            status: None,
            drawer_strays: 0,
        }
    }

    /// First paint, once the backend has wired its windows to the host.
    pub(super) fn start(&mut self) {
        // A double-click on a square is the system's own double-click.
        let double_click = self.backend.double_click_ms();
        self.overlay_model.set_double_click_ms(double_click);
        self.repaint_overlay();
        self.repaint_drawer();
        self.after_change();
    }

    fn apply_overlay(&mut self, effects: Effects) {
        if let Some(passthrough) = effects.set_passthrough {
            self.overlay.set_passthrough(passthrough);
        }
        if effects.repaint {
            // An open card being resized is laid out again at its new size.
            if let Some(id) = self.overlay_model.resizing().map(str::to_string) {
                self.lay_out_card(&id);
            }
            self.repaint_overlay();
        }
        if let Some((id, rect)) = effects.moved {
            (self.events)(Event::NoteMoved { id, rect });
        }
        if let Some(id) = effects.activated {
            (self.events)(Event::NoteActivated { id });
        }
        if let Some(id) = effects.toggled {
            (self.events)(Event::NoteToggled { id });
        }
        if let Some((id, step)) = effects.picture_step {
            (self.events)(Event::NotePictureStep { id, step });
        }
        if let Some(id) = effects.edit {
            (self.events)(Event::NoteEditRequested { id });
        }
        if let Some((id, (width, height))) = effects.resized {
            (self.events)(Event::NoteResized { id, width, height });
        }
        self.after_change();
    }

    /// Lays out every open card — it needs the fonts, which is why
    /// the host does it — and gives each note its card's size.
    fn lay_out_cards(&self, notes: &mut [NoteVisual]) {
        let Some(fonts) = self.fonts.as_ref() else {
            return;
        };
        for note in notes {
            lay_out(note, fonts, None);
        }
    }

    /// Lays out one open card again at the size its rect has now (a resize
    /// in progress).
    fn lay_out_card(&mut self, id: &str) {
        let Some(fonts) = self.fonts.as_ref() else {
            return;
        };
        if let Some(note) = self.overlay_model.note_mut(id) {
            let s = note.scale();
            let size = (
                (note.rect.width as f32 / s).round() as i32,
                (note.rect.height as f32 / s).round() as i32,
            );
            lay_out(note, fonts, Some(size));
        }
    }

    fn apply_drawer(&mut self, effects: drawer::Effects) {
        if let Some(bounds) = effects.set_bounds {
            if bounds.is_empty() {
                self.drawer.hide();
            } else {
                let _ = self.drawer.resize(bounds);
            }
        }
        if let Some(passthrough) = effects.set_passthrough {
            self.drawer.set_passthrough(passthrough);
        }
        if effects.repaint {
            self.repaint_drawer();
        }
        if effects.anchors_changed {
            (self.events)(Event::DrawerAnchorsChanged {
                anchors: self.drawer_model.anchors().clone(),
                monitor: self.drawer_model.current_monitor().to_string(),
            });
        }
        if let Some(action) = effects.action {
            (self.events)(Event::DrawerAction(action));
        }
        self.after_change();
    }

    fn repaint_overlay(&mut self) {
        if !self.overlay_model.is_shown() {
            self.overlay.hide();
            return;
        }
        let peek = match (self.overlay_model.peek(), &self.peek_layout) {
            (Some((id, rect)), Some((owner, layout, side))) if id == owner => self
                .overlay_model
                .notes()
                .iter()
                .find(|n| n.id == id)
                .map(|note| PeekPlacement {
                    layout,
                    paper: note.color,
                    rect,
                    side: *side,
                    square: note.rect,
                }),
            _ => None,
        };
        let status = self.status.as_ref().map(|(card, _)| StatusCard {
            faded: self.overlay_model.is_faded(),
            ..card.clone()
        });
        let scene = OverlayScene {
            notes: self.overlay_model.notes(),
            hovered: self.overlay_model.hovered(),
            dragging: self.overlay_model.drag_origin(),
            peek,
            status: status.as_ref(),
            fade: if self.overlay_model.is_faded() {
                TYPING_FADE
            } else {
                1.0
            },
            clay: Clay::for_theme(self.theme),
            fonts: self.fonts.as_ref(),
        };
        paint_notes(&mut self.overlay.canvas, self.overlay.origin, &scene);
        let coming_back = !self.overlay.shown;
        self.overlay.present();
        if coming_back && self.drawer.shown {
            // The overlay comes up on top when it is shown again; the Drawer
            // stays above it.
            self.drawer.surface.raise();
        }
    }

    fn repaint_drawer(&mut self) {
        let bounds = self.drawer_model.bounds();
        if bounds.is_empty() {
            self.drawer.hide();
            self.repaint_tip();
            return;
        }
        if bounds != self.drawer.bounds() {
            let _ = self.drawer.resize(bounds);
        }
        // The drawer belongs to one monitor and is drawn at its scale (the
        // model's own), unlike the overlay, which spans every monitor.
        let clay = Clay::for_theme(self.theme);
        paint_drawer(
            &mut self.drawer.canvas,
            self.drawer.origin,
            &self.drawer_model,
            &DrawerLook {
                clay: &clay,
                overlay_visible: self.overlay_model.is_visible(),
            },
        );
        self.drawer.present();
        self.repaint_tip();
    }

    /// Shows, moves or hides the tooltip for the hovered button. Laid out
    /// (and painted) only when what it says or where it sits changes.
    fn repaint_tip(&mut self) {
        let wanted = match (
            self.drawer_model.hovered_button(),
            self.fonts.as_ref(),
            self.drawer_model.monitor(),
        ) {
            (Some((action, button)), Some(fonts), Some(monitor)) => Some(layout_tip(
                action,
                button,
                self.drawer_model.open_rect(),
                self.drawer_model.anchor().edge,
                monitor.work_area,
                self.overlay_model.is_visible(),
                fonts,
                self.drawer_model.scale(),
            )),
            _ => None,
        };
        if wanted == self.tip_layout {
            return;
        }
        self.tip_layout = wanted;
        let (Some(tip), Some(fonts)) = (&self.tip_layout, self.fonts.as_ref()) else {
            self.tip.hide();
            return;
        };
        if tip.window != self.tip.bounds() {
            let _ = self.tip.resize(tip.window);
        }
        let clay = Clay::for_theme(self.theme);
        paint_tip(&mut self.tip.canvas, self.tip.origin, tip, &clay, fonts);
        self.tip.present();
    }

    /// Ctrl+Shift+Alt+D: the Drawer, shown, at the top centre
    /// of the screen under the pointer, and an outline round it that draws
    /// in, then grows and fades, so the eye finds it.
    fn reveal_drawer(&mut self) {
        // Asked now, not on the last sample: one taken before the tray hid the
        // Drawer (no poll since) must not keep it hidden.
        self.refresh_suppressed();
        let (x, y) = match self.backend.cursor() {
            Some(point) => (point.x, point.y),
            None => {
                let tab = self.drawer_model.tab_rect();
                (tab.x, tab.y)
            }
        };
        let effects = self.drawer_model.reveal_at(x, y);
        self.apply_drawer(effects);
        // Hidden behind a full-screen app, there is nothing to point at.
        if self.drawer_model.bounds().is_empty() {
            self.glow_since = None;
            self.glow.hide();
            self.after_change();
            return;
        }
        self.glow_since = Some(self.clock.elapsed().as_millis() as u64);
        self.step_glow();
        self.after_change();
    }

    /// One frame of the outline, on the poll's 8 ms; hidden once it is over,
    /// or if the Drawer went (a full-screen app came up meanwhile).
    fn step_glow(&mut self) {
        let Some(since) = self.glow_since else {
            return;
        };
        let now = self.clock.elapsed().as_millis() as u64;
        let tab = self.drawer_model.tab_rect();
        let scale = self.drawer_model.scale();
        let screen = self.drawer_model.monitor().map(|m| m.bounds);
        let frame = glow_frame(now.saturating_sub(since), scale);
        let (Some(frame), Some(screen), false) =
            (frame, screen, self.drawer_model.bounds().is_empty())
        else {
            self.glow_since = None;
            self.glow.hide();
            self.after_change();
            return;
        };
        let window = glow_window(tab, screen, scale);
        if window.is_empty() {
            return;
        }
        if window != self.glow.bounds() {
            let _ = self.glow.resize(window);
        }
        let clay = Clay::for_theme(self.theme);
        paint_glow(
            &mut self.glow.canvas,
            self.glow.origin,
            tab,
            scale,
            frame,
            &clay,
        );
        self.glow.present();
    }

    /// Re-evaluates the poll gate and republishes the report.
    fn after_change(&mut self) {
        // The status card's 3 s are timed on the poll, so it keeps polling.
        // The outline is stepped on the poll too.
        let wanted = self.overlay_model.wants_pointer_polling()
            || self.drawer_model.wants_pointer_polling()
            || self.status.is_some()
            || self.glow_since.is_some();
        self.polling.set(wanted);

        let anchor = self.drawer_model.anchor();
        let report = SurfaceReport {
            overlay_visible: self.overlay_model.is_visible(),
            overlay_passthrough: self.overlay_model.is_passthrough(),
            overlay_dragging: self.overlay_model.is_dragging(),
            overlay_surface: self.overlay.bounds(),
            overlay_polling: wanted,
            overlay_mouse_messages: self.mouse_messages,
            drawer_visible: self.drawer_model.is_visible(),
            drawer_open: self.drawer_model.is_open(),
            drawer_held: self.drawer_model.is_held(),
            drawer_passthrough: self.drawer_model.is_passthrough(),
            drawer_bounds: self.drawer_model.bounds(),
            drawer_monitor: self.drawer_model.current_monitor().to_string(),
            drawer_edge: edge_name(anchor.edge).to_string(),
            monitors: self.overlay_model.monitors().to_vec(),
            regions: self
                .overlay_model
                .notes()
                .iter()
                .map(|n| NoteRegion {
                    id: n.id.clone(),
                    rect: n.rect,
                })
                .collect(),
            foreground_app: self.foreground_current.clone().unwrap_or_default(),
            foreground_window_title: self.foreground_window_title.clone(),
            foreground_supported: self.foreground_supported,
            theme: match self.theme {
                ResolvedTheme::Dark => "dark",
                ResolvedTheme::Light => "light",
            }
            .to_string(),
            overlay_faded: self.overlay_model.is_faded(),
            overlay_suppressed: self.overlay_model.is_suppressed(),
            drawer_strays: self.drawer_strays,
            drawer_glow: self.glow_since.map(|_| self.glow.bounds()),
            note_menu: self
                .open_menu
                .as_ref()
                .map(|menu| {
                    menu.layout
                        .items
                        .iter()
                        .zip(&menu.layout.rows)
                        .map(|(item, row)| TipRegion {
                            label: item.label.clone(),
                            rect: *row,
                        })
                        .collect()
                })
                .unwrap_or_default(),
            drawer_tip: self.tip_layout.as_ref().map(|tip| TipRegion {
                label: tip.label.to_string(),
                rect: tip.rect,
            }),
            status_card: match (&self.status, self.fonts.as_ref()) {
                (Some((card, _)), Some(fonts)) => Some(
                    StatusCard {
                        faded: self.overlay_model.is_faded(),
                        ..card.clone()
                    }
                    .rect(fonts),
                ),
                _ => None,
            },
            peek: self.overlay_model.peek().map(|(id, rect)| NoteRegion {
                id: id.to_string(),
                rect,
            }),
            typeface: match self.appearance.typeface {
                Typeface::Comfortaa => "comfortaa",
                Typeface::Outfit => "outfit",
            }
            .to_string(),
        };
        *self.report.lock().unwrap_or_else(|e| e.into_inner()) = report;
    }

    /// Re-reads Windows' app mode for a "system" preference and repaints if
    /// anything the surfaces are drawn with changed.
    pub(super) fn resolve_theme(&mut self) {
        self.theme = self.appearance.theme.resolve(os_prefers_light());
        // The tooltip repaints only when its layout changes; a new theme or
        // pair is a change its layout cannot see.
        self.tip_layout = None;
        self.repaint_overlay();
        self.repaint_drawer();
        self.after_change();
    }

    pub(super) fn refresh_monitors(&mut self) {
        let monitors = crate::monitors().unwrap_or_default();
        (self.events)(Event::MonitorsChanged(monitors.clone()));

        let overlay_effects = self.overlay_model.set_monitors(monitors.clone());
        let wanted = self.overlay_model.surface_bounds();
        if !wanted.is_empty() {
            let _ = self.overlay.resize(wanted);
        }
        self.apply_overlay(overlay_effects);

        let drawer_effects = self.drawer_model.set_monitors(monitors);
        self.apply_drawer(drawer_effects);
    }

    pub(super) fn drain_commands(&mut self) {
        let commands: Vec<Command> =
            std::mem::take(&mut *self.queue.lock().unwrap_or_else(|e| e.into_inner()));

        for command in commands {
            match command {
                Command::SetNotes(mut notes) => {
                    self.lay_out_cards(&mut notes);
                    let effects = self.overlay_model.set_notes(notes);
                    self.apply_overlay(effects);
                }
                Command::SetOverlayVisible(visible) => {
                    let effects = self.overlay_model.set_visible(visible);
                    self.apply_overlay(effects);
                    // The dot and the eye follow it.
                    self.repaint_drawer();
                }
                Command::SetDrawerVisible(visible) => {
                    let effects = self.drawer_model.set_visible(visible);
                    self.apply_drawer(effects);
                }
                Command::RevealDrawer => self.reveal_drawer(),
                Command::SetDrawerHeld(held) => {
                    let effects = self.drawer_model.set_held(held);
                    self.apply_drawer(effects);
                }
                Command::SetDrawerAnchors { anchors, monitor } => {
                    let effects = self.drawer_model.set_anchors(anchors);
                    self.apply_drawer(effects);
                    if let Some(monitor) = monitor {
                        let effects = self.drawer_model.set_current_monitor(&monitor);
                        self.apply_drawer(effects);
                    }
                }
                Command::SetAppearance(appearance) => {
                    if self.fonts.as_ref().map(|f| f.typeface) != Some(appearance.typeface) {
                        // Only the chosen pair is kept parsed.
                        self.fonts = FontSet::load(appearance.typeface, self.font.as_ref()).ok();
                        // Open cards are measured in the faces.
                        let mut notes = self.overlay_model.notes().to_vec();
                        if notes.iter().any(|n| n.card.is_some()) {
                            self.lay_out_cards(&mut notes);
                            let effects = self.overlay_model.set_notes(notes);
                            self.apply_overlay(effects);
                        }
                    }
                    self.appearance = appearance;
                    self.resolve_theme();
                }
                Command::ShowStatus {
                    app,
                    attached,
                    kept,
                } => self.show_status(app, attached, kept),
                Command::RefreshMonitors => self.refresh_monitors(),
                Command::Shutdown => {
                    self.running = false;
                    self.overlay.surface.destroy();
                    self.drawer.surface.destroy();
                    self.tip.surface.destroy();
                    self.menu.surface.destroy();
                    self.glow.surface.destroy();
                    self.backend.quit();
                }
            }
        }
    }

    pub(super) fn poll_cursor(&mut self) {
        self.step_glow();
        let Some(point) = self.backend.cursor() else {
            return;
        };
        if self.open_menu.is_some() {
            self.poll_menu(point);
            return;
        }
        // A release is handled before this tick's movement. Moved
        // first, a click released and followed by a quick move inside one
        // poll read as "still held, and moved": a drag. Measured: 7 of 10
        // such clicks on the Drawer's eye carried the tab off with them.
        let primary_down = self.backend.held(Input::Primary);
        if self.button_down && !primary_down {
            self.poll_button(point, false);
        }
        let now = self.clock.elapsed().as_millis() as u64;
        self.overlay_model.set_clock(now);
        self.drawer_model.set_clock(now);
        self.sample_typing(point, now);
        if self
            .status
            .as_ref()
            .is_some_and(|(_, until)| Instant::now() >= *until)
        {
            self.status = None;
            self.repaint_overlay();
            self.after_change();
        }

        // The drawer is on top of the overlay wherever they meet: it is the
        // smaller, deliberate target, and a note happening to sit under the
        // tab must not steal the hover that opens it.
        let drawer_effects = self.drawer_model.pointer_moved(point.x, point.y);
        if drawer_effects != drawer::Effects::default() {
            self.apply_drawer(drawer_effects);
        }

        let over_drawer = self.drawer_model.bounds().contains(point.x, point.y);
        // A square under another window is not the pointer's.
        // Asked only over a square: the answer walks the windows above.
        let covered = !over_drawer
            && self.overlay_model.note_at(point.x, point.y).is_some()
            && self.backend.covered_at(point, &self.overlay.surface);
        let overlay_effects = if over_drawer || covered {
            self.overlay_model.pointer_occluded()
        } else {
            self.overlay_model.pointer_moved(Pointer {
                x: point.x,
                y: point.y,
            })
        };
        if overlay_effects != Effects::default() {
            self.apply_overlay(overlay_effects);
        }

        self.poll_button(point, over_drawer);
        self.poll_secondary(point, over_drawer);
        // A single click on a square opens its note once no second click
        // has made it a double-click.
        let clicked = self.overlay_model.click_due();
        if clicked != Effects::default() {
            self.apply_overlay(clicked);
        }
        self.open_due_peek();
    }

    /// The secondary button on a square: pressed and released on the
    /// same square, it opens the square's menu at the pointer. Read by
    /// polling for the same reason the primary is (see the top of the file).
    fn poll_secondary(&mut self, point: Point, over_drawer: bool) {
        let down = self.backend.held(Input::Secondary);
        if down == self.secondary_down {
            return;
        }
        self.secondary_down = down;
        let covered = down && !self.backend.ours_at(point);
        let on = if over_drawer || covered || !self.overlay_model.is_shown() {
            None
        } else {
            self.overlay_model
                .note_at(point.x, point.y)
                .map(|note| note.id.clone())
        };
        if down {
            self.secondary_on = on;
            return;
        }
        let pressed = self.secondary_on.take();
        if let (Some(id), Some(released)) = (pressed, on) {
            if id == released {
                self.show_note_menu(id, point);
            }
        }
    }

    /// The square's menu: Set emoji…, Remove emoji (when it has one), Open
    /// note. Windows' own popup menu, owned by the overlay; the choice goes
    /// out as [`Event::NoteMenu`].
    fn show_note_menu(&mut self, id: String, point: Point) {
        let Some(fonts) = self.fonts.as_ref() else {
            return;
        };
        let note = self.overlay_model.notes().iter().find(|note| note.id == id);
        let has_emoji = note.is_some_and(|note| note.emoji.is_some());
        let card = note.and_then(|note| note.card.as_ref());
        let rows = note_menu_rows(
            card.is_some(),
            card.is_some_and(|card| card.full_strength),
            has_emoji,
            card.filter(|card| card.picture_count > 0)
                .map(|_| note.is_some_and(|note| note.pictures.is_empty())),
            note.is_some_and(|note| note.kept_on_desktop),
        );
        let items = rows
            .iter()
            .enumerate()
            .map(|(i, row)| MenuItem {
                label: row.label.to_string(),
                id: i,
                separator_before: row.separator_before,
                checked: row.checked,
            })
            .collect();
        let monitor = monitor_at(self.overlay_model.monitors(), point.x, point.y);
        let work_area = monitor
            .map(|m| m.work_area)
            .unwrap_or_else(|| self.overlay_model.surface_bounds());
        let scale = monitor.map(|m| m.scale as f32).unwrap_or(1.0);
        let layout = layout_menu(items, fonts, scale, (point.x, point.y), work_area);
        // The menu replaces the peek.
        let shut = self.overlay_model.shut_peek();
        self.apply_overlay(shut);
        self.open_menu = Some(OpenMenu {
            note: id,
            hovered: layout.row_at(point.x, point.y),
            layout,
            actions: rows.iter().map(|row| row.action).collect(),
            pressed: false,
        });
        self.repaint_menu();
        self.menu.set_passthrough(false);
        self.after_change();
    }

    /// Draws the open menu into its window.
    fn repaint_menu(&mut self) {
        let (Some(menu), Some(fonts)) = (&self.open_menu, self.fonts.as_ref()) else {
            return;
        };
        if menu.layout.window != self.menu.bounds() {
            let _ = self.menu.resize(menu.layout.window);
        }
        let clay = Clay::for_theme(self.theme);
        paint_menu(
            &mut self.menu.canvas,
            self.menu.origin,
            &menu.layout,
            menu.hovered,
            &clay,
            fonts,
        );
        self.menu.present();
    }

    fn close_menu(&mut self) {
        self.open_menu = None;
        self.menu.set_passthrough(true);
        self.menu.hide();
        self.after_change();
    }

    /// The menu while it is open: the row under the pointer lights; the
    /// primary button pressed and let go on a row picks it; a press outside
    /// it, Esc, or the overlay going away closes it. Read by polling, as the
    /// squares are, and never with a hook.
    fn poll_menu(&mut self, point: Point) {
        let primary = self.backend.held(Input::Primary);
        let secondary = self.backend.held(Input::Secondary);
        let escape = self.backend.held(Input::Escape);
        let shown = self.overlay_model.is_shown();
        let Some(menu) = self.open_menu.as_mut() else {
            return;
        };
        let inside = menu.layout.panel.contains(point.x, point.y);
        let hovered = menu.layout.row_at(point.x, point.y);
        let repaint = hovered != menu.hovered;
        menu.hovered = hovered;
        let mut close = escape || !shown;
        let mut choice = None;
        if primary != self.button_down {
            self.button_down = primary;
            if primary {
                if inside {
                    menu.pressed = true;
                } else {
                    close = true;
                }
            } else if std::mem::take(&mut menu.pressed) {
                if let Some(row) = hovered {
                    choice = menu.actions.get(menu.layout.items[row].id).copied();
                    close = true;
                }
            }
        }
        if secondary != self.secondary_down {
            self.secondary_down = secondary;
            if secondary && !inside {
                close = true;
            }
        }
        if close {
            let id = menu.note.clone();
            self.close_menu();
            if let Some(action) = choice {
                (self.events)(Event::NoteMenu { id, action });
            }
            return;
        }
        if repaint {
            self.repaint_menu();
        }
    }

    /// The typing fade: reads the last-input time against the cursor
    /// — input with the pointer still and no button down is typing — and
    /// fades the squares to 30 % until 1.5 s after it stops. Never while one
    /// of Pinlo's own windows is in front. No hook, no key data.
    fn sample_typing(&mut self, point: Point, now: u64) {
        let Some(tick) = self.backend.last_input_tick() else {
            return;
        };
        let button = self.backend.held(Input::AnyButton);
        self.typing.sample(tick, (point.x, point.y), button, now);
        if self.pinlo_in_front {
            self.typing.reset();
        }
        let faded = self.typing.typing(now);
        let effects = self.overlay_model.set_faded(faded);
        if effects != Effects::default() {
            self.apply_overlay(effects);
        }
    }

    /// Shows the status card on the foreground app's screen for 3 s.
    fn show_status(&mut self, app: String, attached: usize, kept: usize) {
        let monitors = self.overlay_model.monitors();
        let monitor = self
            .backend
            .foreground_monitor_rect()
            .and_then(|r| monitor_at(monitors, r.x + r.width / 2, r.y + r.height / 2))
            .or_else(|| monitors.iter().find(|m| m.is_primary))
            .or(monitors.first());
        let Some(monitor) = monitor else {
            return;
        };
        let card = StatusCard {
            app,
            attached,
            kept,
            faded: false,
            work_area: monitor.work_area,
            scale: monitor.scale as f32,
        };
        self.status = Some((card, Instant::now() + STATUS_FOR));
        self.repaint_overlay();
        self.after_change();
    }

    /// Opens the hovered square's peek once the pointer has rested on it for
    /// 0.4 s: laid out here (it needs the fonts) and placed beside the square
    /// inside its monitor's work area.
    fn open_due_peek(&mut self) {
        let Some(fonts) = self.fonts.as_ref() else {
            return;
        };
        let Some(note) = self.overlay_model.peek_due() else {
            return;
        };
        let scale = note.scale();
        // A note of pictures shows its first three, read small
        // and kept, so the next peek at it costs nothing.
        let layout = layout_peek(&note.peek, fonts, scale)
            .with_thumbs(|picture, w, h| crate::picture::thumbnail(&picture.path, w, h));
        let work_area = monitor_at(self.overlay_model.monitors(), note.rect.x, note.rect.y)
            .map(|m| m.work_area)
            .unwrap_or_else(|| self.overlay_model.surface_bounds());
        let (rect, side) = place_peek(note.rect, work_area, layout.width, layout.height, scale);
        let id = note.id.clone();
        self.peek_layout = Some((id.clone(), layout, side));
        let effects = self.overlay_model.open_peek(&id, rect);
        self.apply_overlay(effects);
    }

    /// Drives the drag latch from the edges of the primary button.
    ///
    /// See the note at the top of this file: the window does not reliably get
    /// `WM_LBUTTONDOWN`, so the press is read here instead. A press that lands
    /// on empty sheet latches nothing, so this does not make the overlay react
    /// to clicks in other applications.
    fn poll_button(&mut self, point: Point, over_drawer: bool) {
        let down = self.backend.held(Input::Primary);
        if down == self.button_down {
            return;
        }
        self.button_down = down;
        self.mouse_messages += 1;

        if down {
            if over_drawer {
                let effects = self.drawer_model.pointer_down(point.x, point.y);
                self.apply_drawer(effects);
            } else if self.backend.ours_at(point) {
                // Only a press the OS gave to the overlay: one on
                // a form or any window over a square is that window's.
                let effects = self.overlay_model.pointer_down(Pointer {
                    x: point.x,
                    y: point.y,
                });
                self.apply_overlay(effects);
            }
            return;
        }

        // Release: both models are told, because the gesture may have started
        // on one surface and ended over the other. Each ignores a release it
        // did not latch.
        let drawer_effects = self.drawer_model.pointer_up(point.x, point.y);
        if drawer_effects != drawer::Effects::default() {
            self.apply_drawer(drawer_effects);
        }
        let overlay_effects = self.overlay_model.pointer_up(Pointer {
            x: point.x,
            y: point.y,
        });
        if overlay_effects != Effects::default() {
            self.apply_overlay(overlay_effects);
        }
    }

    /// Samples the foreground application and, only on a real change, tells
    /// the shell about it and republishes the report.
    ///
    /// `PlatformError::Unsupported` latches `foreground_supported` off for
    /// the rest of the process — decision 5: the overlay must show
    /// everything and the UI must say plainly that detection is unavailable,
    /// never fall silent. A transient `Failed` is left alone; the next
    /// sample tries again.
    /// Puts the Drawer's window back where the model says it is, if it has
    /// strayed. Found on two screens: the window was left at a
    /// spot it had passed through mid-drag, on the other screen, while the
    /// model (and the hover that opens it) stayed where it had been dropped,
    /// so the tab was neither visible nor reachable. The trigger was not
    /// reproduced; this keeps the two agreeing whatever it was, and counts it
    /// (`drawer_strays` in the report) so the next one is seen.
    fn keep_drawer_in_place(&mut self) {
        let want = self.drawer_model.bounds();
        if want.is_empty() || !self.drawer.shown || self.drawer_model.is_dragging() {
            return;
        }
        let Some(real) = self.drawer.surface.window_rect() else {
            return;
        };
        if real == want {
            return;
        }
        self.drawer_strays += 1;
        eprintln!("drawer window strayed to {real:?}, model at {want:?}: put back");
        self.drawer.surface.place(want);
        self.repaint_drawer();
        self.after_change();
    }

    /// Puts the overlay and the Drawer back on top when a window that is not
    /// topmost has got above them (#3). Seen with Paint maximised:
    /// both kept `WS_EX_TOPMOST` and sat under it, so every square was gone
    /// while Paint was in front; hiding and showing them does not bring them
    /// back, `SetWindowPos(HWND_TOPMOST)` does. Checked on the foreground's
    /// 300 ms sample by a short walk up the z-order; nothing is moved unless
    /// one is buried.
    fn keep_on_top(&mut self) {
        for layer in [&mut self.overlay, &mut self.drawer] {
            if layer.shown && layer.surface.buried() {
                layer.surface.raise();
            }
        }
    }

    pub(super) fn poll_foreground(&mut self) {
        self.keep_drawer_in_place();
        self.keep_on_top();
        self.refresh_suppressed();

        // The rules above need only the window manager, not app detection,
        // so they run even where detection is unsupported (Linux before its
        // foreground module, Wayland always); only the sampling stops.
        self.sample_foreground();
    }

    /// On the 300 ms sample, whether Pinlo itself is in front (no
    /// fade, no card) and whether a full-screen app is (no squares, no tab).
    fn refresh_suppressed(&mut self) {
        self.pinlo_in_front = self.backend.own_window_in_front();
        let suppressed = !self.pinlo_in_front && self.backend.full_screen_in_front();
        let effects = self.overlay_model.set_suppressed(suppressed);
        if effects != Effects::default() {
            self.apply_overlay(effects);
        }
        // "Hide the overlay completely": the tab goes too.
        let effects = self.drawer_model.set_suppressed(suppressed);
        if effects != drawer::Effects::default() {
            self.apply_drawer(effects);
        }
    }

    /// Which app is in front, for the fades and the cards.
    fn sample_foreground(&mut self) {
        if !self.foreground_supported {
            return;
        }
        let sample = match self.foreground.current() {
            Ok(app) => app,
            Err(PlatformError::Unsupported(_)) => {
                self.foreground_supported = false;
                self.after_change();
                return;
            }
            Err(PlatformError::Failed(_)) => return,
        };

        let (identifier, window_title) = match &sample {
            Some(app) if !app.identifier.is_empty() => {
                (Some(app.identifier.clone()), app.window_title.clone())
            }
            _ => (None, String::new()),
        };

        if !foreground_changed(&self.foreground_current, &identifier) {
            return;
        }
        self.foreground_current = identifier.clone();
        self.foreground_window_title = window_title.clone();
        (self.events)(Event::ForegroundChanged {
            identifier: identifier.unwrap_or_default(),
            window_title,
        });
        self.after_change();
    }

    pub(super) fn teardown(&mut self) {
        self.polling.stop();
        self.overlay.release();
        self.drawer.release();
        self.tip.release();
        self.menu.release();
        self.glow.release();
    }
}

/// Lays out `note`'s open card, if it is one, at `size` (px at 100 %) or
/// the size the shell gave it, and sets its rect to the card's size.
fn lay_out(note: &mut NoteVisual, fonts: &FontSet, size: Option<(i32, i32)>) {
    let NoteVisual {
        card,
        pictures,
        peek,
        rect,
        ..
    } = note;
    let Some(card) = card.as_mut() else {
        return;
    };
    if !pictures.is_empty() {
        // A note with pictures shows only them, each read once
        // at most 1024 px and fitted here.
        let sizes: Vec<(u32, u32)> = pictures.iter().map(|p| (p.width, p.height)).collect();
        let layout = layout_pictures(&sizes, card.scale, size.or(card.size), |i| {
            crate::picture::source(&pictures[i].path)
        });
        rect.width = layout.width.round() as i32;
        rect.height = layout.height.round() as i32;
        card.pictures = Some(Arc::new(layout));
        card.layout = None;
        return;
    }
    let layout = layout_card(peek, fonts, card.scale, size.or(card.size));
    rect.width = layout.width.round() as i32;
    rect.height = layout.height.round() as i32;
    card.layout = Some(Arc::new(layout));
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::geometry::Monitor;
    use crate::paint::Color;

    /// A window that is never on screen.
    #[derive(Default)]
    struct FakeSurface {
        shows: u32,
        raises: u32,
    }

    impl Surface for FakeSurface {
        fn present(&mut self, _: &Canvas, _: (i32, i32)) {}
        fn show(&mut self) {
            self.shows += 1;
        }
        fn hide(&mut self) {}
        fn set_passthrough(&mut self, _: bool) {}
        fn resize(&mut self, _: Rect) -> Result<()> {
            Ok(())
        }
        fn window_rect(&self) -> Option<Rect> {
            None
        }
        fn place(&mut self, _: Rect) {}
        fn buried(&self) -> bool {
            false
        }
        fn raise(&mut self) {
            self.raises += 1;
        }
        fn destroy(&mut self) {}
        fn release(&mut self) {}
    }

    /// The pointer and the buttons, as a test sets them; `ours` is whether
    /// the click there would reach the host's own window.
    struct FakeOs {
        at: Point,
        primary: bool,
        secondary: bool,
        ours: bool,
        /// A full-screen app is in front.
        full_screen: bool,
    }

    impl Backend for FakeOs {
        type Surface = FakeSurface;
        fn cursor(&self) -> Option<Point> {
            Some(self.at)
        }
        fn held(&self, input: Input) -> bool {
            match input {
                Input::Primary => self.primary,
                Input::Secondary => self.secondary,
                Input::AnyButton => self.primary || self.secondary,
                Input::Escape => false,
            }
        }
        fn last_input_tick(&self) -> Option<u32> {
            None
        }
        fn double_click_ms(&self) -> u64 {
            100
        }
        fn own_window_in_front(&self) -> bool {
            false
        }
        fn full_screen_in_front(&self) -> bool {
            self.full_screen
        }
        fn foreground_monitor_rect(&self) -> Option<Rect> {
            None
        }
        fn ours_at(&self, _: Point) -> bool {
            self.ours
        }
        fn covered_at(&self, _: Point, _: &FakeSurface) -> bool {
            !self.ours
        }
        fn quit(&mut self) {}
    }

    const SQUARE: Rect = Rect::new(500, 500, 56, 56);

    /// A host with one square on one screen; the click at the square goes
    /// to the host's window only when `ours`.
    fn host(ours: bool) -> (Host<FakeOs>, Arc<Mutex<Vec<Event>>>) {
        let screen = Rect::new(0, 0, 1920, 1080);
        let mut overlay = OverlayModel::new();
        overlay.set_monitors(vec![Monitor {
            name: "DISPLAY1".into(),
            id: String::new(),
            bounds: screen,
            work_area: Rect::new(0, 0, 1920, 1032),
            scale: 1.0,
            is_primary: true,
        }]);
        overlay.set_notes(vec![NoteVisual {
            id: "covered".into(),
            rect: SQUARE,
            color: Color::rgb(232, 200, 106),
            opacity: 1.0,
            title: "Covered".into(),
            kept_on_desktop: true,
            reminder: false,
            attached: false,
            peek: Default::default(),
            emoji: None,
            card: None,
            pictures: Vec::new(),
            thumb: None,
        }]);
        let events = Arc::new(Mutex::new(Vec::new()));
        let sink = events.clone();
        let layer = |rect| Layer::new(FakeSurface::default(), rect);
        let mut host = Host::new(
            FakeOs {
                at: Point { x: 10, y: 10 },
                primary: false,
                secondary: false,
                ours,
                full_screen: false,
            },
            Layers {
                overlay: layer(screen),
                drawer: layer(Rect::new(904, 0, 112, 16)),
                tip: layer(Rect::new(0, 0, 1, 1)),
                menu: layer(Rect::new(0, 0, 1, 1)),
                glow: layer(Rect::new(0, 0, 1, 1)),
            },
            overlay,
            DrawerModel::new(),
            Arc::new(Mutex::new(Vec::new())),
            Arc::new(Mutex::new(SurfaceReport::default())),
            Arc::new(PollGate::new()),
            move |event| sink.lock().unwrap().push(event),
        );
        // As the backends do once their windows are up: the double-click
        // time is read here.
        host.start();
        (host, events)
    }

    /// Onto the square, a press and a release of one button, then past the
    /// double-click time.
    fn click_square(host: &mut Host<FakeOs>, secondary: bool) {
        host.backend.at = Point { x: 520, y: 520 };
        host.poll_cursor();
        let press = |host: &mut Host<FakeOs>, down: bool| {
            if secondary {
                host.backend.secondary = down;
            } else {
                host.backend.primary = down;
            }
            host.poll_cursor();
        };
        press(host, true);
        press(host, false);
        std::thread::sleep(Duration::from_millis(150));
        host.poll_cursor();
    }

    fn opened(events: &Arc<Mutex<Vec<Event>>>) -> Vec<String> {
        events
            .lock()
            .unwrap()
            .iter()
            .filter_map(|event| match event {
                Event::NoteActivated { id } => Some(id.clone()),
                _ => None,
            })
            .collect()
    }

    #[test]
    fn a_click_on_the_square_opens_it() {
        let (mut host, events) = host(true);
        click_square(&mut host, false);
        assert_eq!(opened(&events), ["covered"]);
    }

    #[test]
    fn a_click_on_a_window_over_a_square_does_not_reach_the_square() {
        // Closing a form with its ×, which sat over Packing list's
        // square, also opened Packing list. The overlay reads the button by
        // polling, so it must ask whose window the click went to.
        let (mut host, events) = host(false);
        click_square(&mut host, false);
        assert!(opened(&events).is_empty(), "opened {:?}", opened(&events));
    }

    #[test]
    fn a_square_under_another_window_neither_grows_nor_peeks() {
        // With a form over a square, the pointer moving on the
        // form grew the square and opened its peek through the form.
        let (mut host, _) = host(false);
        host.backend.at = Point { x: 520, y: 520 };
        host.poll_cursor();
        std::thread::sleep(Duration::from_millis(450));
        host.poll_cursor();
        assert_eq!(host.overlay_model.hovered(), None, "hovered under a window");
        assert!(host.overlay_model.peek().is_none(), "peeked under a window");

        // The window goes: the pointer, still there, is the square's again.
        host.backend.ours = true;
        host.poll_cursor();
        assert_eq!(host.overlay_model.hovered(), Some("covered"));
        std::thread::sleep(Duration::from_millis(450));
        host.poll_cursor();
        assert!(host.overlay_model.peek().is_some(), "it peeks once bare");
    }

    /// The test host's one screen, given to the Drawer too.
    fn drawer_on_screen(host: &mut Host<FakeOs>) {
        let monitors = host.overlay_model.monitors().to_vec();
        let effects = host.drawer_model.set_monitors(monitors);
        host.apply_drawer(effects);
    }

    #[test]
    fn the_drawer_comes_back_after_a_full_screen_app_with_the_desktop_notes_hidden() {
        // The desktop notes hidden, the Drawer alone on
        // screen; one full-screen moment hid it, and it never came back.
        let (mut host, _) = host(false);
        drawer_on_screen(&mut host);
        let effects = host.overlay_model.set_visible(false);
        host.apply_overlay(effects);
        assert!(host.polling.wanted(), "the Drawer alone keeps the poll");

        host.backend.full_screen = true;
        host.poll_foreground();
        assert!(
            !host.drawer_model.is_shown(),
            "hidden for the full-screen app"
        );
        assert!(host.polling.wanted(), "still sampling, to see it go");

        host.backend.full_screen = false;
        host.poll_foreground();
        assert!(host.drawer_model.is_shown(), "back once it has gone");
        assert!(!host.drawer_model.bounds().is_empty());
    }

    #[test]
    fn finding_the_drawer_asks_afresh_whether_a_full_screen_app_is_up() {
        // Hidden behind a full-screen app, then hidden from the tray: the
        // poll stops with that answer. The app has gone since.
        let (mut host, _) = host(false);
        drawer_on_screen(&mut host);
        host.backend.full_screen = true;
        host.poll_foreground();
        let effects = host.drawer_model.set_visible(false);
        host.apply_drawer(effects);
        host.backend.full_screen = false;

        host.reveal_drawer();
        assert!(host.drawer_model.is_shown());
        assert!(host.glow_since.is_some(), "and the outline plays");
    }

    #[test]
    fn the_menu_opens_only_for_a_square_the_click_reaches() {
        let (mut covered, _) = host(false);
        click_square(&mut covered, true);
        assert!(
            covered.open_menu.is_none(),
            "the menu opened under a window"
        );

        let (mut bare, _) = host(true);
        click_square(&mut bare, true);
        assert!(
            bare.open_menu.is_some(),
            "the menu didn't open on the square"
        );
    }

    /// A press and release of the primary button away from every note.
    fn click_away(host: &mut Host<FakeOs>) {
        host.backend.at = Point { x: 1500, y: 900 };
        host.poll_cursor();
        host.backend.primary = true;
        host.poll_cursor();
        host.backend.primary = false;
        host.poll_cursor();
    }

    #[test]
    fn the_menu_comes_up_on_top_each_time_it_opens() {
        // Opened again at the very same pixel, its window kept its
        // old place, under the overlay raised since.
        let (mut host, _) = host(true);
        click_square(&mut host, true);
        click_away(&mut host);
        assert!(host.open_menu.is_none(), "a click away closes it");
        click_square(&mut host, true);

        let menu = &host.menu.surface;
        assert_eq!(menu.shows, 2);
        assert_eq!(menu.raises, 2, "shown twice, raised {} times", menu.raises);
    }

    #[test]
    fn the_drawer_stays_above_the_overlay_when_the_overlay_comes_back() {
        let (mut host, _) = host(true);
        // The Drawer up (its model has no screen in this host).
        host.drawer.shown = true;
        let before = host.drawer.surface.raises;
        host.overlay_model.set_visible(false);
        host.repaint_overlay();
        host.overlay_model.set_visible(true);
        host.repaint_overlay();
        assert_eq!(host.overlay.surface.raises, 2, "the overlay came up twice");
        assert_eq!(
            host.drawer.surface.raises,
            before + 1,
            "and the Drawer after it"
        );
    }

    #[test]
    fn the_menu_shuts_the_peek() {
        // The menu opened beside the peek and both stayed.
        let (mut host, _) = host(true);
        host.backend.at = Point { x: 520, y: 520 };
        host.poll_cursor();
        std::thread::sleep(Duration::from_millis(450));
        host.poll_cursor();
        assert!(host.overlay_model.peek().is_some(), "the peek opened");

        click_square(&mut host, true);
        assert!(host.open_menu.is_some());
        assert_eq!(host.overlay_model.peek(), None);
    }

    #[test]
    fn the_peek_comes_back_once_the_menu_has_been_used() {
        // Seen live: Take off the desktop, the note put back,
        // and its square peeked no more until the pointer visited another.
        let (mut host, _) = host(true);
        let note = host.overlay_model.notes()[0].clone();
        click_square(&mut host, true);
        let row = host.open_menu.as_ref().unwrap().layout.rows[0];
        host.backend.at = Point {
            x: row.x + row.width / 2,
            y: row.y + row.height / 2,
        };
        host.poll_cursor();
        host.backend.primary = true;
        host.poll_cursor();
        host.backend.primary = false;
        host.poll_cursor();
        assert!(host.open_menu.is_none(), "the row closed the menu");
        // Take off the desktop: the note goes before the next poll sees the
        // pointer off its square, then comes back (put on the desktop again).
        host.overlay_model.set_notes(Vec::new());
        for _ in 0..3 {
            host.poll_cursor();
        }
        host.overlay_model.set_notes(vec![note]);

        host.backend.at = Point { x: 520, y: 520 };
        host.poll_cursor();
        std::thread::sleep(Duration::from_millis(450));
        host.poll_cursor();
        assert!(
            host.overlay_model.peek().is_some(),
            "the square peeks again"
        );
    }

    /// A window that lends its bitmap, as Win32's DIB section does,
    ///  and remembers what it was shown.
    #[derive(Default)]
    struct LendingSurface {
        bitmap: Vec<u32>,
        presented_from: Option<*const u32>,
        released: bool,
    }

    impl Surface for LendingSurface {
        fn present(&mut self, canvas: &Canvas, _: (i32, i32)) {
            self.presented_from = Some(canvas.pixels().as_ptr());
        }
        fn show(&mut self) {}
        fn hide(&mut self) {}
        fn set_passthrough(&mut self, _: bool) {}
        fn resize(&mut self, rect: Rect) -> Result<()> {
            self.bitmap = vec![7; (rect.width * rect.height) as usize];
            Ok(())
        }
        fn window_rect(&self) -> Option<Rect> {
            None
        }
        fn place(&mut self, _: Rect) {}
        fn buried(&self) -> bool {
            false
        }
        fn raise(&mut self) {}
        fn destroy(&mut self) {}
        fn release(&mut self) {
            self.bitmap = Vec::new();
            self.released = true;
        }
        fn bits(&mut self) -> Option<std::ptr::NonNull<u32>> {
            std::ptr::NonNull::new(self.bitmap.as_mut_ptr())
        }
    }

    #[test]
    fn a_layer_paints_straight_into_its_windows_bitmap() {
        // One copy of the overlay's pixels, not two.
        let surface = LendingSurface {
            bitmap: vec![7; 40 * 20],
            ..Default::default()
        };
        let mut layer = Layer::new(surface, Rect::new(0, 0, 40, 20));
        assert!(layer.canvas.is_lent());
        assert!(layer.surface.bitmap.iter().all(|&p| p == 0), "cleared");
        layer.canvas.fill_rounded_rect(
            crate::paint::canvas::Bounds::new(0.0, 0.0, 40.0, 20.0),
            0.0,
            crate::paint::canvas::Color::rgb(0, 0, 255),
        );
        layer.present();
        assert_eq!(
            layer.surface.presented_from,
            Some(layer.surface.bitmap.as_ptr())
        );
        assert!(layer.surface.bitmap.iter().all(|&p| p == 0xFF00_00FF));

        // A new size is a new bitmap: the canvas follows it.
        layer.resize(Rect::new(0, 0, 60, 30)).unwrap();
        assert_eq!(
            layer.canvas.pixels().as_ptr(),
            layer.surface.bitmap.as_ptr()
        );
        assert_eq!(layer.canvas.pixels().len(), 60 * 30);

        // Released, the canvas no longer points into it.
        layer.release();
        assert!(layer.surface.released);
        assert!(!layer.canvas.is_lent());
    }
}
