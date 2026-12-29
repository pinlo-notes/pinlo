//! Backups: one self-contained
//! `.pinlobackup` file per backup, in a folder the user can see.
//!
//! A backup is an ordinary zip:
//!
//! ```text
//! manifest.json   what is inside, read and checked first by a restore
//! notes.db        a clean copy of the whole database
//! pictures/       every picture a note refers to
//! ```
//!
//! It holds the database rather than one file per note, so nothing is
//! translated and nothing is lost in translation: reminders, archive and
//! Trash, tags, desktop positions, settings and the PIN all come back.
//!
//! **How one is written** ([`write_backup`]):
//! 1. A read-only connection of its own runs `VACUUM INTO`, so the app's
//!    connection is never held while it runs (30 ms on the 150-note profile).
//! 2. SQLite's health check runs on the copy.
//! 3. An automatic backup stops there if nothing changed since the last one.
//! 4. The zip is streamed to `<name>.partial`, a picture at a time. The
//!    database and PNG/BMP pictures are compressed; JPEG, WebP and GIF are
//!    already compressed and stored as they are.
//! 5. It is flushed, read back whole (every entry's CRC), and only then
//!    renamed to `.pinlobackup`, so a half-written file never looks like a
//!    backup.
//! 6. Old automatic backups are pruned ([`prune`]) only after that.
//!
//! What the desktop shell owns: when a backup runs, where the folder is and
//! what the last result was (kept in a file of its own, outside the database,
//! so a backup never changes what the next one compares against).

use std::collections::hash_map::DefaultHasher;
use std::fs::{self, File};
use std::hash::{Hash, Hasher};
use std::io::{self, BufWriter, Read, Write};
use std::path::{Path, PathBuf};

use rusqlite::{Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

use crate::error::{Error, Result};
use crate::model::{is_image_file_name, NoteImage};
use crate::store::settings;

/// The `.pinlobackup` layout this code writes. A restore refuses a higher one.
pub const FORMAT: u32 = 1;
pub const EXTENSION: &str = "pinlobackup";
pub const MANIFEST: &str = "manifest.json";
pub const DATABASE: &str = "notes.db";
pub const PICTURES: &str = "pictures/";

/// Automatic backups kept: the newest 7, within 2 GB, never fewer than 2.
pub const KEEP_AUTO: usize = 7;
pub const KEEP_AUTO_BYTES: u64 = 2 * 1024 * 1024 * 1024;
pub const KEEP_AUTO_AT_LEAST: usize = 2;
/// Safety copies made before a restore: the newest 2.
pub const KEEP_BEFORE_RESTORE: usize = 2;

/// Which kind of backup, which is also its file name's prefix.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BackupKind {
    /// The daily one. Skipped when nothing changed; pruned.
    Auto,
    /// Back up now. Never skipped, never pruned.
    Manual,
    /// The safety copy a restore makes first.
    BeforeRestore,
}

impl BackupKind {
    pub fn prefix(self) -> &'static str {
        match self {
            BackupKind::Auto => "Pinlo-auto-",
            BackupKind::Manual => "Pinlo-manual-",
            BackupKind::BeforeRestore => "Pinlo-before-restore-",
        }
    }
}

/// What a backup holds, written first into it and checked first by a restore.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Manifest {
    pub format: u32,
    /// The app that wrote it (`pinlo-core`'s version).
    pub app_version: String,
    /// The database's schema version (`PRAGMA user_version`): a restore
    /// refuses one newer than it knows.
    pub schema_version: i64,
    pub created_at: i64,
    /// All notes, in every state.
    pub notes: u32,
    pub tags: u32,
    pub reminders: u32,
    /// Picture file names under `pictures/`.
    pub pictures: Vec<String>,
    /// Pictures a note refers to whose file was not there. The backup is
    /// still made; a restore brings the notes back without them.
    #[serde(default)]
    pub missing_pictures: Vec<String>,
    /// Locked notes come back needing the PIN set on this date.
    pub has_pin: bool,
    pub database_bytes: u64,
    /// The device id of the notes it was made from.
    /// Every copy of Pinlo on a computer backs up into the same folder by
    /// default (a test build too), so [`prune`] removes only the backups this
    /// one made. `None` in a backup from before this was recorded.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub device_id: Option<String>,
}

/// What [`write_backup`] did.
// One per backup, never stored or collected, so the size difference between
// the variants costs nothing worth a box.
#[allow(clippy::large_enum_variant)]
#[derive(Debug, Clone, PartialEq)]
pub enum BackupOutcome {
    Written {
        path: PathBuf,
        bytes: u64,
        manifest: Manifest,
        fingerprint: String,
    },
    /// An automatic backup with nothing changed since `last_fingerprint`.
    Unchanged,
}

/// Writes one backup of the database at `database` and the pictures in
/// `images` into `folder`. `scratch` takes the database snapshot (the app's
/// own data folder: a cloud-synced backup folder should see only finished
/// files). `last_fingerprint` is what the last backup recorded; an automatic
/// backup that matches it is skipped. `now` is milliseconds since the epoch.
pub fn write_backup(
    database: &Path,
    images: &Path,
    folder: &Path,
    scratch: &Path,
    kind: BackupKind,
    last_fingerprint: Option<&str>,
    now: i64,
) -> Result<BackupOutcome> {
    fs::create_dir_all(scratch)?;
    let snapshot = scratch.join(format!("backup-snapshot-{now}.db"));
    let _ = fs::remove_file(&snapshot);
    let result = (|| {
        take_snapshot(database, &snapshot)?;
        let contents = read_snapshot(&snapshot)?;
        let present: Vec<String> = contents
            .pictures
            .iter()
            .filter(|name| images.join(name).is_file())
            .cloned()
            .collect();
        let fingerprint = fingerprint(&snapshot, &present)?;
        if kind == BackupKind::Auto && last_fingerprint == Some(fingerprint.as_str()) {
            return Ok(BackupOutcome::Unchanged);
        }
        let manifest = Manifest {
            format: FORMAT,
            app_version: crate::VERSION.to_string(),
            schema_version: contents.schema_version,
            created_at: now,
            notes: contents.notes,
            tags: contents.tags,
            reminders: contents.reminders,
            missing_pictures: contents
                .pictures
                .iter()
                .filter(|name| !present.contains(name))
                .cloned()
                .collect(),
            pictures: present,
            has_pin: contents.has_pin,
            database_bytes: fs::metadata(&snapshot)?.len(),
            device_id: contents.device_id,
        };
        // Made only now, with a backup to put in it.
        fs::create_dir_all(folder)?;
        let path = free_name(folder, kind, now);
        write_zip(&path, &manifest, &snapshot, images)?;
        let bytes = fs::metadata(&path)?.len();
        Ok(BackupOutcome::Written {
            path,
            bytes,
            manifest,
            fingerprint,
        })
    })();
    let _ = fs::remove_file(&snapshot);
    result
}

