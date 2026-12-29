//! # pinlo-platform
//!
//! Everything `pinlo-core` deliberately refuses to know about: which window
//! the user is actually looking at, screen capture, per-OS window behaviour.
//!
//! M0 shipped the foreground-detection seam. M2 added the rest of the window
//! glue, because ADR 0001 moved the overlay out of the webview and into a Win32
//! layered window this crate owns: monitor enumeration ([`geometry`]), software
//! rasterisation ([`paint`]), the overlay's behaviour and its host
//! ([`overlay`]), and the budget instrumentation the plan makes
//! release-blocking ([`metrics`]).
//!
//! The seam still matters because the capability matrix in the plan says Wayland
//! has no foreground-app API at all — callers must be written against an
//! interface that can answer "unsupported here" from day one, rather than
//! against one that assumes detection always works. Screen capture (the `xcap`
//! crate) arrives with the milestone that needs it.

pub mod app_icon;
pub mod appearance;
pub mod apps;
pub mod drawer;
pub mod emoji;
pub mod folder_guard;
pub mod geometry;
pub mod glass;
pub mod host;
pub mod keymenu;
pub mod metrics;
pub mod osinfo;
pub mod overlay;
pub mod paint;
pub mod picture;
pub mod sound;
pub mod startup;
pub mod toast;

// Pinlo is released for Windows only. The Linux and macOS halves are kept out
// of this repository until there is a release for them to serve.
#[cfg(not(windows))]
compile_error!("Pinlo builds for Windows only for now.");

use serde::{Deserialize, Serialize};
use thiserror::Error;

pub use geometry::{Monitor, Rect};

pub type Result<T> = std::result::Result<T, PlatformError>;

#[derive(Debug, Error)]
pub enum PlatformError {
    /// The platform has no API for this. Wayland foreground detection is the
    /// motivating case: the UI degrades to manual tags and says so.
    #[error("{0} is not supported on this platform")]
    Unsupported(&'static str),

    #[error("platform call failed: {0}")]
    Failed(String),
}

/// The identifier vocabulary an app attachment (a note's or a tag's
/// `attached_platform` in `pinlo-core` — this crate has no dependency on it)
/// is written against on the host this build runs on: an executable name on
/// Windows.
///
/// A single source for the literal so the shell writing an attachment and the
/// store matching a foreground app against one can never spell it two
/// different ways.
#[cfg(windows)]
pub const CURRENT_PLATFORM: &str = "windows";

/// The application the user currently has focused.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ForegroundApp {
    /// Executable name on Windows, bundle id on macOS, `WM_CLASS` on X11.
    pub identifier: String,
    /// The window title, when the platform exposes one.
    pub window_title: String,
}

/// Reads the focused application. M3 wires this to the overlay's auto-filter.
pub trait ForegroundWatcher {
    fn current(&self) -> Result<Option<ForegroundApp>>;
}

/// Cursor position in physical screen pixels, in the virtual-desktop
/// coordinate space that spans every monitor.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct CursorPosition {
    pub x: f64,
    pub y: f64,
}

/// Where the pointer is right now, regardless of which window owns it.
///
/// The overlay's click-through hit-testing depends on this: a window that is
/// ignoring cursor events receives no mouse messages at all, so the pointer
/// cannot be tracked from inside the webview. Something outside the window has
/// to watch it — this is that something.
pub fn cursor_position() -> Result<CursorPosition> {
    #[cfg(windows)]
    {
        windows_impl::cursor_position()
    }
}

/// Every attached display, in physical virtual-screen pixels.
///
/// The overlay spans the union of these as one window, and re-reads
/// them whenever the desktop changes shape — the M0 spike created its overlays
/// once at startup and never noticed a monitor arriving or leaving.
pub fn monitors() -> Result<Vec<Monitor>> {
    #[cfg(windows)]
    {
        windows_impl::monitors()
    }
}

/// Moves and sizes one of Pinlo's own windows in one step: `rect` is its
/// frame, in physical pixels, and `hwnd` its raw handle. An animated resize
/// made of separate moves and sizes shows, for a frame, the window at its new
/// size in its old place. Windows only: elsewhere it does nothing and returns
/// false, and the caller moves and sizes the window itself.
pub fn place_window(hwnd: isize, rect: Rect) -> bool {
    #[cfg(windows)]
    {
        windows_impl::place_window(hwnd, rect)
    }
}

