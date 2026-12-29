//! Pinlo's icon at the sizes Windows draws it.
//!
//! Tauri gives the window and the tray one picture, the first in
//! `icon.ico`, and sets it as the window's small icon only, which the taskbar
//! then stretches to its own size. The 2026-12-17 icon lists its 16 px frame
//! first, so the taskbar blew 16 px up to 24 and the logo went soft. Taken
//! from the exe's own icon resource at the size Windows asks for, each place
//! gets the frame drawn for it (the icon has 16, 20, 24, 32, 40, 48, 64 and
//! 256 px).

/// Sets `hwnd`'s big icon (the taskbar, Alt+Tab) and small one from the exe's
/// icon, at the sizes for the scale of the screen the window is on. Again
/// after it moves to a screen of another scale. False if either was not set
/// (no icon resource: a test binary).
#[cfg(windows)]
pub fn sharpen_window_icon(hwnd: isize) -> bool {
    use std::sync::atomic::{AtomicIsize, Ordering};
    use windows::Win32::Foundation::{HWND, LPARAM, WPARAM};
    use windows::Win32::UI::HiDpi::{GetDpiForWindow, GetSystemMetricsForDpi};
    use windows::Win32::UI::WindowsAndMessaging::{
        DestroyIcon, SendMessageW, HICON, ICON_BIG, ICON_SMALL, SM_CXICON, SM_CXSMICON, WM_SETICON,
    };

    // The icons set last, big then small: freed once replaced. Only the main
    // window has them; the ones Tauri set are Tauri's to free.
    static SET: [AtomicIsize; 2] = [AtomicIsize::new(0), AtomicIsize::new(0)];

    let hwnd = HWND(hwnd as *mut core::ffi::c_void);
    let dpi = unsafe { GetDpiForWindow(hwnd) }.max(96);
    let mut all = true;
    for (slot, (kind, metric)) in [(ICON_BIG, SM_CXICON), (ICON_SMALL, SM_CXSMICON)]
        .into_iter()
        .enumerate()
    {
        let size = unsafe { GetSystemMetricsForDpi(metric, dpi) };
        let Some(icon) = windows_impl::load(size) else {
            all = false;
            continue;
        };
        unsafe {
            SendMessageW(
                hwnd,
                WM_SETICON,
                WPARAM(kind as usize),
                LPARAM(icon.0 as isize),
            );
        }
        let before = SET[slot].swap(icon.0 as isize, Ordering::AcqRel);
        if before != 0 {
            let _ = unsafe { DestroyIcon(HICON(before as *mut core::ffi::c_void)) };
        }
    }
    all
}

/// The tray's picture: the exe's icon at the notification area's size, as
/// top-down RGBA rows, with its side in pixels. None without an icon
/// resource, or for a frame with no transparency to keep (the caller falls
/// back to Tauri's picture).
#[cfg(windows)]
pub fn tray_icon_rgba() -> Option<(Vec<u8>, u32)> {
    use windows::Win32::UI::HiDpi::{GetDpiForSystem, GetSystemMetricsForDpi};
    use windows::Win32::UI::WindowsAndMessaging::{DestroyIcon, SM_CXSMICON};

    let size = unsafe { GetSystemMetricsForDpi(SM_CXSMICON, GetDpiForSystem()) };
    let icon = windows_impl::load(size)?;
    let pixels = windows_impl::rgba(icon, size);
    let _ = unsafe { DestroyIcon(icon) };
    pixels.map(|pixels| (pixels, size as u32))
}

#[cfg(windows)]
mod windows_impl {
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::HINSTANCE;
    use windows::Win32::Graphics::Gdi::{
        DeleteObject, GetDC, GetDIBits, ReleaseDC, BITMAPINFO, BITMAPINFOHEADER, BI_RGB,
        DIB_RGB_COLORS, HGDIOBJ,
    };
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::UI::WindowsAndMessaging::{
        GetIconInfo, LoadImageW, HICON, ICONINFO, IMAGE_ICON, LR_DEFAULTCOLOR,
    };

    /// The id tauri-build gives the exe's icon: `IDI_APPLICATION`'s value.
    const ICON_RESOURCE: usize = 32512;

    /// The exe's icon at `size` px square: Windows picks the frame drawn for
    /// that size, or scales the nearest one.
    pub(super) fn load(size: i32) -> Option<HICON> {
        unsafe {
            let module = GetModuleHandleW(None).ok()?;
            let handle = LoadImageW(
                HINSTANCE(module.0),
                PCWSTR(ICON_RESOURCE as *const u16),
                IMAGE_ICON,
                size,
                size,
                LR_DEFAULTCOLOR,
            )
            .ok()?;
            Some(HICON(handle.0))
        }
    }

    /// The icon's colour pixels as top-down RGBA.
    pub(super) fn rgba(icon: HICON, size: i32) -> Option<Vec<u8>> {
        let mut info = ICONINFO::default();
        unsafe { GetIconInfo(icon, &mut info) }.ok()?;
        let mut header = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: size,
                biHeight: -size,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut pixels = vec![0u8; (size * size * 4) as usize];
        let lines = unsafe {
            let dc = GetDC(None);
            let lines = if info.hbmColor.is_invalid() {
                0
            } else {
                GetDIBits(
                    dc,
                    info.hbmColor,
                    0,
                    size as u32,
                    Some(pixels.as_mut_ptr().cast()),
                    &mut header,
                    DIB_RGB_COLORS,
                )
            };
            ReleaseDC(None, dc);
            let _ = DeleteObject(HGDIOBJ(info.hbmColor.0));
            let _ = DeleteObject(HGDIOBJ(info.hbmMask.0));
            lines
        };
        if lines != size || pixels.chunks_exact(4).all(|p| p[3] == 0) {
            return None;
        }
        for pixel in pixels.chunks_exact_mut(4) {
            pixel.swap(0, 2);
        }
        Some(pixels)
    }
}

#[cfg(all(test, windows))]
mod tests {
    #[test]
    fn without_an_icon_resource_nothing_is_set_and_the_tray_keeps_tauris() {
        // The test binary carries no icon: both say so rather than set a blank.
        assert_eq!(super::tray_icon_rgba(), None);
    }
}