/// A clean copy of the database, from a read-only connection of its own (the
/// app's connection, in WAL mode, keeps writing meanwhile).
fn take_snapshot(database: &Path, snapshot: &Path) -> Result<()> {
    let reader = Connection::open_with_flags(
        database,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )?;
    reader.execute("VACUUM INTO ?1", [snapshot.to_string_lossy()])?;
    Ok(())
}

struct SnapshotContents {
    schema_version: i64,
    notes: u32,
    tags: u32,
    reminders: u32,
    pictures: Vec<String>,
    has_pin: bool,
    device_id: Option<String>,
}

/// Checks the copy's health and reads what the manifest says about it.
fn read_snapshot(snapshot: &Path) -> Result<SnapshotContents> {
    let conn = Connection::open_with_flags(snapshot, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    let health: String = conn.query_row("PRAGMA integrity_check", [], |r| r.get(0))?;
    if health != "ok" {
        return Err(Error::Backup(format!(
            "the database copy is damaged: {health}"
        )));
    }
    let count = |table: &str| -> Result<u32> {
        Ok(conn.query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r.get(0))?)
    };
    let mut pictures = Vec::new();
    {
        let mut stmt = conn.prepare("SELECT images_json FROM notes")?;
        let rows = stmt.query_map([], |r| r.get::<_, String>(0))?;
        for json in rows {
            let images: Vec<NoteImage> = serde_json::from_str(&json?).unwrap_or_default();
            for image in images {
                if is_image_file_name(&image.file) && !pictures.contains(&image.file) {
                    pictures.push(image.file);
                }
            }
        }
    }
    pictures.sort();
    let has_pin = conn
        .query_row(
            "SELECT 1 FROM settings WHERE key = ?1",
            [settings::PIN_HASH],
            |_| Ok(()),
        )
        .is_ok();
    // Where the store keeps its device id (`sqlite::get_meta`).
    let device_id = conn
        .query_row(
            "SELECT value FROM sync_meta WHERE key = 'device_id'",
            [],
            |r| r.get(0),
        )
        .ok();
    Ok(SnapshotContents {
        schema_version: conn.query_row("PRAGMA user_version", [], |r| r.get(0))?,
        notes: count("notes")?,
        tags: count("tags")?,
        reminders: count("reminders")?,
        pictures,
        has_pin,
        device_id,
    })
}

/// What an automatic backup compares with the last one: the database copy's
/// bytes and which pictures it carries. Pictures never change once added (a
/// file is named by its own id), so their names are enough.
fn fingerprint(snapshot: &Path, pictures: &[String]) -> Result<String> {
    let mut hasher = DefaultHasher::new();
    fs::read(snapshot)?.hash(&mut hasher);
    pictures.hash(&mut hasher);
    Ok(format!("{:016x}", hasher.finish()))
}

/// `Pinlo-auto-2026-11-06-1430.pinlobackup`, or `…-1430-2…` when that minute
/// is taken.
fn free_name(folder: &Path, kind: BackupKind, now: i64) -> PathBuf {
    let stamp = chrono::DateTime::from_timestamp_millis(now)
        .map(|t| {
            t.with_timezone(&chrono::Local)
                .format("%Y-%m-%d-%H%M")
                .to_string()
        })
        .unwrap_or_else(|| now.to_string());
    let mut path = folder.join(format!("{}{stamp}.{EXTENSION}", kind.prefix()));
    let mut n = 2;
    while path.exists() {
        path = folder.join(format!("{}{stamp}-{n}.{EXTENSION}", kind.prefix()));
        n += 1;
    }
    path
}

/// Whether a picture is worth compressing: PNG and BMP are; JPEG, WebP and
/// GIF already are (on the 150-note profile, PNGs gained 8%).
fn compresses(name: &str) -> bool {
    let ext = name.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    matches!(ext.as_str(), "png" | "bmp")
}

/// Streams the zip to `<path>.partial`, proves it, then renames it to `path`.
fn write_zip(path: &Path, manifest: &Manifest, snapshot: &Path, images: &Path) -> Result<()> {
    let partial = partial_name(path);
    let written = (|| -> Result<()> {
        let file = File::create(&partial)?;
        let mut zip = ZipWriter::new(BufWriter::new(file));
        let deflated = SimpleFileOptions::default()
            .compression_method(CompressionMethod::Deflated)
            .large_file(true);
        let stored = SimpleFileOptions::default()
            .compression_method(CompressionMethod::Stored)
            .large_file(true);

        zip.start_file(MANIFEST, deflated)?;
        zip.write_all(&serde_json::to_vec_pretty(manifest)?)?;
        zip.start_file(DATABASE, deflated)?;
        io::copy(&mut File::open(snapshot)?, &mut zip)?;
        for name in &manifest.pictures {
            let options = if compresses(name) { deflated } else { stored };
            zip.start_file(format!("{PICTURES}{name}"), options)?;
            io::copy(&mut File::open(images.join(name))?, &mut zip)?;
        }
        let file = zip
            .finish()?
            .into_inner()
            .map_err(|e| Error::Io(e.into_error()))?;
        file.sync_all()?;
        drop(file);
        check_zip(&partial)?;
        Ok(())
    })();
    if let Err(error) = written {
        let _ = fs::remove_file(&partial);
        return Err(error);
    }
    fs::rename(&partial, path)?;
    Ok(())
}

