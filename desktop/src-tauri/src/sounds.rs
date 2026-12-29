//! The user's own alarm sounds: Pinlo keeps a copy of every file
//! chosen in its own `sounds` folder, so moving or deleting the original
//! never silences an alarm. A reminder stores the copy's path.
//!
//! A file longer than 30 seconds is trimmed in the webview (decoded with Web
//! Audio, cut, encoded as a WAV) and the cut part saved here
//! ([`save_sound`]); the full-length copy it was cut from is then thrown
//! away ([`discard_sound`]). Every command that reads or deletes takes only
//! a file directly inside the sounds folder.
//!
//! Taking a sound off the list deletes nothing: a reminder may still use it.

use std::fs;
use std::path::{Path, PathBuf};

use tauri::{AppHandle, Manager, Runtime};

/// The kinds of file the list offers (the shell plays each: WAV through
/// PlaySound, the rest through MCI on Windows).
pub const SOUND_EXTENSIONS: [&str; 7] = ["mp3", "wav", "m4a", "wma", "aac", "flac", "ogg"];

/// The largest file copied, in bytes.
pub const MAX_SOUND_BYTES: u64 = 100 * 1024 * 1024;

/// Where the sounds live, set up at start ([`init`]).
pub struct SoundsDir(pub PathBuf);

/// The sounds folder: the managed one, or `<app data>/sounds`.
pub fn sounds_dir<R: Runtime>(app: &AppHandle<R>) -> PathBuf {
    app.try_state::<SoundsDir>()
        .map(|dir| dir.0.clone())
        .or_else(|| app.path().app_data_dir().ok().map(|d| d.join("sounds")))
        .unwrap_or_else(|| std::env::temp_dir().join("pinlo-sounds"))
}

pub fn init<R: Runtime>(app: &AppHandle<R>, data_dir: &Path) {
    let dir = data_dir.join("sounds");
    if let Err(error) = fs::create_dir_all(&dir) {
        eprintln!("could not make the sounds folder: {error}");
    }
    app.manage(SoundsDir(dir));
}

/// A file name's stem made safe to write anywhere: letters, digits, spaces
/// and `-_()` only, at most 60 characters, never a name Windows reserves.
/// "Sound" when nothing is left.
pub fn safe_stem(name: &str) -> String {
    let base = name.rsplit(['/', '\\']).next().unwrap_or("");
    let stem = match base.rfind('.') {
        Some(i) if i > 0 => &base[..i],
        _ => base,
    };
    let cleaned: String = stem
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || matches!(c, '-' | '_' | '(' | ')') {
                c
            } else {
                ' '
            }
        })
        .collect();
    let joined = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
    let short: String = joined.chars().take(60).collect();
    let short = short.trim().to_string();
    let upper = short.to_ascii_uppercase();
    let reserved = matches!(upper.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || ((upper.starts_with("COM") || upper.starts_with("LPT"))
            && upper.len() == 4
            && upper.as_bytes()[3].is_ascii_digit());
    if short.is_empty() || reserved {
        "Sound".into()
    } else {
        short
    }
}

/// `dir/stem.ext`, or `dir/stem 2.ext`, `stem 3.ext`… if taken.
fn unused_path(dir: &Path, stem: &str, ext: &str) -> PathBuf {
    let first = dir.join(format!("{stem}.{ext}"));
    if !first.exists() {
        return first;
    }
    (2..)
        .map(|n| dir.join(format!("{stem} {n}.{ext}")))
        .find(|path| !path.exists())
        .expect("a free name")
}

/// The lower-case extension of `path`, if it is one the list offers.
fn sound_extension(path: &Path) -> Option<String> {
    let ext = path.extension()?.to_str()?.to_ascii_lowercase();
    SOUND_EXTENSIONS.contains(&ext.as_str()).then_some(ext)
}

