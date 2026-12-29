//! A lone Alt must not put a frameless window into menu mode (#4).
//!
//! Tapping Alt in a top-level window sends it `WM_SYSCOMMAND` with
//! `SC_KEYMENU` and a character of 0, and `DefWindowProc` enters the modal
//! menu loop waiting for a menu key. Pinlo's windows are frameless webviews
//! with no menu bar, so nothing shows that the loop is running, and while it
//! runs the webview stops answering: measured on the release build,
//!  after one Alt the main page took no click and answered no
//! debugger call until the loop ended. The fix drops that one message; Alt
//! with a letter, and Alt+Space (the window menu: Move, Size, Close), still go
//! through.

/// `SC_KEYMENU` (winuser.h).
const SC_KEYMENU: usize = 0xF100;

/// Is this `WM_SYSCOMMAND` the menu loop a lone Alt starts? The low four bits
/// of `wParam` are Windows' own; `lParam` is the character typed with Alt
/// (0 for Alt on its own, `' '` for Alt+Space).
pub fn is_lone_alt_menu(wparam: usize, lparam: isize) -> bool {
    wparam & 0xFFF0 == SC_KEYMENU && lparam == 0
}

/// Subclasses `hwnd` so a lone Alt is ignored. Must run on the thread that
/// owns the window (`SetWindowSubclass` from another thread returns FALSE).
#[cfg(windows)]
pub fn ignore_lone_alt(hwnd: isize) -> bool {
    use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
    use windows::Win32::UI::Shell::{DefSubclassProc, SetWindowSubclass};
    use windows::Win32::UI::WindowsAndMessaging::WM_SYSCOMMAND;

    unsafe extern "system" fn proc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
        _id: usize,
        _data: usize,
    ) -> LRESULT {
        if msg == WM_SYSCOMMAND && is_lone_alt_menu(wparam.0, lparam.0) {
            return LRESULT(0);
        }
        unsafe { DefSubclassProc(hwnd, msg, wparam, lparam) }
    }

    // Distinct from glass.rs's caption subclass, so a window can carry both.
    const SUBCLASS_ID: usize = 0x676c_616c;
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
    fn a_lone_alt_is_the_one_dropped() {
        assert!(is_lone_alt_menu(SC_KEYMENU, 0));
        // Windows uses the low four bits internally.
        assert!(is_lone_alt_menu(SC_KEYMENU | 0x2, 0));
    }

    #[test]
    fn alt_space_and_alt_with_a_letter_still_reach_the_window() {
        assert!(!is_lone_alt_menu(SC_KEYMENU, b' ' as isize));
        assert!(!is_lone_alt_menu(SC_KEYMENU, b'f' as isize));
    }

    #[test]
    fn other_system_commands_are_untouched() {
        const SC_CLOSE: usize = 0xF060;
        const SC_MINIMIZE: usize = 0xF020;
        assert!(!is_lone_alt_menu(SC_CLOSE, 0));
        assert!(!is_lone_alt_menu(SC_MINIMIZE, 0));
    }
}