fn partial_name(path: &Path) -> PathBuf {
    let mut name = path.as_os_str().to_owned();
    name.push(".partial");
    PathBuf::from(name)
}

/// Reads every entry to its end, which checks each one's CRC.
pub fn check_zip(path: &Path) -> Result<()> {
    let mut archive = ZipArchive::new(File::open(path)?)?;
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i)?;
        io::copy(&mut entry, &mut io::sink())?;
    }
    Ok(())
}

/// Reads a backup's manifest without opening anything else.
pub fn read_manifest(path: &Path) -> Result<Manifest> {
    let mut archive = ZipArchive::new(File::open(path)?)?;
    let mut text = String::new();
    archive.by_name(MANIFEST)?.read_to_string(&mut text)?;
    Ok(serde_json::from_str(&text)?)
}

/// Removes old backups of Pinlo's own (never any other file in the folder):
/// automatic ones beyond the newest [`KEEP_AUTO`] or past [`KEEP_AUTO_BYTES`]
/// (never fewer than [`KEEP_AUTO_AT_LEAST`]), safety copies beyond the newest
/// [`KEEP_BEFORE_RESTORE`], and `.partial` files a crash left behind. Manual
/// backups stay until the user deletes them. Returns how many it removed.
///
/// Automatic backups and safety copies count only when their manifest says
/// they were made from `own_device`: every copy of Pinlo
/// on a computer, a test build too, backs up into `Documents\Pinlo Backups` by
/// default, and one copy's pruning must never delete another's backups. A
/// backup from before the device id was recorded is never pruned.
pub fn prune(folder: &Path, own_device: &str) -> Result<u32> {
    let mut removed = 0;
    let mut auto = Vec::new();
    let mut before_restore = Vec::new();
    for entry in fs::read_dir(folder)? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().into_owned();
        let ours = |kind: BackupKind| name.starts_with(kind.prefix());
        let any_ours =
            ours(BackupKind::Auto) || ours(BackupKind::Manual) || ours(BackupKind::BeforeRestore);
        if any_ours && name.ends_with(&format!(".{EXTENSION}.partial")) {
            if fs::remove_file(entry.path()).is_ok() {
                removed += 1;
            }
            continue;
        }
        if !name.ends_with(&format!(".{EXTENSION}")) {
            continue;
        }
        let made_here = || {
            read_manifest(&entry.path())
                .ok()
                .and_then(|manifest| manifest.device_id)
                .is_some_and(|device| device == own_device)
        };
        if !(ours(BackupKind::Auto) || ours(BackupKind::BeforeRestore)) || !made_here() {
            continue;
        }
        let size = entry.metadata()?.len();
        if ours(BackupKind::Auto) {
            auto.push((name, entry.path(), size));
        } else if ours(BackupKind::BeforeRestore) {
            before_restore.push((name, entry.path(), size));
        }
    }
    // The names carry the date and time, so the newest sort last.
    auto.sort_by(|a, b| b.0.cmp(&a.0));
    before_restore.sort_by(|a, b| b.0.cmp(&a.0));

    let sizes: Vec<u64> = auto.iter().map(|(_, _, size)| *size).collect();
    for ((_, path, _), keep) in auto.into_iter().zip(keep_auto(&sizes)) {
        if !keep && fs::remove_file(path).is_ok() {
            removed += 1;
        }
    }
    for (_, path, _) in before_restore.into_iter().skip(KEEP_BEFORE_RESTORE) {
        if fs::remove_file(path).is_ok() {
            removed += 1;
        }
    }
    Ok(removed)
}

// ---------------------------------------------------------------------------
// Restore
// ---------------------------------------------------------------------------
//
// A restore never swaps a database under a running app. [`stage`] checks a
// backup and unpacks it into the data folder; the shell restarts; at the next
// start [`apply_pending`] swaps the files before anything has opened them.
// Every move it makes is skipped once done, so a power cut mid-swap is
// finished (or rolled back) by the next start.

/// Where a restore waits in the app's data folder for the next start.
pub const PENDING_DIR: &str = "restore-pending";
/// Where the current notes go during the swap, until the restored ones open.
pub const OLD_DIR: &str = "restore-old";
/// Written last by [`stage`]: a pending restore without it is unfinished.
const READY: &str = "READY";
/// The database's file name in the data folder, and the pictures' folder.
pub const DATABASE_FILE: &str = "pinlo.db";
pub const IMAGES_DIR: &str = "images";
/// Copies kept by [`copy_before_upgrade`].
pub const KEEP_BEFORE_UPDATE: usize = 2;

const NEWER: &str = "This backup was made by a newer Pinlo. Update Pinlo first, then restore it.";
const DAMAGED: &str = "This backup is damaged. Try an older one.";

/// Checks a backup without changing anything: a format and a database
/// version this build knows, nothing but the files its manifest names (a
/// name that would land outside the folder is refused), and every entry's
/// CRC.
pub fn inspect(path: &Path) -> Result<Manifest> {
    let manifest = read_manifest(path).map_err(|_| Error::Backup(DAMAGED.into()))?;
    if manifest.format > FORMAT || manifest.schema_version > crate::sqlite::schema_version() {
        return Err(Error::Backup(NEWER.into()));
    }
    let mut archive = ZipArchive::new(File::open(path)?)?;
    let mut has_database = false;
    let mut pictures = 0;
    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|_| Error::Backup(DAMAGED.into()))?;
        let name = entry
            .name()
            .map_err(|_| Error::Backup(DAMAGED.into()))?
            .into_owned();
        let expected = name == MANIFEST
            || name == DATABASE
            || name.strip_prefix(PICTURES).is_some_and(|file| {
                is_image_file_name(file) && manifest.pictures.iter().any(|p| p == file)
            });
        if !expected || entry.enclosed_name().is_none() {
            return Err(Error::Backup(format!(
                "This backup holds a file Pinlo doesn't expect ({name}), so it was not used."
            )));
        }
        has_database |= name == DATABASE;
        pictures += usize::from(name.starts_with(PICTURES));
        io::copy(&mut entry, &mut io::sink()).map_err(|_| Error::Backup(DAMAGED.into()))?;
    }
    if !has_database || pictures != manifest.pictures.len() {
        return Err(Error::Backup(DAMAGED.into()));
    }
    Ok(manifest)
}

