//! The name and icon Windows puts on Pinlo's notifications.
//!
//! A notification is posted under an AppUserModelID, and Windows draws the
//! name and icon registered for that ID. An installed copy gets one from the
//! Start menu shortcut its installer makes; a copy run from a build folder
//! has none, which is why the notification plugin fell back to PowerShell's
//! (and its pop-ups said "Windows PowerShell"). Registering the ID under
//! `HKCU\Software\Classes\AppUserModelId\<id>` — what Windows' own toolkit
//! does for an unpackaged app — names it for every copy, installed or not.
//! Per user, no elevation, and nothing else on the machine reads it.

use std::path::Path;

/// Registers `app_id` with the name and icon its notifications show.
#[cfg(windows)]
pub fn register_app_id(app_id: &str, display_name: &str, icon: &Path) -> Result<(), String> {
    use windows::core::HSTRING;
    use windows::Win32::System::Registry::{
        RegCloseKey, RegCreateKeyW, RegSetValueExW, HKEY, HKEY_CURRENT_USER, REG_SZ,
    };

    let subkey = HSTRING::from(format!("Software\\Classes\\AppUserModelId\\{app_id}"));
    let mut key = HKEY::default();
    // Opens the key, creating it the first time.
    let status = unsafe { RegCreateKeyW(HKEY_CURRENT_USER, &subkey, &mut key) };
    if status.is_err() {
        return Err(format!(
            "could not open the notification registration: {status:?}"
        ));
    }
    let set = |name: &str, value: &str| {
        // REG_SZ: UTF-16 with its terminating NUL, as bytes.
        let wide: Vec<u16> = value.encode_utf16().chain(std::iter::once(0)).collect();
        let bytes =
            unsafe { std::slice::from_raw_parts(wide.as_ptr().cast::<u8>(), wide.len() * 2) };
        unsafe { RegSetValueExW(key, &HSTRING::from(name), 0, REG_SZ, Some(bytes)) }
    };
    let named = set("DisplayName", display_name);
    let iconed = set("IconUri", &icon.display().to_string());
    unsafe {
        let _ = RegCloseKey(key);
    }
    if named.is_err() || iconed.is_err() {
        return Err(format!(
            "could not write the notification registration: {named:?} {iconed:?}"
        ));
    }
    Ok(())
}