/// `path`, if it is a file directly inside `dir`; an error otherwise.
pub fn inside(dir: &Path, path: &str) -> Result<PathBuf, String> {
    let refused = || "that file is not one of Pinlo's sounds".to_string();
    let path = Path::new(path);
    let file = path.canonicalize().map_err(|_| refused())?;
    let dir = dir.canonicalize().map_err(|_| refused())?;
    if file.parent() == Some(dir.as_path()) && file.is_file() {
        Ok(file)
    } else {
        Err(refused())
    }
}

/// Copies the sound at `source` into `dir`; returns the copy's path.
pub fn copy_into(dir: &Path, source: &Path) -> Result<PathBuf, String> {
    let ext =
        sound_extension(source).ok_or("Pinlo plays MP3, WAV, M4A, WMA, AAC, FLAC and OGG files")?;
    let size = fs::metadata(source)
        .map_err(|e| format!("could not read {}: {e}", source.display()))?
        .len();
    if size > MAX_SOUND_BYTES {
        return Err(format!(
            "that file is over {} MB",
            MAX_SOUND_BYTES / 1024 / 1024
        ));
    }
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let name = source
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();
    let target = unused_path(dir, &safe_stem(&name), &ext);
    fs::copy(source, &target).map_err(|e| format!("could not copy the sound: {e}"))?;
    Ok(target)
}

/// Writes a trimmed sound (a WAV the webview encoded) into `dir` as
/// `<name>.wav`; returns its path.
pub fn write_wav(dir: &Path, name: &str, bytes: &[u8]) -> Result<PathBuf, String> {
    if bytes.len() < 44 || &bytes[..4] != b"RIFF" || &bytes[8..12] != b"WAVE" {
        return Err("the trimmed sound is not a WAV file".into());
    }
    if bytes.len() as u64 > MAX_SOUND_BYTES {
        return Err("the trimmed sound is too large".into());
    }
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let target = unused_path(dir, &safe_stem(name), "wav");
    fs::write(&target, bytes).map_err(|e| format!("could not save the sound: {e}"))?;
    Ok(target)
}

/// Copies a chosen sound into Pinlo's sounds folder; returns the copy's path.
#[tauri::command]
pub async fn import_sound<R: Runtime>(app: AppHandle<R>, path: String) -> Result<String, String> {
    copy_into(&sounds_dir(&app), Path::new(&path)).map(|p| p.to_string_lossy().to_string())
}

/// The bytes of one of Pinlo's sounds, for the trim editor to decode.
#[tauri::command]
pub async fn sound_bytes<R: Runtime>(
    app: AppHandle<R>,
    path: String,
) -> Result<tauri::ipc::Response, String> {
    let file = inside(&sounds_dir(&app), &path)?;
    let bytes = fs::read(&file).map_err(|e| format!("could not read the sound: {e}"))?;
    Ok(tauri::ipc::Response::new(bytes))
}

/// Saves a trimmed sound: `data` is the WAV, base64; `name` the file's name
/// before trimming. Returns the new file's path.
#[tauri::command]
pub async fn save_sound<R: Runtime>(
    app: AppHandle<R>,
    name: String,
    data: String,
) -> Result<String, String> {
    let bytes = crate::images::base64_decode(&data).ok_or("the trimmed sound could not be read")?;
    write_wav(&sounds_dir(&app), &name, &bytes).map(|p| p.to_string_lossy().to_string())
}

