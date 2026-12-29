//! Images in notes: copied into Pinlo's `images` folder,
//! named by their own id, and served to the webviews through Tauri's asset
//! protocol, scoped to that folder alone.
//!
//! A note keeps the names and sizes ([`NoteImage`]); the files live here. A
//! file no note refers to any more (its note deleted for good, or the image
//! taken out) is swept when Pinlo starts, not at once, so Undo can still
//! put an image back while the app runs.

use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};

use pinlo_core::image_size;
use pinlo_core::model::{is_image_file_name, new_id, NoteFilter, NoteImage, NoteState};
use pinlo_core::store::NoteStore;
use tauri::{AppHandle, Manager, Runtime};

use crate::AppState;

/// The largest picture taken, in bytes.
pub const MAX_IMAGE_BYTES: usize = 40 * 1024 * 1024;

/// Where the images live, set up at start ([`init`]).
pub struct ImagesDir(pub PathBuf);

/// The images folder: the managed one, or `<app data>/images` (tests).
pub fn images_dir<R: Runtime>(app: &AppHandle<R>) -> PathBuf {
    app.try_state::<ImagesDir>()
        .map(|dir| dir.0.clone())
        .or_else(|| app.path().app_data_dir().ok().map(|d| d.join("images")))
        .unwrap_or_else(|| std::env::temp_dir().join("pinlo-images"))
}

/// Makes the folder, lets the asset protocol read it (and nothing else), and
/// sweeps files no note refers to.
pub fn init<R: Runtime>(app: &AppHandle<R>, data_dir: &Path) {
    let dir = data_dir.join("images");
    if let Err(error) = fs::create_dir_all(&dir) {
        eprintln!("could not make the images folder: {error}");
    }
    if let Err(error) = app.asset_protocol_scope().allow_directory(&dir, false) {
        eprintln!("could not open the images folder to the webviews: {error}");
    }
    app.manage(ImagesDir(dir.clone()));
    let state = app.state::<AppState>();
    match sweep(&state.store, &dir) {
        Ok(0) => {}
        Ok(n) => println!("swept {n} image file(s) no note refers to"),
        Err(error) => eprintln!("could not sweep the images folder: {error}"),
    }
}

/// Deletes files in `dir` that no note — active, archived or in Trash —
/// refers to. Returns how many.
pub fn sweep(store: &impl NoteStore, dir: &Path) -> Result<usize, String> {
    let notes = store
        .list_notes(&NoteFilter {
            state: NoteState::All,
            limit: Some(u32::MAX),
            ..Default::default()
        })
        .map_err(|e| e.to_string())?;
    let kept: HashSet<String> = notes
        .iter()
        .flat_map(|note| note.images.iter().map(|image| image.file.clone()))
        .collect();
    let mut swept = 0;
    for entry in fs::read_dir(dir).map_err(|e| e.to_string())?.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if is_image_file_name(&name)
            && !kept.contains(&name)
            && fs::remove_file(entry.path()).is_ok()
        {
            swept += 1;
        }
    }
    Ok(swept)
}

/// Why a picture's bytes can't be taken, as the end of a sentence about it
/// ("is over 40 MB"); else its size and extension.
fn check_bytes(bytes: &[u8]) -> Result<(u32, u32, &'static str), String> {
    if bytes.len() > MAX_IMAGE_BYTES {
        return Err(format!("is over {} MB", MAX_IMAGE_BYTES / 1024 / 1024));
    }
    image_size::sniff(bytes).ok_or_else(|| "is not a PNG, JPEG, GIF, WebP or BMP picture".into())
}

/// Copies a picture's bytes into `dir` under a new name.
pub fn store_bytes(dir: &Path, bytes: &[u8]) -> Result<NoteImage, String> {
    let (width, height, ext) = check_bytes(bytes).map_err(|why| {
        let what = if why.starts_with("is over") {
            "picture"
        } else {
            "file"
        };
        format!("that {what} {why}")
    })?;
    write_checked(dir, bytes, width, height, ext)
}