/// Marks this process per-monitor DPI aware.
///
/// Must run before any coordinate API is touched. Without it Windows
/// virtualises every coordinate read and written on a scaled monitor, and the
/// overlay's whole physical-pixel model becomes fiction — the same trap the M0
/// harness documents at the top of `passthrough-harness.ps1`.
pub fn declare_dpi_aware() -> Result<()> {
    #[cfg(windows)]
    {
        windows_impl::declare_dpi_aware()
    }
}

/// The watcher for the host this build is running on.
pub fn foreground_watcher() -> Box<dyn ForegroundWatcher + Send + Sync> {
    #[cfg(windows)]
    {
        Box::new(windows_impl::Win32ForegroundWatcher)
    }
}

/// Stands in wherever detection is impossible (Wayland) or not yet built
/// (macOS and X11 land in v1.1).
pub struct UnsupportedWatcher;

impl ForegroundWatcher for UnsupportedWatcher {
    fn current(&self) -> Result<Option<ForegroundApp>> {
        Err(PlatformError::Unsupported("foreground-app detection"))
    }
}

/// Tells the user why Pinlo cannot go on, in a plain system message box,
/// and waits for OK. For start-up failures that come before any window of
/// Pinlo's own exists; elsewhere it only writes to stderr.
pub fn show_fatal_error(title: &str, text: &str) {
    eprintln!("{title}: {text}");
    #[cfg(windows)]
    {
        use windows::core::HSTRING;
        use windows::Win32::UI::WindowsAndMessaging::{
            MessageBoxW, MB_ICONERROR, MB_OK, MB_SETFOREGROUND,
        };
        unsafe {
            MessageBoxW(
                None,
                &HSTRING::from(text),
                &HSTRING::from(title),
                MB_OK | MB_ICONERROR | MB_SETFOREGROUND,
            );
        }
    }
}

/// Asks a yes-or-no question in a plain system message box, before any window
/// of Pinlo's own exists
/// (the start-up error's offer to restore a backup). `false` where there is no message box to ask with.
pub fn ask_yes_no(title: &str, text: &str) -> bool {
    eprintln!("{title}: {text}");
    #[cfg(windows)]
    {
        use windows::core::HSTRING;
        use windows::Win32::UI::WindowsAndMessaging::{
            MessageBoxW, IDYES, MB_ICONWARNING, MB_SETFOREGROUND, MB_YESNO,
        };
        unsafe {
            MessageBoxW(
                None,
                &HSTRING::from(text),
                &HSTRING::from(title),
                MB_YESNO | MB_ICONWARNING | MB_SETFOREGROUND,
            ) == IDYES
        }
    }
}

/// Whether `exe` is the frame Windows draws around a Store (UWP) app.
pub fn is_frame_host(exe: &str) -> bool {
    exe.eq_ignore_ascii_case("ApplicationFrameHost.exe")
}

/// Of a frame host window's child windows' processes, the hosted app's:
/// the first that is not the frame host itself.
pub fn hosted_process(frame: u32, children: &[u32]) -> Option<u32> {
    children
        .iter()
        .copied()
        .find(|&pid| pid != frame && pid != 0)
}

#[cfg(windows)]
mod windows_impl {
    use super::{CursorPosition, ForegroundApp, ForegroundWatcher, PlatformError, Result};
    use crate::geometry::{Monitor, Rect};

