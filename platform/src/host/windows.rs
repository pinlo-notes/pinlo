//! The Win32 half of Pinlo's native surfaces: two layered windows on one
//! thread.
//!
//! ADR 0001 decided the overlay is drawn from Rust into a
//! `WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_NOACTIVATE` window rather than by
//! a webview, because WebView2's ~240 MB fixed floor is paid in exactly the
//! state a user sits in for hours. ADR 0002 brought the drawer along for the
//! same reason. This module owns the pixels and the message loop; every
//! decision about *behaviour* lives in `crate::overlay` and `crate::drawer`,
//! which have no Windows in them and are therefore testable.
//!
//! ## One window per surface, not one per monitor
//!
//! The overlay spans the union of every monitor. Coordinates are physical
//! virtual-screen pixels throughout, which is what makes a 150%-scaled monitor
//! at negative coordinates work without a single DPI conversion — the M0
//! spike's finding, kept.
//!
//! ## Why the cursor is still polled, and why the poll is *not* a thread
//!
//! A window carrying `WS_EX_TRANSPARENT` receives no mouse messages at all, so
//! it can never observe the pointer arriving. The M0 spike established that
//! this is a one-way door and that hit-testing has to happen outside the
//! window. It still does.
//!
//! What changed is where from. M0 polled on a second thread that posted a
//! message to the window every 8 ms, and that is a trap:
//! **`GetMessage` returns posted messages before hardware input.** A posted
//! message every 8 ms keeps the posted queue permanently non-empty, and mouse
//! input is then starved *indefinitely* — the window is the hit-test target,
//! `WindowFromPoint` names it, and not one `WM_LBUTTONDOWN` is ever delivered.
//! The drag latch cannot fire because the press never arrives.
//!
//! So the poll lives on the window thread instead, as the timeout of a
//! `MsgWaitForMultipleObjectsEx` wait. Input keeps its natural priority, there
//! is no second thread, and "stop polling while hidden" (item 5 on the spike's
//! deferred list) becomes an infinite timeout rather than a condvar.
//!
//! ## Why the button is polled too, rather than read from `WM_LBUTTONDOWN`
//!
//! The obvious design reads presses from the window's own messages. Measured
//! against `drag-harness.ps1`, that does not work here: with
//! `WS_EX_LAYERED | WS_EX_NOACTIVATE` the window reliably receives
//! `WM_MOUSEMOVE` and reliably does *not* receive `WM_LBUTTONDOWN` — the press
//! is consumed as an activation click before it is delivered, even with
//! `WM_MOUSEACTIVATE` answered `MA_NOACTIVATE`. The overlay looks correct to
//! every static check and cannot be dragged.
//!
//! So the button state is read with `GetAsyncKeyState` in the same 8 ms poll
//! that already reads the cursor, and the latch is driven from its edges. One
//! extra bit per sample, no dependence on message routing, and the drag no
//! longer needs `SetCapture` — a release is seen wherever it happens, which is
//! the property the latch actually wanted.
//!
//! ## The shared half
//!
//! The behaviour that does not depend on Win32 (the
//! models, painting, the poll's logic, the menu, the peek, the typing fade,
//! the foreground sample) lives in `shared.rs`. This file is the Win32
//! [`Backend`] and [`Surface`] it runs on, the message loop, and the window
//! procedure: everything here was moved out of that file's `Host` unchanged.