/// Copies picked pictures into `dir`, all or none: every one is
/// checked first, so a bad file leaves nothing half-copied, and the error
/// names it ("Nothing was added: Notes.png is over 40 MB").
pub fn store_picked(dir: &Path, picked: Vec<(String, Vec<u8>)>) -> Result<Vec<NoteImage>, String> {
    let mut checked = Vec::with_capacity(picked.len());
    for (name, bytes) in &picked {
        let (width, height, ext) =
            check_bytes(bytes).map_err(|why| format!("Nothing was added: {name} {why}"))?;
        checked.push((width, height, ext));
    }
    picked
        .iter()
        .zip(checked)
        .map(|((_, bytes), (width, height, ext))| write_checked(dir, bytes, width, height, ext))
        .collect()
}

/// Writes bytes already checked under a new name.
fn write_checked(
    dir: &Path,
    bytes: &[u8],
    width: u32,
    height: u32,
    ext: &str,
) -> Result<NoteImage, String> {
    let id = new_id();
    let file = format!("{id}.{ext}");
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    fs::write(dir.join(&file), bytes).map_err(|e| e.to_string())?;
    Ok(NoteImage {
        id,
        file,
        width,
        height,
    })
}

/// The images folder's full path, for the webviews' asset URLs.
#[tauri::command]
pub fn images_folder<R: Runtime>(app: AppHandle<R>) -> String {
    images_dir(&app).to_string_lossy().to_string()
}

/// Copies the picture at `path` into Pinlo (drag and drop gives paths).
#[tauri::command]
pub async fn import_image<R: Runtime>(
    app: AppHandle<R>,
    path: String,
) -> Result<NoteImage, String> {
    let bytes = fs::read(&path).map_err(|e| format!("could not read {path}: {e}"))?;
    store_bytes(&images_dir(&app), &bytes)
}

/// Copies a pasted picture into Pinlo: its bytes, base64.
#[tauri::command]
pub async fn import_image_bytes<R: Runtime>(
    app: AppHandle<R>,
    data: String,
) -> Result<NoteImage, String> {
    let bytes = base64_decode(&data).ok_or("the pasted picture could not be read")?;
    store_bytes(&images_dir(&app), &bytes)
}

/// Opens the system's file picker for pictures and copies the ones chosen.
/// Nothing chosen is an empty list.
///
/// The picker is owned by the window that asked (`window`, passed by Tauri,
/// not by the page): the desktop form window and the focus windows are
/// always on top, and an owner-less picker opened under them, where a click
/// on it landed on the form's backdrop and closed the form.
///  Owned, it stays above its window, and the window takes no
/// clicks until it is closed.
#[tauri::command]
pub async fn pick_images<R: Runtime>(
    app: AppHandle<R>,
    window: tauri::WebviewWindow<R>,
) -> Result<Vec<NoteImage>, String> {
    // No picker without the dialog plugin (the IPC test app): an error,
    // never a window.
    let Some(dialog) = app.try_state::<tauri_plugin_dialog::Dialog<R>>() else {
        return Err("no file picker here".into());
    };
    let picked = dialog
        .file()
        .set_parent(&window)
        .set_title("Add images")
        .add_filter("Pictures", &pinlo_core::model::IMAGE_EXTENSIONS)
        .blocking_pick_files()
        .unwrap_or_default();
    let mut files = Vec::with_capacity(picked.len());
    for file in picked {
        let path = file.into_path().map_err(|e| e.to_string())?;
        let name = path
            .file_name()
            .map(|name| name.to_string_lossy().to_string())
            .unwrap_or_else(|| path.display().to_string());
        let bytes =
            fs::read(&path).map_err(|_| format!("Nothing was added: {name} could not be read"))?;
        files.push((name, bytes));
    }
    store_picked(&images_dir(&app), files)
}