    use windows::core::PCWSTR;
    use windows::Win32::Foundation::{CloseHandle, HWND, LPARAM, MAX_PATH, POINT, RECT};
    use windows::Win32::Graphics::Gdi::{
        EnumDisplayDevicesW, EnumDisplayMonitors, GetMonitorInfoW, DISPLAY_DEVICEW, HDC, HMONITOR,
        MONITORINFO, MONITORINFOEXW,
    };
    use windows::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
        PROCESS_QUERY_LIMITED_INFORMATION,
    };
    use windows::Win32::UI::HiDpi::{
        GetDpiForMonitor, SetProcessDpiAwarenessContext,
        DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2, MDT_EFFECTIVE_DPI,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumChildWindows, GetForegroundWindow, GetWindowTextLengthW, GetWindowTextW,
        GetWindowThreadProcessId,
    };
    use windows::Win32::UI::WindowsAndMessaging::{GetCursorPos, EDD_GET_DEVICE_INTERFACE_NAME};

    /// `GetCursorPos` already reports virtual-screen physical pixels, which is
    /// the space overlay hit regions are expressed in — no DPI conversion here
    /// is the correct amount of DPI conversion.
    pub fn cursor_position() -> Result<CursorPosition> {
        let mut point = POINT::default();
        unsafe { GetCursorPos(&mut point) }
            .map_err(|e| PlatformError::Failed(format!("GetCursorPos: {e}")))?;

        Ok(CursorPosition {
            x: point.x as f64,
            y: point.y as f64,
        })
    }

    /// `MONITORINFOF_PRIMARY`, which the `windows` crate does not re-export in
    /// the `Graphics::Gdi` module this build pulls in.
    const PRIMARY_MONITOR_FLAG: u32 = 1;

    pub fn place_window(hwnd: isize, rect: Rect) -> bool {
        use windows::Win32::UI::WindowsAndMessaging::{SetWindowPos, SWP_NOACTIVATE, SWP_NOZORDER};
        unsafe {
            SetWindowPos(
                HWND(hwnd as *mut core::ffi::c_void),
                None,
                rect.x,
                rect.y,
                rect.width.max(1),
                rect.height.max(1),
                SWP_NOZORDER | SWP_NOACTIVATE,
            )
        }
        .is_ok()
    }

    pub fn declare_dpi_aware() -> Result<()> {
        // Already-set is the normal case under Tauri, which declares awareness
        // in its own manifest, so a failure here is not an error.
        unsafe { SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) }.ok();
        Ok(())
    }

    pub fn monitors() -> Result<Vec<Monitor>> {
        let mut found: Vec<Monitor> = Vec::new();

        unsafe {
            EnumDisplayMonitors(
                None,
                None,
                Some(collect_monitor),
                LPARAM(&mut found as *mut Vec<Monitor> as isize),
            )
        }
        .ok()
        .map_err(|e| PlatformError::Failed(format!("EnumDisplayMonitors: {e}")))?;

        if found.is_empty() {
            return Err(PlatformError::Failed("no monitors reported".into()));
        }

        // Stable order so the drawer and the diagnostics report agree between
        // runs; enumeration order is not guaranteed.
        found.sort_by(|a, b| {
            (a.bounds.x, a.bounds.y, a.name.clone()).cmp(&(b.bounds.x, b.bounds.y, b.name.clone()))
        });
        Ok(found)
    }

    unsafe extern "system" fn collect_monitor(
        handle: HMONITOR,
        _dc: HDC,
        _clip: *mut RECT,
        data: LPARAM,
    ) -> windows::Win32::Foundation::BOOL {
        let out = &mut *(data.0 as *mut Vec<Monitor>);

        let mut info = MONITORINFOEXW {
            monitorInfo: MONITORINFO {
                cbSize: std::mem::size_of::<MONITORINFOEXW>() as u32,
                ..Default::default()
            },
            ..Default::default()
        };

        if !GetMonitorInfoW(handle, &mut info as *mut _ as *mut MONITORINFO).as_bool() {
            return true.into();
        }

        // 96 DPI is 100%. Effective DPI is the one the user chose, which is
        // what the drawer has to size itself against.
        let mut dpi_x = 96u32;
        let mut dpi_y = 96u32;
        let _ = GetDpiForMonitor(handle, MDT_EFFECTIVE_DPI, &mut dpi_x, &mut dpi_y);

        let name = String::from_utf16_lossy(&info.szDevice)
            .trim_end_matches('\0')
            .to_string();

        out.push(Monitor {
            name,
            id: device_path(&info.szDevice),
            bounds: rect_from(info.monitorInfo.rcMonitor),
            work_area: rect_from(info.monitorInfo.rcWork),
            scale: dpi_x as f64 / 96.0,
            is_primary: info.monitorInfo.dwFlags & PRIMARY_MONITOR_FLAG != 0,
        });

        true.into()
    }

    /// The device path of the screen on display `device` (`\\.\DISPLAY5`):
    /// `\\?\DISPLAY#GSM5B09#5&…&UID4352#{…}`, the id Windows keeps its own
    /// per-screen settings by. It names the screen and the port it is on, so
    /// it keeps when Windows renumbers `DISPLAYn`. Empty when Windows
    /// gives none.
    fn device_path(device: &[u16]) -> String {
        let mut screen = DISPLAY_DEVICEW {
            cb: std::mem::size_of::<DISPLAY_DEVICEW>() as u32,
            ..Default::default()
        };
        let found = unsafe {
            EnumDisplayDevicesW(
                PCWSTR(device.as_ptr()),
                0,
                &mut screen,
                EDD_GET_DEVICE_INTERFACE_NAME,
            )
        };
        if !found.as_bool() {
            return String::new();
        }
        String::from_utf16_lossy(&screen.DeviceID)
            .trim_end_matches('\0')
            .to_string()
    }

    fn rect_from(rect: RECT) -> Rect {
        Rect::new(
            rect.left,
            rect.top,
            rect.right - rect.left,
            rect.bottom - rect.top,
        )
    }

    pub struct Win32ForegroundWatcher;

    impl ForegroundWatcher for Win32ForegroundWatcher {
        fn current(&self) -> Result<Option<ForegroundApp>> {
            // No focused window is a normal state (the lock screen, an Alt-Tab
            // in flight), so it is None rather than an error.
            let hwnd = unsafe { GetForegroundWindow() };
            if hwnd.0.is_null() {
                return Ok(None);
            }

            Ok(Some(ForegroundApp {
                identifier: executable_name(hwnd).unwrap_or_default(),
                window_title: window_title(hwnd),
            }))
        }
    }

    fn window_title(hwnd: HWND) -> String {
        let length = unsafe { GetWindowTextLengthW(hwnd) };
        if length <= 0 {
            return String::new();
        }

        let mut buffer = vec![0u16; length as usize + 1];
        let written = unsafe { GetWindowTextW(hwnd, &mut buffer) };
        String::from_utf16_lossy(&buffer[..written.max(0) as usize])
    }

    /// The app the window belongs to. A Store (UWP) app's window is owned by
    /// `ApplicationFrameHost.exe`, which hosts the app's own window as a
    /// child: then the child from another process is the app (Calculator →
    /// `CalculatorApp.exe`). Found as a known bug in 2026-09-15's
    /// screenshots; fixed in F1.7 with the installed-apps list.
    fn executable_name(hwnd: HWND) -> Option<String> {
        let mut process_id = 0u32;
        unsafe { GetWindowThreadProcessId(hwnd, Some(&mut process_id)) };
        if process_id == 0 {
            return None;
        }
        let name = process_image_name(process_id)?;
        if !super::is_frame_host(&name) {
            return Some(name);
        }
        let mut children: Vec<u32> = Vec::new();
        unsafe {
            let _ = EnumChildWindows(
                hwnd,
                Some(collect_child_process),
                LPARAM(&mut children as *mut Vec<u32> as isize),
            );
        }
        match super::hosted_process(process_id, &children) {
            Some(hosted) => process_image_name(hosted).or(Some(name)),
            None => Some(name),
        }
    }

    unsafe extern "system" fn collect_child_process(
        hwnd: HWND,
        data: LPARAM,
    ) -> windows::Win32::Foundation::BOOL {
        let out = &mut *(data.0 as *mut Vec<u32>);
        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        if pid != 0 {
            out.push(pid);
        }
        true.into()
    }

    fn process_image_name(process_id: u32) -> Option<String> {
        // LIMITED_INFORMATION is enough for the image path and, unlike the full
        // query right, does not need elevation against most processes.
        let handle =
            unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, process_id) }.ok()?;

        let mut buffer = vec![0u16; MAX_PATH as usize];
        let mut length = buffer.len() as u32;
        let query = unsafe {
            QueryFullProcessImageNameW(
                handle,
                PROCESS_NAME_WIN32,
                windows::core::PWSTR(buffer.as_mut_ptr()),
                &mut length,
            )
        };
        unsafe { CloseHandle(handle).ok() };
        query.ok()?;

        let path = String::from_utf16_lossy(&buffer[..length as usize]);
        path.rsplit(['\\', '/']).next().map(str::to_string)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_store_app_is_named_by_its_own_process_not_the_frame_host() {
        assert!(is_frame_host("ApplicationFrameHost.exe"));
        assert!(is_frame_host("applicationframehost.exe"));
        assert!(!is_frame_host("CalculatorApp.exe"));
        // The frame's own children come first; the hosted app's window is the
        // one from another process.
        assert_eq!(hosted_process(10, &[10, 10, 42]), Some(42));
        assert_eq!(hosted_process(10, &[10]), None);
        assert_eq!(hosted_process(10, &[]), None);
    }

    #[test]
    fn the_unsupported_watcher_reports_unsupported_rather_than_nothing() {
        // The distinction the UI depends on: "no app focused" and "this
        // platform cannot tell you" must not look the same.
        let err = UnsupportedWatcher.current().unwrap_err();
        assert!(matches!(err, PlatformError::Unsupported(_)));
    }

    #[cfg(windows)]
    #[test]
    fn the_cursor_can_be_located() {
        let position = cursor_position().expect("GetCursorPos should succeed");
        assert!(position.x.is_finite() && position.y.is_finite());
    }

    #[cfg(windows)]
    #[test]
    fn the_windows_watcher_answers_without_panicking() {
        // CI runs headless, so a focused window is not guaranteed; what is
        // being asserted is that the Win32 calls are wired up safely.
        let result = foreground_watcher().current();
        assert!(result.is_ok(), "unexpected error: {result:?}");
    }
}