/// Deletes one of Pinlo's sounds: the full-length copy a trim replaced, or a
/// copy the trim editor was cancelled on. Never a file outside the folder.
#[tauri::command]
pub async fn discard_sound<R: Runtime>(app: AppHandle<R>, path: String) -> Result<(), String> {
    let file = inside(&sounds_dir(&app), &path)?;
    fs::remove_file(file).map_err(|e| format!("could not delete the sound: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "pinlo-sounds-{label}-{}-{}",
            std::process::id(),
            pinlo_core::model::new_id()
        ));
        fs::create_dir_all(&dir).expect("temp dir");
        dir
    }

    fn wav() -> Vec<u8> {
        let mut bytes = b"RIFF\0\0\0\0WAVE".to_vec();
        bytes.resize(48, 0);
        bytes
    }

    #[test]
    fn names_are_made_safe() {
        assert_eq!(safe_stem("Morning song.mp3"), "Morning song");
        assert_eq!(safe_stem("C:\\music\\a\\Rain.wav"), "Rain");
        assert_eq!(safe_stem("../../evil:name?.wav"), "evil name");
        assert_eq!(safe_stem("..\\..\\windows\\system32"), "system32");
        assert_eq!(safe_stem("con.wav"), "Sound");
        assert_eq!(safe_stem("LPT1"), "Sound");
        assert_eq!(safe_stem("***.mp3"), "Sound");
        assert_eq!(safe_stem(".mp3"), "mp3");
        assert_eq!(safe_stem("Café ünïcode"), "Café ünïcode");
        assert_eq!(safe_stem(&"x".repeat(200)).len(), 60);
    }

    #[test]
    fn a_chosen_file_is_copied_in_and_a_second_never_overwrites() {
        let dir = temp("copy");
        let source_dir = temp("source");
        let source = source_dir.join("Morning song.MP3");
        fs::write(&source, b"tune").expect("source");

        let first = copy_into(&dir, &source).expect("copied");
        assert_eq!(first, dir.join("Morning song.mp3"));
        assert_eq!(fs::read(&first).expect("copy"), b"tune");
        let second = copy_into(&dir, &source).expect("copied again");
        assert_eq!(second, dir.join("Morning song 2.mp3"));

        // The original can go: the copy stays.
        fs::remove_file(&source).expect("original gone");
        assert!(first.exists());

        let text = source_dir.join("notes.txt");
        fs::write(&text, b"x").expect("text");
        assert!(copy_into(&dir, &text).is_err(), "not a sound");
        let _ = fs::remove_dir_all(&dir);
        let _ = fs::remove_dir_all(&source_dir);
    }

    #[test]
    fn a_trimmed_sound_is_written_inside_the_folder_whatever_its_name() {
        let dir = temp("write");
        let written = write_wav(&dir, "..\\..\\Rain.mp3", &wav()).expect("written");
        assert_eq!(written, dir.join("Rain.wav"));
        let again = write_wav(&dir, "Rain", &wav()).expect("written");
        assert_eq!(again, dir.join("Rain 2.wav"));
        let odd = write_wav(&dir, "/etc/passwd", &wav()).expect("written");
        assert_eq!(odd.parent(), Some(dir.as_path()));
        assert!(write_wav(
            &dir,
            "x",
            b"not a wav at all, not even close to it, no....."
        )
        .is_err());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn only_files_inside_the_folder_are_read_or_deleted() {
        let dir = temp("inside");
        let outside_dir = temp("outside");
        let ours = dir.join("Rain.wav");
        fs::write(&ours, wav()).expect("ours");
        let theirs = outside_dir.join("Rain.wav");
        fs::write(&theirs, wav()).expect("theirs");
        fs::create_dir_all(dir.join("deeper")).expect("deeper");
        let deeper = dir.join("deeper").join("x.wav");
        fs::write(&deeper, wav()).expect("deeper file");

        assert!(inside(&dir, ours.to_str().unwrap()).is_ok());
        assert!(inside(&dir, theirs.to_str().unwrap()).is_err());
        assert!(inside(&dir, deeper.to_str().unwrap()).is_err());
        let sneaky = dir
            .join("..")
            .join(outside_dir.file_name().unwrap())
            .join("Rain.wav");
        assert!(inside(&dir, sneaky.to_str().unwrap()).is_err());
        assert!(
            inside(&dir, dir.to_str().unwrap()).is_err(),
            "the folder itself"
        );
        assert!(inside(&dir, dir.join("missing.wav").to_str().unwrap()).is_err());
        let _ = fs::remove_dir_all(&dir);
        let _ = fs::remove_dir_all(&outside_dir);
    }
}
