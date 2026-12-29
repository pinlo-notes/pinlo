//! The 30-day trash purge, scheduled.
//!
//! Only the *scheduling* lives here. What "expired" means is a product rule
//! and belongs to `pinlo-core`, which owns both `TRASH_RETENTION_MS` and the
//! `purge_expired_trash` that applies it — so the web and mobile shells get
//! the same window without re-deriving it, and no shell can quietly disagree
//! about how long the trash lasts.

use std::thread;
use std::time::Duration;

use pinlo_core::NoteStore;
use tauri::{AppHandle, Emitter, Manager};

use crate::AppState;

/// How often the purge re-runs while the app stays open.
///
/// Six hours rather than twenty-four: Pinlo is an ambient app that people
/// leave running for weeks, so a daily tick would drift into "whenever it
/// happens to be that hour" and a note could outlive its window by most of a
/// day. Six hours bounds the overshoot without the query mattering — it is an
/// indexed range delete that matches nothing on almost every run.
const PURGE_INTERVAL: Duration = Duration::from_secs(6 * 60 * 60);

/// Event the UI listens for so an open Trash view stops showing notes that
/// have just been purged out from under it.
pub const PURGED_EVENT: &str = "pinlo://trash-purged";

/// Runs the purge once at startup, then every [`PURGE_INTERVAL`].
///
/// The startup run is the one that matters: a machine that was off for two
/// months has a trash full of expired notes and no timer would ever have
/// fired.
pub fn spawn(app: AppHandle) {
    thread::spawn(move || loop {
        match app.state::<AppState>().store.purge_expired_trash() {
            Ok(0) => {}
            Ok(count) => {
                println!("purged {count} expired trashed note(s)");
                let _ = app.emit(PURGED_EVENT, count);
            }
            // A failed purge is not worth taking the app down for — the notes
            // are still in the trash and the next tick tries again.
            Err(error) => eprintln!("trash purge failed: {error}"),
        }

        thread::sleep(PURGE_INTERVAL);
    });
}