/// Checks a backup ([`inspect`]) and unpacks it into `<data>/restore-pending`,
/// then proves the copy: SQLite's health check, and the counts its manifest
/// gives. Nothing of the user's is touched; on any failure the staging
/// folder is removed. [`apply_pending`] does the rest at the next start.
pub fn stage(path: &Path, data: &Path) -> Result<Manifest> {
    let manifest = inspect(path)?;
    let pending = data.join(PENDING_DIR);
    let staged = (|| -> Result<()> {
        if pending.exists() {
            fs::remove_dir_all(&pending)?;
        }
        fs::create_dir_all(pending.join(IMAGES_DIR))?;
        let mut archive = ZipArchive::new(File::open(path)?)?;
        io::copy(
            &mut archive.by_name(DATABASE)?,
            &mut File::create(pending.join(DATABASE_FILE))?,
        )?;
        for name in &manifest.pictures {
            io::copy(
                &mut archive.by_name(&format!("{PICTURES}{name}"))?,
                &mut File::create(pending.join(IMAGES_DIR).join(name))?,
            )?;
        }
        let contents = read_snapshot(&pending.join(DATABASE_FILE))
            .map_err(|_| Error::Backup(DAMAGED.into()))?;
        if (contents.notes, contents.tags, contents.reminders)
            != (manifest.notes, manifest.tags, manifest.reminders)
        {
            return Err(Error::Backup(DAMAGED.into()));
        }
        fs::write(pending.join(READY), serde_json::to_vec(&manifest)?)?;
        Ok(())
    })();
    if let Err(error) = staged {
        let _ = fs::remove_dir_all(&pending);
        return Err(error);
    }
    Ok(manifest)
}

/// Whether a restore is waiting for the next start.
pub fn restore_pending(data: &Path) -> bool {
    data.join(PENDING_DIR).join(READY).is_file()
}

/// At start, before the database is opened: swaps in a staged restore.
/// The current database and pictures move to `<data>/restore-old`, the staged
/// ones take their place, and the restored database is opened once with a
/// **new device id** (a restored device would otherwise reuse edit counters
/// from its past, and peers would ignore its new edits as already seen) and
/// **folder sync off** (the saved folder may not exist on this PC). If it
/// won't open, the old set goes back. Returns the restored backup's manifest,
/// or `None` when nothing was waiting.
pub fn apply_pending(data: &Path) -> Result<Option<Manifest>> {
    let pending = data.join(PENDING_DIR);
    let old = data.join(OLD_DIR);
    if !restore_pending(data) {
        // An unfinished stage, or the old notes of a restore that finished
        // just before a crash: neither is needed any more.
        for leftover in [&pending, &old] {
            if leftover.exists() {
                fs::remove_dir_all(leftover)?;
            }
        }
        return Ok(None);
    }
    let manifest: Manifest = serde_json::from_slice(&fs::read(pending.join(READY))?)?;
    fs::create_dir_all(&old)?;
    for name in database_files() {
        move_once(&data.join(&name), &old.join(&name))?;
    }
    move_once(&data.join(IMAGES_DIR), &old.join(IMAGES_DIR))?;
    move_once(&pending.join(DATABASE_FILE), &data.join(DATABASE_FILE))?;
    move_once(&pending.join(IMAGES_DIR), &data.join(IMAGES_DIR))?;

    let opened = (|| -> Result<()> {
        use crate::store::NoteStore;
        let store = crate::sqlite::SqliteStore::open_with_device(
            data.join(DATABASE_FILE),
            crate::model::new_id(),
        )?;
        store.set_setting(settings::SYNC_FOLDER, "")?;
        Ok(())
    })();
    if let Err(error) = opened {
        for name in database_files() {
            let _ = fs::remove_file(data.join(&name));
            move_once(&old.join(&name), &data.join(&name))?;
        }
        if old.join(IMAGES_DIR).exists() {
            let _ = fs::remove_dir_all(data.join(IMAGES_DIR));
            move_once(&old.join(IMAGES_DIR), &data.join(IMAGES_DIR))?;
        }
        fs::remove_dir_all(&pending)?;
        let _ = fs::remove_dir_all(&old);
        return Err(Error::Backup(format!(
            "The backup could not be opened, so your notes were left as they were ({error})."
        )));
    }
    // READY goes with the staging folder first: from then on the old notes
    // are only a leftover, which the next start removes if this one can't.
    fs::remove_dir_all(&pending)?;
    let _ = fs::remove_dir_all(&old);
    Ok(Some(manifest))
}

fn database_files() -> [String; 3] {
    [
        DATABASE_FILE.to_string(),
        format!("{DATABASE_FILE}-wal"),
        format!("{DATABASE_FILE}-shm"),
    ]
}

/// Moves `from` to `to` unless that already happened (`from` gone, or `to`
/// there): what makes a swap cut off half way safe to run again.
fn move_once(from: &Path, to: &Path) -> Result<()> {
    if from.exists() && !to.exists() {
        fs::rename(from, to)?;
    }
    Ok(())
}

