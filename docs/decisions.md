# Design decisions the code cites

Comments in the source cite these by number. "M0" to "M7", "F1.x" and the like are stages of development before the
first release.

| Number | Decision |
|---|---|
| ADR 0001 | The notes on the desktop are drawn natively (Win32, Rust), not by a web view. A web view costs about 240 MB even when idle, and this is what runs all day. |
| ADR 0002 | The Drawer is drawn natively too, by the same code and on the same thread. |
| ADR 0003 | Repeating reminders use the `rrule` crate, kept in `core/src/recurrence.rs`. No time zone is stored: a rule is read in the computer's own. |
| ADR 0004 | The PIN hides a note on screen; it is **not encryption**, and a forgotten PIN can't be recovered. PDF export uses the `genpdf` crate. |
| ADR 0005 | `NoteStore` stays synchronous. In a browser it is a cache in memory, written to IndexedDB in the background. On WebAssembly, `getrandom`, `uuid` and `chrono` each need their own browser feature turned on. |
| ADR 0006 | Focus mode is one short-lived web view per screen, destroyed on the way out. It is opened by the user, so it doesn't reopen ADR 0001. |
| ADR 0012 | The native surfaces share the app's look: its typefaces, its colours, light and dark. |
| ADR 0016 | `updated_at` means "last edited". Pinning or moving a note doesn't change it, and settings that belong to one device are never synced. |
| ADR 0020 | Pinlo builds its own reminder notification (Snooze, Dismiss, click to open). Alarms play their sound from Pinlo; a notification alone is silent. |
| ADR 0022 | Backup, Export and Sync are three separate things: never lose anything, use a note in another app, and the same notes on two computers. |