/// Standard base64, padding optional; `None` on anything else.
pub(crate) fn base64_decode(text: &str) -> Option<Vec<u8>> {
    let text = text.trim();
    // A data URL's prefix is allowed.
    let text = text
        .split_once(";base64,")
        .map(|(_, rest)| rest)
        .unwrap_or(text);
    let value = |c: u8| -> Option<u32> {
        Some(match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => return None,
        } as u32)
    };
    let bytes: Vec<u8> = text
        .bytes()
        .filter(|c| !c.is_ascii_whitespace() && *c != b'=')
        .collect();
    let mut out = Vec::with_capacity(bytes.len() * 3 / 4);
    for chunk in bytes.chunks(4) {
        if chunk.len() == 1 {
            return None;
        }
        let mut n = 0u32;
        for (i, &c) in chunk.iter().enumerate() {
            n |= value(c)? << (18 - 6 * i);
        }
        out.push((n >> 16) as u8);
        if chunk.len() > 2 {
            out.push((n >> 8) as u8);
        }
        if chunk.len() > 3 {
            out.push(n as u8);
        }
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use pinlo_core::model::{NoteDraft, NotePatch};
    use pinlo_core::SqliteStore;

    fn png(w: u32, h: u32) -> Vec<u8> {
        let mut png = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
        png.extend_from_slice(&w.to_be_bytes());
        png.extend_from_slice(&h.to_be_bytes());
        png
    }

    fn temp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("pinlo-img-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn a_picture_is_copied_under_a_new_name_with_its_size() {
        let dir = temp("store");
        let image = store_bytes(&dir, &png(640, 480)).unwrap();
        assert_eq!((image.width, image.height), (640, 480));
        assert!(image.file.ends_with(".png") && is_image_file_name(&image.file));
        assert_eq!(fs::read(dir.join(&image.file)).unwrap(), png(640, 480));
        assert!(store_bytes(&dir, b"not a picture").is_err());
    }

    // One bad file in a pick failed the whole pick after the good
    // ones before it were copied, and the message didn't say which file.
    #[test]
    fn a_pick_with_one_bad_file_copies_nothing_and_names_it() {
        let dir = temp("pick-bad");
        let picked = vec![
            ("Beach.png".to_string(), png(10, 10)),
            ("Notes.png".to_string(), b"not a picture".to_vec()),
            ("Hills.png".to_string(), png(20, 20)),
        ];
        let error = store_picked(&dir, picked).unwrap_err();
        assert_eq!(
            error,
            "Nothing was added: Notes.png is not a PNG, JPEG, GIF, WebP or BMP picture"
        );
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 0, "nothing copied");

        let mut huge = png(30, 30);
        huge.resize(MAX_IMAGE_BYTES + 1, 0);
        let error = store_picked(&dir, vec![("Poster.png".to_string(), huge)]).unwrap_err();
        assert_eq!(error, "Nothing was added: Poster.png is over 40 MB");
    }

    #[test]
    fn a_good_pick_copies_every_picture_in_order() {
        let dir = temp("pick-good");
        let picked = vec![
            ("a.png".to_string(), png(10, 10)),
            ("b.png".to_string(), png(20, 20)),
        ];
        let images = store_picked(&dir, picked).unwrap();
        assert_eq!(
            images.iter().map(|i| i.width).collect::<Vec<_>>(),
            vec![10, 20]
        );
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 2);
    }

    #[test]
    fn a_pasted_picture_keeps_its_old_messages() {
        let dir = temp("paste-msg");
        assert_eq!(
            store_bytes(&dir, b"nope").unwrap_err(),
            "that file is not a PNG, JPEG, GIF, WebP or BMP picture"
        );
    }

    #[test]
    fn the_sweep_keeps_what_any_note_refers_to_even_in_trash() {
        let dir = temp("sweep");
        let store = SqliteStore::open_in_memory().unwrap();
        let kept = store_bytes(&dir, &png(10, 10)).unwrap();
        let trashed = store_bytes(&dir, &png(20, 20)).unwrap();
        let orphan = store_bytes(&dir, &png(30, 30)).unwrap();
        fs::write(dir.join("notes.txt"), "not ours").unwrap();
        for (title, image, trash) in [("a", &kept, false), ("b", &trashed, true)] {
            let note = store.create_note(NoteDraft::simple(title, "")).unwrap();
            store
                .update_note(NotePatch {
                    images: Some(vec![image.clone()]),
                    ..NotePatch::for_note(&note.id)
                })
                .unwrap();
            if trash {
                store.trash_note(&note.id).unwrap();
            }
        }
        assert_eq!(sweep(&store, &dir), Ok(1));
        assert!(dir.join(&kept.file).exists());
        assert!(dir.join(&trashed.file).exists());
        assert!(!dir.join(&orphan.file).exists());
        assert!(dir.join("notes.txt").exists(), "only Pinlo's own names");
    }

    #[test]
    fn base64_reads_padded_unpadded_and_data_urls() {
        assert_eq!(base64_decode("aGVsbG8=").unwrap(), b"hello");
        assert_eq!(base64_decode("aGVsbG8").unwrap(), b"hello");
        assert_eq!(base64_decode("data:image/png;base64,aGk=").unwrap(), b"hi");
        assert_eq!(base64_decode("a$b="), None);
    }
}
