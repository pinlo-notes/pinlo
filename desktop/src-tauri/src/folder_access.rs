//! Why Pinlo can't write into a folder, when Windows Security is the reason.
//!
//! Controlled folder access (ransomware protection) refuses an untrusted
//! app's writes into Documents, Pictures, Desktop and the rest, and Pinlo
//! backs up into `Documents\Pinlo Backups` by default. Measured on Windows
//! 11: the refusal comes back as "not found" (os error 2), for a
//! new folder and for a new file in an existing one, not "access denied", so
//! it read as a missing drive or a plain "can't write". This names the
//! setting and the way out. Shared by the backup, sync and folder-check
//! messages.

use std::path::{Component, Path};

use pinlo_platform::folder_guard::{controlled_folder_access, ControlledFolderAccess};

/// The words for a refused write into `folder` when Controlled folder access
/// is (or, when its setting can't be read, probably is) the cause; `None` for
/// any other failure.
pub fn blocked_words(folder: &Path, error: &std::io::Error) -> Option<String> {
    let kind = error.kind();
    if !matches!(
        kind,
        std::io::ErrorKind::PermissionDenied | std::io::ErrorKind::NotFound
    ) {
        return None;
    }
    words_for_kind(folder, kind, controlled_folder_access(), Path::is_dir)
}

/// Which refusals count: "access denied", and "not found" inside a protected
/// folder that is there (a missing drive is not the block).
fn words_for_kind(
    folder: &Path,
    kind: std::io::ErrorKind,
    mut guard: ControlledFolderAccess,
    exists: impl Fn(&Path) -> bool,
) -> Option<String> {
    match kind {
        std::io::ErrorKind::PermissionDenied => {}
        std::io::ErrorKind::NotFound => guard.protected.retain(|root| exists(root)),
        _ => return None,
    }
    words_for(folder, &guard)
}

/// The rule, apart from reading Windows: a folder inside a protected one,
/// while Controlled folder access blocks. On, it is the cause; unreadable, it
/// is the likely cause; off, it is not named.
fn words_for(folder: &Path, guard: &ControlledFolderAccess) -> Option<String> {
    let protected = guard
        .protected
        .iter()
        .find(|root| is_inside(folder, root))?;
    let sure = match guard.blocking {
        Some(false) => return None,
        Some(true) => true,
        None => false,
    };
    let root_name = protected
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_else(|| protected.display().to_string());
    let cause = if sure {
        "is stopping"
    } else {
        "is probably stopping"
    };
    Some(format!(
        "Windows' Controlled folder access {cause} Pinlo from saving here. In Windows Security, \
         open Virus & threat protection → Ransomware protection → Allow an app through \
         Controlled folder access and add Pinlo, or choose a folder outside {root_name}."
    ))
}

/// `folder` is `root` or inside it, compared as Windows compares paths:
/// component by component, ignoring case.
fn is_inside(folder: &Path, root: &Path) -> bool {
    let parts = |path: &Path| -> Vec<String> {
        path.components()
            .filter(|c| !matches!(c, Component::CurDir))
            .map(|c| c.as_os_str().to_string_lossy().to_lowercase())
            .collect()
    };
    let (folder, root) = (parts(folder), parts(root));
    !root.is_empty() && folder.len() >= root.len() && folder[..root.len()] == root[..]
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn guard(blocking: Option<bool>) -> ControlledFolderAccess {
        ControlledFolderAccess {
            blocking,
            protected: vec![
                PathBuf::from(r"C:\Users\pat\Documents"),
                PathBuf::from(r"D:\Projects"),
            ],
        }
    }

    /// On, a folder in Documents names the setting, the way through Windows
    /// Security, and the folder to step outside of.
    #[test]
    fn a_blocked_write_into_documents_names_controlled_folder_access() {
        let words = words_for(
            Path::new(r"C:\Users\pat\Documents\Pinlo Backups"),
            &guard(Some(true)),
        )
        .unwrap();
        assert!(words.starts_with("Windows' Controlled folder access is stopping Pinlo"));
        assert!(words.contains(
            "Virus & threat protection → Ransomware protection → Allow an app through Controlled folder access"
        ));
        assert!(words.ends_with("choose a folder outside Documents."));
    }

    /// Case and the user's own protected folders count, as Windows counts them.
    #[test]
    fn the_users_own_protected_folders_count_and_case_does_not() {
        let words = words_for(Path::new(r"d:\projects\notes"), &guard(Some(true))).unwrap();
        assert!(words.ends_with("outside Projects."));
        assert!(words_for(Path::new(r"C:\Users\pat\Documents"), &guard(Some(true))).is_some());
    }

    /// Outside a protected folder, or with the setting off, it is some other
    /// refusal, and the plain "can't write" stands.
    #[test]
    fn outside_a_protected_folder_or_with_it_off_nothing_is_named() {
        assert_eq!(words_for(Path::new(r"E:\Sync"), &guard(Some(true))), None);
        assert_eq!(
            words_for(Path::new(r"C:\Users\pat\DocumentsOld"), &guard(Some(true))),
            None,
            "a sibling whose name starts the same is not inside"
        );
        assert_eq!(
            words_for(
                Path::new(r"C:\Users\pat\Documents\Pinlo"),
                &guard(Some(false))
            ),
            None
        );
    }

    /// A setting Pinlo can't read leaves it the likely cause, said as such.
    #[test]
    fn an_unreadable_setting_names_it_as_the_likely_cause() {
        let words = words_for(Path::new(r"C:\Users\pat\Documents\Pinlo"), &guard(None)).unwrap();
        assert!(words.starts_with("Windows' Controlled folder access is probably stopping Pinlo"));
    }

    /// Only an access-denied write is looked at.
    #[test]
    fn only_access_denied_and_not_found_are_looked_at() {
        use std::io::ErrorKind;
        let other = std::io::Error::from(ErrorKind::StorageFull);
        assert_eq!(blocked_words(Path::new(r"C:\x"), &other), None);
        let folder = Path::new(r"C:\Users\pat\Documents\Pinlo Backups");
        let there = |_: &Path| true;
        assert!(words_for_kind(
            folder,
            ErrorKind::PermissionDenied,
            guard(Some(true)),
            there
        )
        .is_some());
        assert_eq!(
            words_for_kind(folder, ErrorKind::AlreadyExists, guard(Some(true)), there),
            None
        );
    }

    /// Measured: Windows answers a blocked folder or file with "not found"
    /// (os error 2). That is the block when the protected folder is there; a
    /// protected folder that is gone (an unplugged drive) is just missing.
    #[test]
    fn not_found_inside_a_protected_folder_that_is_there_is_the_block() {
        use std::io::ErrorKind;
        let documents = Path::new(r"C:\Users\pat\Documents\Pinlo Backups");
        let projects = Path::new(r"D:\Projects\Notes");
        let only_c = |root: &Path| root.starts_with("C:\\");
        let words = words_for_kind(documents, ErrorKind::NotFound, guard(Some(true)), only_c)
            .expect("Documents is there");
        assert!(words.starts_with("Windows' Controlled folder access is stopping Pinlo"));
        assert_eq!(
            words_for_kind(projects, ErrorKind::NotFound, guard(Some(true)), only_c),
            None,
            "D: is unplugged"
        );
    }
}