use std::sync::atomic::{AtomicIsize, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::thread;
use std::time::Instant;

use windows::core::{w, PCWSTR};
use windows::Win32::Foundation::RECT;
use windows::Win32::Foundation::{COLORREF, HINSTANCE, HWND, LPARAM, LRESULT, POINT, SIZE, WPARAM};
use windows::Win32::Graphics::Gdi::{
    CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, GdiFlush, GetDC, ReleaseDC,
    SelectObject, SetDIBits, AC_SRC_ALPHA, AC_SRC_OVER, BITMAPINFO, BITMAPINFOHEADER, BI_RGB,
    BLENDFUNCTION, DIB_RGB_COLORS, HBITMAP, HDC, HGDIOBJ,
};
use windows::Win32::Graphics::Gdi::{
    GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::Threading::GetCurrentProcessId;
use windows::Win32::System::Threading::INFINITE;
use windows::Win32::UI::Input::KeyboardAndMouse::{
    GetAsyncKeyState, GetDoubleClickTime, GetLastInputInfo, LASTINPUTINFO, VK_ESCAPE, VK_LBUTTON,
    VK_MBUTTON, VK_RBUTTON,
};
use windows::Win32::UI::Shell::{
    SHQueryUserNotificationState, QUNS_PRESENTATION_MODE, QUNS_RUNNING_D3D_FULL_SCREEN,
};
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW, GetCursorPos,
    GetWindowLongPtrW, MsgWaitForMultipleObjectsEx, PeekMessageW, PostMessageW, PostQuitMessage,
    RegisterClassExW, SetWindowLongPtrW, SetWindowPos, ShowWindow, TranslateMessage,
    UpdateLayeredWindow, GWLP_USERDATA, GWL_EXSTYLE, HWND_TOPMOST, MSG, MWMO_INPUTAVAILABLE,
    PM_REMOVE, QS_ALLINPUT, SWP_FRAMECHANGED, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER,
    SW_HIDE, SW_SHOWNOACTIVATE, ULW_ALPHA, WM_APP, WM_DISPLAYCHANGE, WM_DPICHANGED,
    WM_MOUSEACTIVATE, WM_MOUSEMOVE, WM_NCCREATE, WM_QUIT, WM_SETTINGCHANGE, WNDCLASSEXW,
    WS_EX_LAYERED, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_EX_TRANSPARENT, WS_POPUP,
};
use windows::Win32::UI::WindowsAndMessaging::{
    GetAncestor, GetClassNameW, GetForegroundWindow, GetSystemMetrics, GetWindow, GetWindowRect,
    GetWindowThreadProcessId, IsWindowVisible, LoadCursorW, WindowFromPoint, GA_ROOT, GW_HWNDPREV,
    IDC_ARROW, SM_SWAPBUTTON,
};

use super::shared::{
    publish_ready, wait_until_ready, Backend, Host, Input, Layer, Layers, Point, PollGate, Ready,
    Surface, SurfaceHost, FOREGROUND_POLL_INTERVAL, POLL_INTERVAL,
};
use super::{
    Command, Event, SurfaceReport, DRAWER_GLOW_WINDOW_TITLE, DRAWER_TIP_WINDOW_TITLE,
    DRAWER_WINDOW_TITLE, MENU_WINDOW_TITLE, OVERLAY_WINDOW_TITLE,
};
use crate::drawer::DrawerModel;
use crate::geometry::{virtual_bounds, Rect};
use crate::overlay::OverlayModel;
use crate::paint::Canvas;
use crate::{PlatformError, Result};

const WM_PINLO_COMMAND: u32 = WM_APP + 1;

/// The shared host on Win32.
type Win32Host = Host<Win32>;

/// One layered window and the bitmap behind it.
pub(super) struct Win32Surface {
    hwnd: HWND,
    dib: HBITMAP,
    /// The DIB section's pixels, which the layer's canvas paints straight
    /// into.
    bits: std::ptr::NonNull<u32>,
    dc: HDC,
    previous: HGDIOBJ,
}

impl Win32Surface {
    fn create(
        class: PCWSTR,
        title: &str,
        instance: HINSTANCE,
        rect: Rect,
    ) -> Result<Layer<Win32Surface>> {
        let wide: Vec<u16> = title.encode_utf16().chain(std::iter::once(0)).collect();

        let hwnd = unsafe {
            CreateWindowExW(
                // NOACTIVATE is the M0 spike's deferred item 2: without it,
                // clicking a note steals focus from whatever the user was
                // working in — wrong for an ambient surface, and it would also
                // break M3's foreground-app auto-tagging by making Pinlo
                // itself the foreground app.
                WS_EX_LAYERED
                    | WS_EX_TRANSPARENT
                    | WS_EX_NOACTIVATE
                    | WS_EX_TOOLWINDOW
                    | WS_EX_TOPMOST,
                class,
                PCWSTR(wide.as_ptr()),
                WS_POPUP,
                rect.x,
                rect.y,
                rect.width.max(1),
                rect.height.max(1),
                None,
                None,
                instance,
                None,
            )
        }
        .map_err(|e| PlatformError::Failed(format!("CreateWindowExW({title}): {e}")))?;

        let (dib, bits, dc, previous) = create_bitmap(rect)?;
        Ok(Layer::new(
            Win32Surface {
                hwnd,
                dib,
                bits,
                dc,
                previous,
            },
            rect,
        ))
    }
}

impl Surface for Win32Surface {
    fn bits(&mut self) -> Option<std::ptr::NonNull<u32>> {
        Some(self.bits)
    }

    fn set_passthrough(&mut self, passthrough: bool) {
        unsafe {
            let current = GetWindowLongPtrW(self.hwnd, GWL_EXSTYLE) as u32;
            let next = if passthrough {
                current | WS_EX_TRANSPARENT.0
            } else {
                current & !WS_EX_TRANSPARENT.0
            };
            SetWindowLongPtrW(self.hwnd, GWL_EXSTYLE, next as isize);

            // `SetWindowLongPtrW` alone is not enough, and the failure is
            // silent and confusing: `WindowFromPoint` reads the new style and
            // happily names this window, while the input system keeps routing
            // clicks past it from its cached frame. The overlay then looks
            // interactive to every measurement and is dead to the pointer.
            // `SWP_FRAMECHANGED` is what makes the change real.
            let _ = SetWindowPos(
                self.hwnd,
                None,
                0,
                0,
                0,
                0,
                SWP_FRAMECHANGED | SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE,
            );
        }
    }

    fn resize(&mut self, rect: Rect) -> Result<()> {
        let (dib, bits, dc, previous) = create_bitmap(rect)?;
        self.release();
        self.dib = dib;
        self.bits = bits;
        self.dc = dc;
        self.previous = previous;

        unsafe {
            let _ = SetWindowPos(
                self.hwnd,
                HWND_TOPMOST,
                rect.x,
                rect.y,
                rect.width.max(1),
                rect.height.max(1),
                SWP_NOACTIVATE,
            );
        }
        Ok(())
    }

    fn hide(&mut self) {
        unsafe {
            let _ = ShowWindow(self.hwnd, SW_HIDE);
        }
    }

    fn present(&mut self, canvas: &Canvas, origin: (i32, i32)) {
        let width = canvas.width() as i32;
        let height = canvas.height() as i32;

        unsafe {
            if std::ptr::eq(canvas.pixels().as_ptr(), self.bits.as_ptr()) {
                // The canvas painted into the DIB itself: nothing
                // to copy, only GDI's batch to settle before it reads them.
                let _ = GdiFlush();
            } else {
                let info = top_down_bgra(width, height);
                SetDIBits(
                    self.dc,
                    self.dib,
                    0,
                    height as u32,
                    canvas.pixels().as_ptr() as *const core::ffi::c_void,
                    &info,
                    DIB_RGB_COLORS,
                );
            }

            let screen = GetDC(None);
            let position = POINT {
                x: origin.0,
                y: origin.1,
            };
            let size = SIZE {
                cx: width,
                cy: height,
            };
            let source = POINT { x: 0, y: 0 };
            let blend = BLENDFUNCTION {
                BlendOp: AC_SRC_OVER as u8,
                BlendFlags: 0,
                SourceConstantAlpha: 255,
                AlphaFormat: AC_SRC_ALPHA as u8,
            };

            let _ = UpdateLayeredWindow(
                self.hwnd,
                screen,
                Some(&position),
                Some(&size),
                self.dc,
                Some(&source),
                COLORREF(0),
                Some(&blend),
                ULW_ALPHA,
            );
            ReleaseDC(None, screen);
        }
    }

    fn show(&mut self) {
        // SHOWNOACTIVATE, not SHOW: an ambient surface appearing must never
        // take the foreground away from what the user is doing.
        unsafe {
            let _ = ShowWindow(self.hwnd, SW_SHOWNOACTIVATE);
        }
    }

    fn window_rect(&self) -> Option<Rect> {
        let mut real = RECT::default();
        if unsafe { GetWindowRect(self.hwnd, &mut real) }.is_err() {
            return None;
        }
        Some(Rect::new(
            real.left,
            real.top,
            real.right - real.left,
            real.bottom - real.top,
        ))
    }

    fn place(&mut self, rect: Rect) {
        unsafe {
            let _ = SetWindowPos(
                self.hwnd,
                HWND_TOPMOST,
                rect.x,
                rect.y,
                rect.width,
                rect.height,
                SWP_NOACTIVATE,
            );
        }
    }

    fn buried(&self) -> bool {
        buried(self.hwnd)
    }

    fn raise(&mut self) {
        unsafe {
            let _ = SetWindowPos(
                self.hwnd,
                HWND_TOPMOST,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
            );
        }
    }

    fn destroy(&mut self) {
        unsafe {
            let _ = DestroyWindow(self.hwnd);
        }
    }

    fn release(&mut self) {
        unsafe {
            SelectObject(self.dc, self.previous);
            let _ = DeleteDC(self.dc);
            let _ = DeleteObject(HGDIOBJ(self.dib.0));
        }
    }
}

/// What the shared host asks Windows.
pub(super) struct Win32;

impl Backend for Win32 {
    type Surface = Win32Surface;

    /// `GetCursorPos` already reports virtual-screen physical pixels, which
    /// is the space overlay hit regions are expressed in.
    fn cursor(&self) -> Option<Point> {
        let mut point = POINT::default();
        unsafe { GetCursorPos(&mut point) }.ok()?;
        Some(Point {
            x: point.x,
            y: point.y,
        })
    }

    fn held(&self, input: Input) -> bool {
        let held = |key: i32| unsafe { GetAsyncKeyState(key) as u16 & 0x8000 != 0 };
        match input {
            Input::Primary => held(primary_button()),
            Input::Secondary => held(secondary_button()),
            Input::AnyButton => {
                held(VK_LBUTTON.0 as i32) || held(VK_RBUTTON.0 as i32) || held(VK_MBUTTON.0 as i32)
            }
            Input::Escape => held(VK_ESCAPE.0 as i32),
        }
    }

    fn last_input_tick(&self) -> Option<u32> {
        let mut info = LASTINPUTINFO {
            cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32,
            dwTime: 0,
        };
        if !unsafe { GetLastInputInfo(&mut info) }.as_bool() {
            return None;
        }
        Some(info.dwTime)
    }

    fn double_click_ms(&self) -> u64 {
        unsafe { GetDoubleClickTime() as u64 }
    }

    fn own_window_in_front(&self) -> bool {
        own_window_in_front()
    }

    fn full_screen_in_front(&self) -> bool {
        full_screen_in_front()
    }

    fn foreground_monitor_rect(&self) -> Option<Rect> {
        foreground_monitor_rect()
    }

    /// The OS's own answer: `WindowFromPoint` names the window a click there
    /// goes to, skipping click-through windows and a layered window's clear
    /// pixels. Over a square the overlay has stopped being click-through,
    /// so it is named unless something is above it.
    fn ours_at(&self, point: Point) -> bool {
        unsafe {
            let hwnd = WindowFromPoint(POINT {
                x: point.x,
                y: point.y,
            });
            if hwnd.0.is_null() {
                return false;
            }
            is_surface(GetAncestor(hwnd, GA_ROOT))
        }
    }

    /// `WindowFromPoint` names the window a click there would reach. Until
    /// a square is hovered the overlay is click-through, so that may be a
    /// window below it (the desktop, an app): only one above the overlay
    /// covers the square.
    fn covered_at(&self, point: Point, surface: &Win32Surface) -> bool {
        unsafe {
            let hwnd = WindowFromPoint(POINT {
                x: point.x,
                y: point.y,
            });
            if hwnd.0.is_null() {
                return false;
            }
            let root = GetAncestor(hwnd, GA_ROOT);
            !is_surface(root) && above(surface.hwnd, root)
        }
    }

    fn quit(&mut self) {
        unsafe { PostQuitMessage(0) };
    }
}

/// Starts both surfaces on one thread and returns once their windows exist.
pub fn spawn(on_event: impl Fn(Event) + Send + 'static) -> Result<SurfaceHost> {
    let hwnd = Arc::new(AtomicIsize::new(0));
    let queue = Arc::new(Mutex::new(Vec::new()));
    let report = Arc::new(Mutex::new(SurfaceReport::default()));
    let polling = Arc::new(PollGate::new());
    let ready: Ready = Arc::new((Mutex::new(None), Condvar::new()));

    {
        let (hwnd, queue, report, polling, ready) = (
            hwnd.clone(),
            queue.clone(),
            report.clone(),
            polling.clone(),
            ready.clone(),
        );
        thread::Builder::new()
            .name("pinlo-surfaces".into())
            .spawn(move || {
                if let Err(error) = window_thread(&hwnd, queue, report, polling, &ready, on_event) {
                    publish_ready(&ready, Err(error.to_string()));
                }
            })
            .map_err(|e| PlatformError::Failed(format!("surface thread: {e}")))?;
    }

    wait_until_ready(&ready)?;

    // A command wakes the window thread with a posted message; it is drained
    // on the thread that owns the windows.
    Ok(SurfaceHost::new(queue, report, polling, move || {
        let hwnd = hwnd.load(Ordering::Acquire);
        if hwnd != 0 {
            unsafe {
                let _ = PostMessageW(HWND(hwnd as *mut _), WM_PINLO_COMMAND, WPARAM(0), LPARAM(0));
            }
        }
    }))
}

/// The window thread's loop: pump every pending message, then poll the cursor
/// when the wait times out.
///
/// `MsgWaitForMultipleObjectsEx` rather than `GetMessage` because the poll has
/// to be a *timeout*, not a message. See the note at the top of this file:
/// posted messages outrank hardware input, so a poll delivered by
/// `PostMessage` at 8 ms starves the window of the very clicks it exists to
/// receive.
fn pump(host: &mut Win32Host) {
    let mut message = MSG::default();
    let mut last_poll = Instant::now();
    // Starts elapsed rather than "now": a surface that is already visible
    // when the thread starts should not wait a full 300 ms for its first
    // foreground sample.
    let mut last_foreground_poll = Instant::now() - FOREGROUND_POLL_INTERVAL;

    while host.running {
        let timeout = if host.polling.wanted() {
            POLL_INTERVAL.as_millis() as u32
        } else {
            // Nothing to hit-test: sleep until something happens. This is the
            // M0 spike's deferred item 5, and it now costs exactly nothing.
            INFINITE
        };

        unsafe {
            MsgWaitForMultipleObjectsEx(None, timeout, QS_ALLINPUT, MWMO_INPUTAVAILABLE);

            while PeekMessageW(&mut message, None, 0, 0, PM_REMOVE).as_bool() {
                if message.message == WM_QUIT {
                    host.running = false;
                    return;
                }
                let _ = TranslateMessage(&message);
                DispatchMessageW(&message);
            }
        }

        if host.polling.wanted() && last_poll.elapsed() >= POLL_INTERVAL {
            host.poll_cursor();
            last_poll = Instant::now();
        }

        // Decision 3: detection only runs while a surface is visible. Reusing
        // `polling.wanted()` rather than a separate visibility flag is the
        // point — it is already "does anything need the pointer watched",
        // which is zero work exactly when nothing has anything to filter.
        if host.polling.wanted()
            && host.foreground_supported
            && last_foreground_poll.elapsed() >= FOREGROUND_POLL_INTERVAL
        {
            host.poll_foreground();
            last_foreground_poll = Instant::now();
        }
    }
}

fn window_thread(
    hwnd_slot: &Arc<AtomicIsize>,
    queue: Arc<Mutex<Vec<Command>>>,
    report: Arc<Mutex<SurfaceReport>>,
    polling: Arc<PollGate>,
    ready: &Ready,
    on_event: impl Fn(Event) + Send + 'static,
) -> Result<()> {
    crate::declare_dpi_aware()?;

    let instance = unsafe { GetModuleHandleW(None) }
        .map_err(|e| PlatformError::Failed(format!("GetModuleHandleW: {e}")))?;
    let instance = HINSTANCE::from(instance);

    let class = WNDCLASSEXW {
        cbSize: std::mem::size_of::<WNDCLASSEXW>() as u32,
        lpfnWndProc: Some(window_proc),
        hInstance: instance,
        // Without a class cursor Windows leaves whatever it drew last over
        // these windows: on one machine, a busy cursor over the open
        // Drawer.
        hCursor: unsafe { LoadCursorW(None, IDC_ARROW) }.unwrap_or_default(),
        lpszClassName: w!("PinloSurface"),
        ..Default::default()
    };
    // A duplicate registration after a restart is not worth failing on;
    // CreateWindowExW is the real check.
    unsafe { RegisterClassExW(&class) };

    let monitors = crate::monitors().unwrap_or_default();
    let overlay_rect = virtual_bounds(&monitors);

    let mut overlay_model = OverlayModel::new();
    overlay_model.set_monitors(monitors.clone());
    let mut drawer_model = DrawerModel::new();
    drawer_model.set_monitors(monitors.clone());

    let overlay = Win32Surface::create(
        w!("PinloSurface"),
        OVERLAY_WINDOW_TITLE,
        instance,
        if overlay_rect.is_empty() {
            Rect::new(0, 0, 1, 1)
        } else {
            overlay_rect
        },
    )?;
    let drawer_rect = drawer_model.bounds();
    let drawer = Win32Surface::create(
        w!("PinloSurface"),
        DRAWER_WINDOW_TITLE,
        instance,
        if drawer_rect.is_empty() {
            Rect::new(0, 0, 1, 1)
        } else {
            drawer_rect
        },
    )?;
    let tip = Win32Surface::create(
        w!("PinloSurface"),
        DRAWER_TIP_WINDOW_TITLE,
        instance,
        Rect::new(0, 0, 1, 1),
    )?;

    let menu = Win32Surface::create(
        w!("PinloSurface"),
        MENU_WINDOW_TITLE,
        instance,
        Rect::new(0, 0, 1, 1),
    )?;

    let glow = Win32Surface::create(
        w!("PinloSurface"),
        DRAWER_GLOW_WINDOW_TITLE,
        instance,
        Rect::new(0, 0, 1, 1),
    )?;

    let mut host = Box::new(Host::new(
        Win32,
        Layers {
            overlay,
            drawer,
            tip,
            menu,
            glow,
        },
        overlay_model,
        drawer_model,
        queue,
        report,
        polling,
        on_event,
    ));

    let pointer = host.as_mut() as *mut Win32Host as isize;
    unsafe {
        SetWindowLongPtrW(host.overlay.surface.hwnd, GWLP_USERDATA, pointer);
        SetWindowLongPtrW(host.drawer.surface.hwnd, GWLP_USERDATA, pointer);
        SetWindowLongPtrW(host.tip.surface.hwnd, GWLP_USERDATA, pointer);
        SetWindowLongPtrW(host.menu.surface.hwnd, GWLP_USERDATA, pointer);
        SetWindowLongPtrW(host.glow.surface.hwnd, GWLP_USERDATA, pointer);
    }
    hwnd_slot.store(host.overlay.surface.hwnd.0 as isize, Ordering::Release);

    host.start();

    publish_ready(ready, Ok(()));

    pump(&mut host);

    host.teardown();
    hwnd_slot.store(0, Ordering::Release);
    Ok(())
}

/// The bitmap header the canvas is shaped like.
///
/// Negative height means top-down, which is the order the canvas rasterises
/// in. Bottom-up would need every frame flipped before it could be shown.
fn top_down_bgra(width: i32, height: i32) -> BITMAPINFO {
    BITMAPINFO {
        bmiHeader: BITMAPINFOHEADER {
            biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: width,
            biHeight: -height,
            biPlanes: 1,
            biBitCount: 32,
            biCompression: BI_RGB.0,
            ..Default::default()
        },
        ..Default::default()
    }
}

/// A top-down 32-bit BGRA DIB selected into a memory DC — exactly what
/// `UpdateLayeredWindow` reads, so the canvas paints straight into its
/// bits with no copy and no conversion pass.
fn create_bitmap(rect: Rect) -> Result<(HBITMAP, std::ptr::NonNull<u32>, HDC, HGDIOBJ)> {
    let width = rect.width.max(1);
    let height = rect.height.max(1);

    let info = top_down_bgra(width, height);

    let mut bits: *mut core::ffi::c_void = std::ptr::null_mut();
    let dib = unsafe { CreateDIBSection(None, &info, DIB_RGB_COLORS, &mut bits, None, 0) }
        .map_err(|e| PlatformError::Failed(format!("CreateDIBSection: {e}")))?;
    let Some(bits) = std::ptr::NonNull::new(bits as *mut u32) else {
        unsafe {
            let _ = DeleteObject(HGDIOBJ(dib.0));
        }
        return Err(PlatformError::Failed(
            "CreateDIBSection gave no bits".into(),
        ));
    };

    let dc = unsafe { CreateCompatibleDC(None) };
    if dc.is_invalid() {
        unsafe {
            let _ = DeleteObject(HGDIOBJ(dib.0));
        }
        return Err(PlatformError::Failed("CreateCompatibleDC failed".into()));
    }
    let previous = unsafe { SelectObject(dc, HGDIOBJ(dib.0)) };

    Ok((dib, bits, dc, previous))
}

/// The primary mouse button's virtual key. `GetAsyncKeyState` reads the
/// *physical* buttons, so with the buttons swapped in Windows' mouse settings
/// (a left-handed setup) the primary click is `VK_RBUTTON`. Found on one
/// machine: reading `VK_LBUTTON` there, no real click or drag ever
/// reached the Drawer or the squares, while hover, and every harness (which
/// injects a physical left press), worked. Read on every poll: the setting
/// can change while Pinlo runs, and the call is cheap.
fn secondary_button() -> i32 {
    if unsafe { GetSystemMetrics(SM_SWAPBUTTON) } != 0 {
        VK_LBUTTON.0 as i32
    } else {
        VK_RBUTTON.0 as i32
    }
}

fn primary_button() -> i32 {
    if unsafe { GetSystemMetrics(SM_SWAPBUTTON) } != 0 {
        VK_RBUTTON.0 as i32
    } else {
        VK_LBUTTON.0 as i32
    }
}

/// Whether a visible window that is not topmost sits above `hwnd`. Only the
/// topmost band is walked (the taskbar, a few others): the first window
/// found that is not topmost answers it.
fn buried(hwnd: HWND) -> bool {
    let mut above = unsafe { GetWindow(hwnd, GW_HWNDPREV) };
    for _ in 0..256 {
        let Ok(window) = above else {
            return false;
        };
        if window.0.is_null() {
            return false;
        }
        unsafe {
            if IsWindowVisible(window).as_bool() {
                let style = GetWindowLongPtrW(window, GWL_EXSTYLE) as u32;
                if style & WS_EX_TOPMOST.0 == 0 {
                    return true;
                }
            }
            above = GetWindow(window, GW_HWNDPREV);
        }
    }
    false
}

/// Whether `window` is one of the host's surfaces (by its class).
fn is_surface(window: HWND) -> bool {
    let mut class = [0u16; 64];
    let length = unsafe { GetClassNameW(window, &mut class) }.max(0) as usize;
    String::from_utf16_lossy(&class[..length]) == "PinloSurface"
}

/// Whether `window` is above `hwnd` in the z-order. The overlay is
/// topmost, so only the topmost band above it is walked.
fn above(hwnd: HWND, window: HWND) -> bool {
    let mut next = unsafe { GetWindow(hwnd, GW_HWNDPREV) };
    for _ in 0..256 {
        let Ok(found) = next else {
            return false;
        };
        if found.0.is_null() {
            return false;
        }
        if found == window {
            return true;
        }
        next = unsafe { GetWindow(found, GW_HWNDPREV) };
    }
    false
}

/// Whether one of Pinlo's own windows is in front.
fn own_window_in_front() -> bool {
    unsafe {
        let hwnd = GetForegroundWindow();
        if hwnd.0.is_null() {
            return false;
        }
        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        pid == GetCurrentProcessId()
    }
}

/// The foreground window's monitor, in physical pixels.
fn foreground_monitor_rect() -> Option<Rect> {
    unsafe {
        let hwnd = GetForegroundWindow();
        if hwnd.0.is_null() {
            return None;
        }
        let monitor = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
        let mut info = MONITORINFO {
            cbSize: std::mem::size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        if !GetMonitorInfoW(monitor, &mut info).as_bool() {
            return None;
        }
        let m = info.rcMonitor;
        Some(Rect::new(m.left, m.top, m.right - m.left, m.bottom - m.top))
    }
}

/// Whether a full-screen app — a game, a video, slides — is in front:
/// Windows says so (`SHQueryUserNotificationState`: D3D full screen or
/// presentation mode), or the foreground window covers its whole monitor.
/// The desktop and the taskbar never count, and nor do Pinlo's own windows.
///
/// `QUNS_BUSY` ("a full-screen app is running") is deliberately not read:
/// measured on this overlay, it flips on and off every few hundred ms while a
/// small ordinary window is in front — Pinlo's own overlay is a topmost
/// window spanning the monitor, which is what "busy" looks for. The
/// foreground-window check below covers the case it was meant to.
fn full_screen_in_front() -> bool {
    unsafe {
        if let Ok(state) = SHQueryUserNotificationState() {
            if state == QUNS_RUNNING_D3D_FULL_SCREEN || state == QUNS_PRESENTATION_MODE {
                return true;
            }
        }
        let hwnd = GetForegroundWindow();
        if hwnd.0.is_null() || own_window_in_front() {
            return false;
        }
        let mut class = [0u16; 64];
        let length = GetClassNameW(hwnd, &mut class).max(0) as usize;
        let class = String::from_utf16_lossy(&class[..length]);
        if matches!(
            class.as_str(),
            "Progman" | "WorkerW" | "Shell_TrayWnd" | "Shell_SecondaryTrayWnd"
        ) {
            return false;
        }
        let mut window = RECT::default();
        if GetWindowRect(hwnd, &mut window).is_err() {
            return false;
        }
        let Some(m) = foreground_monitor_rect() else {
            return false;
        };
        window.left <= m.x
            && window.top <= m.y
            && window.right >= m.right()
            && window.bottom >= m.bottom()
    }
}

unsafe extern "system" fn window_proc(
    hwnd: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    if message == WM_NCCREATE {
        return DefWindowProcW(hwnd, message, wparam, lparam);
    }

    let pointer = GetWindowLongPtrW(hwnd, GWLP_USERDATA) as *mut Win32Host;
    if pointer.is_null() {
        return DefWindowProcW(hwnd, message, wparam, lparam);
    }
    let host = &mut *pointer;
    let is_drawer = hwnd == host.drawer.surface.hwnd;

    match message {
        WM_PINLO_COMMAND => {
            host.drain_commands();
            LRESULT(0)
        }
        WM_MOUSEACTIVATE => {
            host.mouse_messages += 1;
            // MA_NOACTIVATE. `WS_EX_NOACTIVATE` alone stops the window taking
            // the foreground, but without this the *first* click on it is
            // swallowed as an activation click and the drag never starts.
            LRESULT(3)
        }
        WM_MOUSEMOVE => {
            // Not used for hit-testing — the poll thread does that, because a
            // passthrough window gets no moves at all. Counted so that "the
            // pointer never reached this window" stays distinguishable from
            // "this window ignored the pointer".
            host.mouse_messages += 1;
            DefWindowProcW(hwnd, message, wparam, lparam)
        }
        // Every way the desktop can change shape underneath us. The M0 spike
        // created its overlays once and never looked again, so plugging in a
        // display left notes on a screen the overlay did not cover.
        WM_DISPLAYCHANGE | WM_DPICHANGED | WM_SETTINGCHANGE => {
            if !is_drawer {
                host.refresh_monitors();
                // Switching Windows between light and dark app mode arrives
                // here as `WM_SETTINGCHANGE` ("ImmersiveColorSet"); a
                // "system" theme follows it with no polling at all.
                if message == WM_SETTINGCHANGE {
                    host.resolve_theme();
                }
            }
            LRESULT(0)
        }
        _ => DefWindowProcW(hwnd, message, wparam, lparam),
    }
}
