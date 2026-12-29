//! Windows Security's Controlled folder access (ransomware protection), as
//! far as an app may see it.
//!
//! When it is on, Windows refuses writes into its protected folders
//! (Documents, Pictures, Videos, Music, Desktop, Favorites, and any the user
//! added) from apps it does not trust, with the same "access denied" any
//! other refusal gives. Pinlo backs up into `Documents\Pinlo Backups` by
//! default, so this is the first wall a backup hits. Telling the two apart
//! needs the setting and the folder list, read here; the rule that combines
//! them lives with the words, in the desktop crate.

use std::path::PathBuf;

/// What Windows says about Controlled folder access on this machine.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ControlledFolderAccess {
    /// `Some(true)` when it blocks (the value is 1; 2 is audit only, 6 is
    /// disk-sector protection only, neither stops a file write), `Some(false)`
    /// when it doesn't, `None` when the setting could not be read.
    pub blocking: Option<bool>,
    /// The folders it protects: Windows' defaults, then the user's own.
    pub protected: Vec<PathBuf>,
}

const KEY: &str =
    "SOFTWARE\\Microsoft\\Windows Defender\\Windows Defender Exploit Guard\\Controlled Folder Access";

/// Reads the setting (HKLM, readable without admin) and the protected
/// folders. Off every OS but Windows: nothing blocks, nothing is protected.
pub fn controlled_folder_access() -> ControlledFolderAccess {
    #[cfg(windows)]
    {
        ControlledFolderAccess {
            blocking: read_mode().map(|mode| mode == 1),
            protected: default_protected()
                .into_iter()
                .chain(user_protected())
                .collect(),
        }
    }
}

#[cfg(windows)]
fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain(Some(0)).collect()
}

#[cfg(windows)]
fn read_mode() -> Option<u32> {
    use windows::core::{w, PCWSTR};
    use windows::Win32::System::Registry::{RegGetValueW, HKEY_LOCAL_MACHINE, RRF_RT_REG_DWORD};

    let key = wide(KEY);
    let mut value: u32 = 0;
    let mut size = std::mem::size_of::<u32>() as u32;
    let status = unsafe {
        RegGetValueW(
            HKEY_LOCAL_MACHINE,
            PCWSTR(key.as_ptr()),
            w!("EnableControlledFolderAccess"),
            RRF_RT_REG_DWORD,
            None,
            Some(&mut value as *mut u32 as *mut core::ffi::c_void),
            Some(&mut size),
        )
    };
    status.is_ok().then_some(value)
}

/// Windows' own list: the user's and the Public library folders.
#[cfg(windows)]
fn default_protected() -> Vec<PathBuf> {
    use windows::Win32::System::Com::CoTaskMemFree;
    use windows::Win32::UI::Shell::{
        FOLDERID_Desktop, FOLDERID_Documents, FOLDERID_Favorites, FOLDERID_Music,
        FOLDERID_Pictures, FOLDERID_PublicDesktop, FOLDERID_PublicDocuments, FOLDERID_PublicMusic,
        FOLDERID_PublicPictures, FOLDERID_PublicVideos, FOLDERID_Videos, SHGetKnownFolderPath,
        KF_FLAG_DEFAULT,
    };

    [
        FOLDERID_Documents,
        FOLDERID_Pictures,
        FOLDERID_Videos,
        FOLDERID_Music,
        FOLDERID_Desktop,
        FOLDERID_Favorites,
        FOLDERID_PublicDocuments,
        FOLDERID_PublicPictures,
        FOLDERID_PublicVideos,
        FOLDERID_PublicMusic,
        FOLDERID_PublicDesktop,
    ]
    .iter()
    .filter_map(|id| unsafe {
        let raw = SHGetKnownFolderPath(id, KF_FLAG_DEFAULT, None).ok()?;
        let path = raw.to_string().ok().map(PathBuf::from);
        CoTaskMemFree(Some(raw.0 as *const core::ffi::c_void));
        path
    })
    .collect()
}

/// The folders the user added in Windows Security: the value names under
/// `ProtectedFolders`.
#[cfg(windows)]
fn user_protected() -> Vec<PathBuf> {
    use windows::core::PWSTR;
    use windows::Win32::System::Registry::{
        RegCloseKey, RegEnumValueW, RegOpenKeyExW, HKEY, HKEY_LOCAL_MACHINE, KEY_READ,
    };

    let key = wide(&format!("{KEY}\\ProtectedFolders"));
    let mut handle = HKEY::default();
    let opened = unsafe {
        RegOpenKeyExW(
            HKEY_LOCAL_MACHINE,
            windows::core::PCWSTR(key.as_ptr()),
            0,
            KEY_READ,
            &mut handle,
        )
    };
    if opened.is_err() {
        return Vec::new();
    }
    let mut folders = Vec::new();
    for index in 0.. {
        let mut name = [0u16; 1024];
        let mut length = name.len() as u32;
        let status = unsafe {
            RegEnumValueW(
                handle,
                index,
                PWSTR(name.as_mut_ptr()),
                &mut length,
                None,
                None,
                None,
                None,
            )
        };
        if status.is_err() {
            break;
        }
        folders.push(PathBuf::from(String::from_utf16_lossy(
            &name[..length as usize],
        )));
    }
    unsafe {
        let _ = RegCloseKey(handle);
    }
    folders
}