/// Before a new version upgrades the database: a copy of it as it is, in
/// `dir` (the data folder's `before-update`), the newest
/// [`KEEP_BEFORE_UPDATE`] kept. Nothing when the database is new or already
/// current. Returns the copy's path.
pub fn copy_before_upgrade(database: &Path, dir: &Path, now: i64) -> Result<Option<PathBuf>> {
    if !database.is_file() {
        return Ok(None);
    }
    let version: i64 = {
        let conn = Connection::open_with_flags(database, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
        conn.query_row("PRAGMA user_version", [], |r| r.get(0))?
    };
    if version == 0 || version >= crate::sqlite::schema_version() {
        return Ok(None);
    }
    fs::create_dir_all(dir)?;
    let copy = dir.join(format!("pinlo-v{version}-{now}.db"));
    take_snapshot(database, &copy)?;
    let mut copies: Vec<PathBuf> = fs::read_dir(dir)?
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| {
            p.file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| n.starts_with("pinlo-v") && n.ends_with(".db"))
        })
        .collect();
    copies.sort_by_key(|p| fs::metadata(p).and_then(|m| m.modified()).ok());
    let excess = copies.len().saturating_sub(KEEP_BEFORE_UPDATE);
    for old in copies.into_iter().take(excess) {
        let _ = fs::remove_file(old);
    }
    Ok(Some(copy))
}

