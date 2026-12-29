//! Pinlo's theme and typeface on the native surfaces.
//!
//! The main window keeps both in its own `localStorage` and, since F1.4, also
//! writes them to the settings table as `appearance.theme` and
//! `appearance.typeface`. The desktop shell reads those and hands them here, so
//! the overlay and the drawer draw in the same clay colours and the same faces
//! as the window the user just chose them in.
//!
//! "system" is not resolved by the shell: it means *Windows'* app mode, which
//! only this crate can read, and which can change while Pinlo runs. The host
//! resolves it at startup and again on `WM_SETTINGCHANGE`, so following the OS
//! costs nothing at idle.

/// What the user picked in Settings → Appearance.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum ThemePreference {
    /// Follow Windows' "app mode". The default, as in `store/theme.ts`.
    #[default]
    System,
    Light,
    Dark,
}

impl ThemePreference {
    /// The stored value, as `store/theme.ts` writes it. Anything else —
    /// including no value at all — is "system", the UI's own default.
    pub fn parse(value: Option<&str>) -> ThemePreference {
        match value.map(str::trim) {
            Some("light") => ThemePreference::Light,
            Some("dark") => ThemePreference::Dark,
            _ => ThemePreference::System,
        }
    }

    /// The theme to draw in, given whether Windows is in light app mode.
    pub fn resolve(self, os_light: bool) -> ResolvedTheme {
        match self {
            ThemePreference::Light => ResolvedTheme::Light,
            ThemePreference::Dark => ResolvedTheme::Dark,
            ThemePreference::System if os_light => ResolvedTheme::Light,
            ThemePreference::System => ResolvedTheme::Dark,
        }
    }
}

/// The theme a surface is actually drawn in.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum ResolvedTheme {
    /// What the stylesheet paints when nothing has run yet, so the native
    /// surfaces start there too.
    #[default]
    Dark,
    Light,
}

/// The typeface pair: `comfortaa` is Comfortaa + Karla, the default;
/// `outfit` is Outfit + IBM Plex Sans.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Typeface {
    #[default]
    Comfortaa,
    Outfit,
}

impl Typeface {
    /// The stored value, as `store/theme.ts` writes it; anything else is the
    /// default pair.
    pub fn parse(value: Option<&str>) -> Typeface {
        match value.map(str::trim) {
            Some("outfit") => Typeface::Outfit,
            _ => Typeface::Comfortaa,
        }
    }
}

/// Everything the native surfaces need to know about the user's look.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Appearance {
    pub theme: ThemePreference,
    pub typeface: Typeface,
}

/// Whether Windows is in light app mode (`AppsUseLightTheme`).
///
/// Absent or unreadable is light: that is Windows' own default for the value,
/// and a machine that never touched the setting is in light mode.
#[cfg(windows)]
pub fn os_prefers_light() -> bool {
    use windows::core::w;
    use windows::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_DWORD};

    let mut value: u32 = 1;
    let mut size = std::mem::size_of::<u32>() as u32;
    let status = unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            w!("Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize"),
            w!("AppsUseLightTheme"),
            RRF_RT_REG_DWORD,
            None,
            Some(&mut value as *mut u32 as *mut core::ffi::c_void),
            Some(&mut size),
        )
    };
    if status.is_err() {
        return true;
    }
    value != 0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_stored_values_parse_as_the_ui_writes_them() {
        assert_eq!(
            ThemePreference::parse(Some("light")),
            ThemePreference::Light
        );
        assert_eq!(ThemePreference::parse(Some("dark")), ThemePreference::Dark);
        assert_eq!(
            ThemePreference::parse(Some("system")),
            ThemePreference::System
        );
        assert_eq!(Typeface::parse(Some("outfit")), Typeface::Outfit);
        assert_eq!(Typeface::parse(Some("comfortaa")), Typeface::Comfortaa);
    }

    #[test]
    fn nothing_stored_or_nonsense_is_the_uis_default() {
        // A profile from before F1.4 has neither key.
        assert_eq!(ThemePreference::parse(None), ThemePreference::System);
        assert_eq!(
            ThemePreference::parse(Some("sepia")),
            ThemePreference::System
        );
        assert_eq!(Typeface::parse(None), Typeface::Comfortaa);
        assert_eq!(Typeface::parse(Some("papyrus")), Typeface::Comfortaa);
    }

    #[test]
    fn system_follows_windows_and_a_choice_ignores_it() {
        assert_eq!(ThemePreference::System.resolve(true), ResolvedTheme::Light);
        assert_eq!(ThemePreference::System.resolve(false), ResolvedTheme::Dark);
        assert_eq!(ThemePreference::Dark.resolve(true), ResolvedTheme::Dark);
        assert_eq!(ThemePreference::Light.resolve(false), ResolvedTheme::Light);
    }
}
