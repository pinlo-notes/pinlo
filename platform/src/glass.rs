//! Focus mode's glass: the window region that rounds a focus
//! window's corners, and the caption a regioned window would otherwise get.
//!
//! The glass is the page's live translucent tint over a transparent window,
//! never a captured picture: what moves behind the board keeps moving. The
//! compositor's Acrylic was measured and could not be used: DWM turns its
//! system backdrop off for a window that is topmost, has a region, or has no
//! caption style, and the accent-policy blur ignores the region and froze over
//! a playing video.
//!
//! The corners are a window region rather than a CSS radius alone so that a
//! click in a corner reaches whatever is behind, not the board.

/// A focus window's corner radius in physical pixels: 2.5 % of its screen's
/// shorter side: 27 on a 1080-tall screen, 40 on 1600.
pub fn corner_radius(width: i32, height: i32) -> i32 {
    (f64::from(width.min(height).max(0)) * 0.025).round() as i32
}

/// The outline of a `width` × `height` rectangle with circular corners of
/// `radius`, clockwise from the top edge, one point per degree-ish of arc.
///
/// A polygon rather than GDI's `CreateRoundRectRgn`, whose corner is not a
/// circle: measured, a requested 27 px corner fitted a 29 px circle, and the
/// page's CSS radius (the same 2.5 %) showed a sliver against it.
pub fn round_rect_outline(width: i32, height: i32, radius: i32) -> Vec<(i32, i32)> {
    let r = f64::from(radius.clamp(0, width.min(height) / 2));
    let (w, h) = (f64::from(width), f64::from(height));
    if r < 1.0 {
        return vec![(0, 0), (width, 0), (width, height), (0, height)];
    }
    let steps = (r as usize).clamp(8, 90);
    // Each corner's centre and the angle its quarter arc starts at (y down).
    let corners = [
        (w - r, r, -90.0_f64),
        (w - r, h - r, 0.0),
        (r, h - r, 90.0),
        (r, r, 180.0),
    ];
    let mut points = Vec::with_capacity(4 * (steps + 1));
    for (cx, cy, start) in corners {
        for step in 0..=steps {
            let angle = (start + 90.0 * step as f64 / steps as f64).to_radians();
            let point = (
                (cx + r * angle.cos()).round() as i32,
                (cy + r * angle.sin()).round() as i32,
            );
            if points.last() != Some(&point) {
                points.push(point);
            }
        }
    }
    points
}

/// Rounds a window's corners with a window region of `radius` physical
/// pixels. The region is in window coordinates, which for focus mode's
/// undecorated, shadowless windows are the client area's.
///
/// `hwnd` is the raw handle (Tauri's `HWND` is another `windows` crate
/// version than this crate's).
#[cfg(windows)]
pub fn round_window(hwnd: isize, width: i32, height: i32, radius: i32) -> crate::Result<()> {
    use windows::Win32::Foundation::{HWND, POINT};
    use windows::Win32::Graphics::Gdi::{CreatePolygonRgn, DeleteObject, SetWindowRgn, WINDING};

    let points: Vec<POINT> = round_rect_outline(width, height, radius)
        .into_iter()
        .map(|(x, y)| POINT { x, y })
        .collect();
    let region = unsafe { CreatePolygonRgn(&points, WINDING) };
    if region.is_invalid() {
        return Err(crate::PlatformError::Failed("CreatePolygonRgn".into()));
    }
    // On success the system owns the region; only a failed call leaves it ours.
    let applied = unsafe { SetWindowRgn(HWND(hwnd as *mut core::ffi::c_void), region, true) };
    if applied == 0 {
        unsafe {
            let _ = DeleteObject(region);
        }
        return Err(crate::PlatformError::Failed("SetWindowRgn".into()));
    }
    Ok(())
}

/// Stops Windows painting a caption over the window. Tao keeps `WS_CAPTION`
/// on an undecorated window (it removes the frame in `WM_NCCALCSIZE`), and
/// once a window has a region DWM no longer draws its frame, so
/// `DefWindowProc` paints the classic caption ("Pinlo focus", with its
/// buttons) on `WM_NCPAINT` and `WM_NCACTIVATE`, right over the page.
#[cfg(windows)]
pub fn suppress_caption(hwnd: isize) -> bool {
    use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
    use windows::Win32::UI::Shell::{DefSubclassProc, SetWindowSubclass};
    use windows::Win32::UI::WindowsAndMessaging::{WM_NCACTIVATE, WM_NCPAINT};

    unsafe extern "system" fn proc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
        _id: usize,
        _data: usize,
    ) -> LRESULT {
        match msg {
            WM_NCPAINT => LRESULT(0),
            // An lParam of -1 tells DefWindowProc not to repaint the frame.
            WM_NCACTIVATE => unsafe { DefSubclassProc(hwnd, msg, wparam, LPARAM(-1)) },
            _ => unsafe { DefSubclassProc(hwnd, msg, wparam, lparam) },
        }
    }

    // The id only tells this subclass apart from any other on the window.
    const SUBCLASS_ID: usize = 0x676c_6173;
    unsafe {
        SetWindowSubclass(
            HWND(hwnd as *mut core::ffi::c_void),
            Some(proc),
            SUBCLASS_ID,
            0,
        )
    }
    .as_bool()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_corners_are_two_and_a_half_percent_of_the_shorter_side() {
        assert_eq!(corner_radius(1920, 1080), 27);
        assert_eq!(corner_radius(2560, 1600), 40);
        assert_eq!(corner_radius(1080, 1920), 27);
        assert_eq!(corner_radius(0, 0), 0);
    }

    #[test]
    fn the_outline_spans_the_window_and_its_corners_are_circles() {
        let points = round_rect_outline(1920, 1080, 27);
        let xs = points.iter().map(|p| p.0);
        let ys = points.iter().map(|p| p.1);
        assert_eq!(xs.clone().min(), Some(0));
        assert_eq!(xs.max(), Some(1920));
        assert_eq!(ys.clone().min(), Some(0));
        assert_eq!(ys.max(), Some(1080));
        // The straight top edge starts 27 in from either side.
        assert!(points.contains(&(27, 0)) && points.contains(&(1893, 0)));
        // Every corner point is 27 from its corner's centre, to a pixel.
        for &(x, y) in points.iter().filter(|p| p.0 <= 27 && p.1 <= 27) {
            let d = f64::from((27 - x).pow(2) + (27 - y).pow(2)).sqrt();
            assert!(
                (d - 27.0).abs() <= 0.75,
                "({x}, {y}) is {d} from the centre"
            );
        }
    }

    #[test]
    fn a_zero_radius_is_the_plain_rectangle() {
        assert_eq!(
            round_rect_outline(100, 50, 0),
            vec![(0, 0), (100, 0), (100, 50), (0, 50)]
        );
    }
}