/// Which automatic backups to keep, given their sizes newest first: the
/// newest [`KEEP_AUTO`] that fit in [`KEEP_AUTO_BYTES`], and never fewer
/// than the newest [`KEEP_AUTO_AT_LEAST`].
fn keep_auto(sizes_newest_first: &[u64]) -> Vec<bool> {
    let mut kept = 0;
    let mut kept_bytes = 0u64;
    sizes_newest_first
        .iter()
        .map(|&size| {
            let room = kept < KEEP_AUTO && kept_bytes + size <= KEEP_AUTO_BYTES;
            let keep = kept < KEEP_AUTO_AT_LEAST || room;
            if keep {
                kept += 1;
                kept_bytes += size;
            }
            keep
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{NoteDraft, NotePatch, ReminderDraft, ReminderKind};
    use crate::sqlite::SqliteStore;
    use crate::store::NoteStore;

    const NOW: i64 = 1_793_000_000_000;

    struct Setup {
        _dir: tempfile::TempDir,
        data: PathBuf,
        images: PathBuf,
        folder: PathBuf,
        store: SqliteStore,
    }

    /// A store on disk with three notes (one locked, one with two pictures, one
    /// with a reminder), a tag and a PIN, as the app's data folder holds them.
    fn setup() -> Setup {
        let dir = tempfile::tempdir().expect("tempdir");
        let data = dir.path().join("data");
        let images = data.join("images");
        let folder = dir.path().join("Pinlo Backups");
        fs::create_dir_all(&images).expect("images");
        let store = SqliteStore::open(data.join("pinlo.db")).expect("store");

        let plain = store
            .create_note(NoteDraft::simple("Plan", "x"))
            .expect("plain");
        let board = store
            .create_note(NoteDraft::simple("Board", "refs"))
            .expect("board");
        let bank = store
            .create_note(NoteDraft::simple("Bank", "12-34-56"))
            .expect("bank");
        fs::write(images.join("a1.png"), vec![7u8; 20_000]).expect("png");
        fs::write(images.join("b2.jpg"), vec![9u8; 20_000]).expect("jpg");
        let picture = |id: &str, file: &str| NoteImage {
            id: id.into(),
            file: file.into(),
            width: 10,
            height: 10,
        };
        store
            .update_note(NotePatch {
                images: Some(vec![picture("a1", "a1.png"), picture("b2", "b2.jpg")]),
                ..NotePatch::for_note(&board.id)
            })
            .expect("pictures");
        store.set_pin("2468").expect("pin");
        store
            .update_note(NotePatch {
                locked: Some(true),
                ..NotePatch::for_note(&bank.id)
            })
            .expect("lock");
        store
            .create_reminder(
                &plain.id,
                ReminderDraft {
                    kind: ReminderKind::Clock,
                    fire_at: NOW + 3_600_000,
                    rrule: None,
                    alert: None,
                },
            )
            .expect("reminder");
        Setup {
            _dir: dir,
            data,
            images,
            folder,
            store,
        }
    }

    fn backup(s: &Setup, kind: BackupKind, last: Option<&str>, now: i64) -> BackupOutcome {
        write_backup(
            &s.data.join("pinlo.db"),
            &s.images,
            &s.folder,
            &s.data,
            kind,
            last,
            now,
        )
        .expect("backup")
    }

    fn written(outcome: BackupOutcome) -> (PathBuf, Manifest, String) {
        match outcome {
            BackupOutcome::Written {
                path,
                manifest,
                fingerprint,
                ..
            } => (path, manifest, fingerprint),
            BackupOutcome::Unchanged => panic!("expected a backup"),
        }
    }

    fn names(folder: &Path) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(folder)
            .expect("folder")
            .map(|e| e.expect("entry").file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    /// The whole database and every picture, while the app's own connection
    /// is still open; the manifest says what is inside and the copy reads back.
    #[test]
    fn a_backup_holds_the_database_the_pictures_and_a_manifest() {
        let s = setup();
        let (path, manifest, _) = written(backup(&s, BackupKind::Manual, None, NOW));

        assert!(path
            .file_name()
            .unwrap()
            .to_string_lossy()
            .starts_with("Pinlo-manual-"));
        assert_eq!(
            (manifest.notes, manifest.tags, manifest.reminders),
            (3, 0, 1)
        );
        assert_eq!(manifest.pictures, vec!["a1.png", "b2.jpg"]);
        assert!(manifest.missing_pictures.is_empty());
        assert!(manifest.has_pin);
        assert_eq!(read_manifest(&path).expect("manifest"), manifest);

        let mut archive = ZipArchive::new(File::open(&path).expect("open")).expect("zip");
        let entries: Vec<String> = archive
            .file_names()
            .map(|name| name.expect("name").into_owned())
            .collect();
        for want in [MANIFEST, DATABASE, "pictures/a1.png", "pictures/b2.jpg"] {
            assert!(entries.contains(&want.to_string()), "{want} in {entries:?}");
        }
        assert_eq!(
            archive
                .by_name("pictures/a1.png")
                .expect("png")
                .compression(),
            CompressionMethod::Deflated
        );
        assert_eq!(
            archive
                .by_name("pictures/b2.jpg")
                .expect("jpg")
                .compression(),
            CompressionMethod::Stored
        );

        let out = s.data.join("restored.db");
        io::copy(
            &mut archive.by_name(DATABASE).expect("db"),
            &mut File::create(&out).expect("out"),
        )
        .expect("copy");
        let copy = SqliteStore::open(&out).expect("the copy opens");
        assert_eq!(copy.list_syncable_notes().expect("notes").len(), 3);
        assert!(
            copy.check_pin("2468").expect("pin"),
            "the PIN comes with it"
        );
        assert_eq!(
            names(&s.folder).len(),
            1,
            "no .partial left: {:?}",
            names(&s.folder)
        );
    }

    /// An automatic backup with nothing changed is skipped; one after a change
    /// is made; Back up now is never skipped.
    #[test]
    fn an_unchanged_automatic_backup_is_skipped() {
        let s = setup();
        let (_, _, first) = written(backup(&s, BackupKind::Auto, None, NOW));
        assert_eq!(
            backup(&s, BackupKind::Auto, Some(&first), NOW + 60_000),
            BackupOutcome::Unchanged
        );
        written(backup(&s, BackupKind::Manual, Some(&first), NOW + 120_000));

        s.store
            .create_note(NoteDraft::simple("New", "y"))
            .expect("change");
        let (_, _, second) = written(backup(&s, BackupKind::Auto, Some(&first), NOW + 180_000));
        assert_ne!(second, first);
    }

    /// A picture whose file is gone doesn't stop the backup; it is named.
    #[test]
    fn a_missing_picture_is_listed_and_the_backup_still_finishes() {
        let s = setup();
        fs::remove_file(s.images.join("b2.jpg")).expect("lose it");
        let (_, manifest, _) = written(backup(&s, BackupKind::Manual, None, NOW));
        assert_eq!(manifest.pictures, vec!["a1.png"]);
        assert_eq!(manifest.missing_pictures, vec!["b2.jpg"]);
    }

    /// Two backups in the same minute don't overwrite each other.
    #[test]
    fn two_backups_in_one_minute_keep_both() {
        let s = setup();
        written(backup(&s, BackupKind::Manual, None, NOW));
        written(backup(&s, BackupKind::Manual, None, NOW));
        assert_eq!(names(&s.folder).len(), 2, "{:?}", names(&s.folder));
    }

    /// A damaged file is caught before it can count as a backup.
    #[test]
    fn a_damaged_zip_fails_its_check() {
        let s = setup();
        let (path, _, _) = written(backup(&s, BackupKind::Manual, None, NOW));
        let mut bytes = fs::read(&path).expect("read");
        let middle = bytes.len() / 2;
        bytes[middle] ^= 0xff;
        fs::write(&path, &bytes).expect("damage");
        assert!(check_zip(&path).is_err());
        fs::write(&path, &bytes[..bytes.len() / 3]).expect("cut it off");
        assert!(check_zip(&path).is_err());
    }

    /// Pruning keeps the newest 7 automatic backups within the size cap and
    /// never fewer than 2, the newest 2 safety copies, every manual backup,
    /// and every file that isn't Pinlo's own. Leftover `.partial` files go.
    #[test]
    fn pruning_touches_only_pinlos_old_automatic_backups() {
        let dir = tempfile::tempdir().expect("tempdir");
        let folder = dir.path();
        let make = |name: &str, bytes: usize| {
            fs::write(folder.join(name), vec![0u8; bytes]).expect("file")
        };
        for day in 1..=9 {
            fake_backup(
                &folder.join(format!("Pinlo-auto-2026-11-0{day}-0900.{EXTENSION}")),
                Some("device-a"),
            );
        }
        for day in 1..=3 {
            fake_backup(
                &folder.join(format!(
                    "Pinlo-before-restore-2026-11-0{day}-0900.{EXTENSION}"
                )),
                Some("device-a"),
            );
        }
        make(&format!("Pinlo-manual-2026-10-01-0900.{EXTENSION}"), 10);
        make(
            &format!("Pinlo-auto-2026-11-09-1000.{EXTENSION}.partial"),
            10,
        );
        make("holiday.jpg", 10);
        make(&format!("someone-elses.{EXTENSION}"), 10);

        assert_eq!(prune(folder, "device-a").expect("prune"), 2 + 1 + 1);
        let left = names(folder);
        assert_eq!(
            left.iter().filter(|n| n.starts_with("Pinlo-auto-")).count(),
            7
        );
        assert!(left.contains(&format!("Pinlo-auto-2026-11-09-0900.{EXTENSION}")));
        assert!(!left.contains(&format!("Pinlo-auto-2026-11-01-0900.{EXTENSION}")));
        assert_eq!(
            left.iter()
                .filter(|n| n.starts_with("Pinlo-before-restore-"))
                .count(),
            2
        );
        for kept in [
            format!("Pinlo-manual-2026-10-01-0900.{EXTENSION}"),
            "holiday.jpg".into(),
            format!("someone-elses.{EXTENSION}"),
        ] {
            assert!(left.contains(&kept), "{kept}");
        }
        assert!(!left.iter().any(|n| n.ends_with(".partial")));
    }

    /// Found on 2026-11-12: every copy of Pinlo on a computer backs
    /// up into the same folder, test builds too, so one copy's pruning was
    /// deleting another's backups. Now each prunes only the backups made from
    /// its own notes, and never one from before the device was recorded.
    #[test]
    fn pruning_leaves_other_copies_backups_alone() {
        let dir = tempfile::tempdir().expect("tempdir");
        let folder = dir.path();
        for day in 1..=9 {
            fake_backup(
                &folder.join(format!("Pinlo-auto-2026-11-0{day}-0900.{EXTENSION}")),
                Some("real-pinlo"),
            );
            fake_backup(
                &folder.join(format!("Pinlo-auto-2026-11-0{day}-1000.{EXTENSION}")),
                Some("test-build"),
            );
            fake_backup(
                &folder.join(format!("Pinlo-auto-2026-10-0{day}-0900.{EXTENSION}")),
                None,
            );
        }
        fake_backup(
            &folder.join(format!("Pinlo-before-restore-2026-11-01-0900.{EXTENSION}")),
            Some("real-pinlo"),
        );
        fake_backup(
            &folder.join(format!("Pinlo-before-restore-2026-11-02-0900.{EXTENSION}")),
            Some("real-pinlo"),
        );
        fake_backup(
            &folder.join(format!("Pinlo-before-restore-2026-11-03-0900.{EXTENSION}")),
            Some("real-pinlo"),
        );

        assert_eq!(prune(folder, "test-build").expect("prune"), 2);
        let left = names(folder);
        let count = |part: &str| left.iter().filter(|n| n.contains(part)).count();
        assert_eq!(
            count("-0900."),
            9 + 9 + 3,
            "the real copy's and old ones all stay"
        );
        assert_eq!(count("-1000."), 7, "the test build's own pruned to 7");
    }

    /// A backup records the device id of the notes it was made from.
    #[test]
    fn a_backup_records_its_device() {
        let s = setup();
        let (path, manifest, _) = written(backup(&s, BackupKind::Auto, None, NOW));
        assert_eq!(manifest.device_id.as_deref(), Some(s.store.device_id()));
        assert_eq!(read_manifest(&path).expect("manifest"), manifest);
    }

    /// A backup holding only its manifest, as [`prune`] reads it.
    fn fake_backup(path: &Path, device: Option<&str>) {
        let manifest = Manifest {
            format: FORMAT,
            app_version: "test".into(),
            schema_version: 1,
            created_at: 0,
            notes: 0,
            tags: 0,
            reminders: 0,
            pictures: Vec::new(),
            missing_pictures: Vec::new(),
            has_pin: false,
            database_bytes: 0,
            device_id: device.map(str::to_string),
        };
        let mut zip = ZipWriter::new(File::create(path).expect("create"));
        zip.start_file(MANIFEST, SimpleFileOptions::default())
            .expect("manifest entry");
        zip.write_all(serde_json::to_string(&manifest).expect("json").as_bytes())
            .expect("manifest");
        zip.finish().expect("finish");
    }

    /// Past the size cap fewer than 7 are kept, but never fewer than 2.
    #[test]
    fn the_size_cap_never_leaves_fewer_than_two() {
        let half = KEEP_AUTO_BYTES / 2 + 1;
        assert_eq!(
            keep_auto(&[half, half, half, half]),
            vec![true, true, false, false]
        );
        assert_eq!(
            keep_auto(&[10; 9]),
            [vec![true; 7], vec![false; 2]].concat()
        );
        let big = KEEP_AUTO_BYTES - 100;
        assert_eq!(
            keep_auto(&[big, 50, 60, 40]),
            vec![true, true, false, true],
            "a small one still fits"
        );
    }
    // -- restore ------------------------------------------------------------

    /// A copy of a backup with its manifest changed by `edit` and `extra`
    /// entries added: what a forged or newer backup looks like.
    fn forged(from: &Path, to: &Path, edit: impl Fn(&mut Manifest), extra: &[(&str, &[u8])]) {
        let mut source = ZipArchive::new(File::open(from).expect("open")).expect("zip");
        let mut manifest = read_manifest(from).expect("manifest");
        edit(&mut manifest);
        let mut zip = ZipWriter::new(File::create(to).expect("create"));
        let options = SimpleFileOptions::default();
        zip.start_file(MANIFEST, options).expect("manifest");
        zip.write_all(&serde_json::to_vec(&manifest).expect("json"))
            .expect("write");
        for i in 0..source.len() {
            let mut entry = source.by_index(i).expect("entry");
            let name = entry.name().expect("name").into_owned();
            if name == MANIFEST {
                continue;
            }
            zip.start_file(name, options).expect("start");
            io::copy(&mut entry, &mut zip).expect("copy");
        }
        for (name, bytes) in extra {
            zip.start_file(*name, options).expect("extra");
            zip.write_all(bytes).expect("write");
        }
        zip.finish().expect("finish");
    }

    /// A store on disk to restore over: one note, called "Today", no PIN.
    fn other_data(dir: &Path) -> PathBuf {
        let data = dir.join("other");
        fs::create_dir_all(data.join(IMAGES_DIR)).expect("images");
        let store = SqliteStore::open(data.join(DATABASE_FILE)).expect("store");
        store
            .create_note(NoteDraft::simple("Today", "z"))
            .expect("note");
        store
            .set_setting(settings::SYNC_FOLDER, "D:\\Dropbox\\Pinlo")
            .expect("sync");
        data
    }

    /// Back up, then restore over another device's notes: everything comes
    /// back (notes, the reminder, pictures, the PIN and the lock), under a new
    /// device id and with folder sync off; nothing is left over.
    #[test]
    fn a_backup_restores_whole_at_the_next_start() {
        let s = setup();
        let before_device = s.store.device_id().to_string();
        let (path, manifest, _) = written(backup(&s, BackupKind::Manual, None, NOW));
        let data = other_data(s._dir.path());

        assert_eq!(apply_pending(&data).expect("nothing waiting"), None);
        let staged = stage(&path, &data).expect("stage");
        assert_eq!(staged, manifest);
        assert!(restore_pending(&data));
        assert_eq!(
            SqliteStore::open(data.join(DATABASE_FILE))
                .expect("still the old notes")
                .list_syncable_notes()
                .expect("notes")
                .len(),
            1,
            "staging changes nothing"
        );

        assert_eq!(apply_pending(&data).expect("apply"), Some(manifest));
        let store = SqliteStore::open(data.join(DATABASE_FILE)).expect("open");
        let notes = store.list_syncable_notes().expect("notes");
        assert_eq!(notes.len(), 3);
        assert!(notes.iter().any(|n| n.title == "Bank" && n.locked));
        assert!(store.check_pin("2468").expect("pin"));
        assert_eq!(
            store.list_upcoming_reminders(10).expect("reminders").len(),
            1
        );
        assert!(data.join(IMAGES_DIR).join("a1.png").is_file());
        assert!(data.join(IMAGES_DIR).join("b2.jpg").is_file());
        assert_ne!(store.device_id(), before_device, "a new device id");
        assert_eq!(
            store.get_setting(settings::SYNC_FOLDER).expect("sync"),
            Some(String::new()),
            "folder sync off"
        );
        assert!(!data.join(PENDING_DIR).exists() && !data.join(OLD_DIR).exists());
    }

    /// A backup from a newer Pinlo, an unexpected file, a name that would
    /// land outside the folder, a damaged byte: each refused, nothing staged.
    #[test]
    fn a_backup_is_refused_before_anything_changes() {
        let s = setup();
        let (path, _, _) = written(backup(&s, BackupKind::Manual, None, NOW));
        let data = other_data(s._dir.path());
        let dir = s._dir.path();

        let newer_format = dir.join("newer-format.pinlobackup");
        forged(&path, &newer_format, |m| m.format = FORMAT + 1, &[]);
        let newer_schema = dir.join("newer-schema.pinlobackup");
        forged(&path, &newer_schema, |m| m.schema_version += 1, &[]);
        let unexpected = dir.join("unexpected.pinlobackup");
        forged(&path, &unexpected, |_| {}, &[("run-me.exe", b"MZ")]);
        let escaping = dir.join("escaping.pinlobackup");
        forged(
            &path,
            &escaping,
            |m| m.pictures.push("x1.png".into()),
            &[("pictures/../../x1.png", b"x")],
        );
        let damaged = dir.join("damaged.pinlobackup");
        let mut bytes = fs::read(&path).expect("read");
        let at = bytes.len() / 2;
        bytes[at] ^= 0xff;
        fs::write(&damaged, &bytes).expect("damage");

        for (file, says) in [
            (&newer_format, "newer Pinlo"),
            (&newer_schema, "newer Pinlo"),
            (&unexpected, "doesn't expect"),
            (&escaping, "doesn't expect"),
            (&damaged, "damaged"),
        ] {
            let error = stage(file, &data).expect_err("refused").to_string();
            assert!(error.contains(says), "{file:?}: {error}");
            assert!(!data.join(PENDING_DIR).exists(), "{file:?} staged nothing");
        }
    }

    /// A manifest whose counts don't match the database is a damaged backup.
    #[test]
    fn counts_that_dont_match_are_refused() {
        let s = setup();
        let (path, _, _) = written(backup(&s, BackupKind::Manual, None, NOW));
        let data = other_data(s._dir.path());
        let lying = s._dir.path().join("lying.pinlobackup");
        forged(&path, &lying, |m| m.notes += 1, &[]);
        assert!(stage(&lying, &data).is_err());
        assert!(!data.join(PENDING_DIR).exists());
    }

    /// A swap cut off half way (the old notes moved aside, the new ones not
    /// yet in) is finished by the next start.
    #[test]
    fn a_swap_cut_off_half_way_is_finished_next_start() {
        let s = setup();
        let (path, _, _) = written(backup(&s, BackupKind::Manual, None, NOW));
        let data = other_data(s._dir.path());
        stage(&path, &data).expect("stage");
        fs::create_dir_all(data.join(OLD_DIR)).expect("old");
        for name in database_files() {
            move_once(&data.join(&name), &data.join(OLD_DIR).join(&name)).expect("move");
        }
        assert!(!data.join(DATABASE_FILE).exists());

        assert!(apply_pending(&data).expect("finish").is_some());
        let store = SqliteStore::open(data.join(DATABASE_FILE)).expect("open");
        assert_eq!(store.list_syncable_notes().expect("notes").len(), 3);
    }

    /// A staged database that won't open puts the old notes back.
    #[test]
    fn a_restore_that_wont_open_leaves_the_notes_as_they_were() {
        let s = setup();
        let (path, _, _) = written(backup(&s, BackupKind::Manual, None, NOW));
        let data = other_data(s._dir.path());
        stage(&path, &data).expect("stage");
        fs::write(
            data.join(PENDING_DIR).join(DATABASE_FILE),
            b"not a database at all",
        )
        .expect("spoil it");

        let error = apply_pending(&data).expect_err("rolled back").to_string();
        assert!(error.contains("left as they were"), "{error}");
        let store = SqliteStore::open(data.join(DATABASE_FILE)).expect("the old notes open");
        let notes = store.list_syncable_notes().expect("notes");
        assert_eq!(notes.len(), 1);
        assert_eq!(notes[0].title, "Today");
        assert!(!data.join(PENDING_DIR).exists() && !data.join(OLD_DIR).exists());
    }

    /// A finished restore's leftover old notes are removed at the next start.
    #[test]
    fn leftovers_of_a_finished_restore_are_removed() {
        let dir = tempfile::tempdir().expect("tempdir");
        fs::create_dir_all(dir.path().join(OLD_DIR)).expect("old");
        fs::create_dir_all(dir.path().join(PENDING_DIR)).expect("unfinished stage");
        assert_eq!(apply_pending(dir.path()).expect("tidy"), None);
        assert!(!dir.path().join(OLD_DIR).exists());
        assert!(!dir.path().join(PENDING_DIR).exists());
    }

    /// Before an update changes the database's format, a copy of it as it was;
    /// none when it is already current; the newest two kept.
    #[test]
    fn a_database_about_to_be_upgraded_is_copied_first() {
        let dir = tempfile::tempdir().expect("tempdir");
        let db = dir.path().join(DATABASE_FILE);
        let copies = dir.path().join("before-update");
        drop(SqliteStore::open(&db).expect("store"));
        assert_eq!(
            copy_before_upgrade(&db, &copies, NOW).expect("current"),
            None
        );

        Connection::open(&db)
            .expect("open")
            .pragma_update(None, "user_version", 3)
            .expect("older");
        for i in 0..3 {
            let copy = copy_before_upgrade(&db, &copies, NOW + i)
                .expect("copy")
                .expect("made");
            assert!(copy.is_file());
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        assert_eq!(names(&copies).len(), KEEP_BEFORE_UPDATE);
        assert!(names(&copies).contains(&format!("pinlo-v3-{}.db", NOW + 2)));
    }
}
