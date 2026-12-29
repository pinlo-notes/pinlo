use thiserror::Error;

pub type Result<T> = std::result::Result<T, Error>;

#[derive(Debug, Error)]
pub enum Error {
    #[error("note not found: {0}")]
    NoteNotFound(String),

    #[error("tag not found: {0}")]
    TagNotFound(String),

    #[error("reminder not found: {0}")]
    ReminderNotFound(String),

    #[error("invalid data: {0}")]
    Invalid(String),

    #[error("storage error: {0}")]
    Storage(String),

    #[error("serialization error: {0}")]
    Serde(#[from] serde_json::Error),

    /// No PIN has been set. Distinct from a wrong PIN: the caller asked to
    /// check or clear a lock that was never configured.
    #[error("no PIN is set")]
    NoPinSet,

    /// The PIN offered does not match the one on file. Deliberately not told
    /// apart from "no PIN" by the same variant — a caller that conflated the
    /// two could turn "PIN not set" into an accidental unlock.
    #[error("incorrect PIN")]
    WrongPin,

    #[error("export error: {0}")]
    Export(String),

    #[error("sync error: {0}")]
    Sync(String),

    /// The folder this device already synced with is gone (a drive
    /// unplugged, a cloud folder unshared). Not created again: an empty
    /// stand-in quietly refilled with every note is worse than saying so.
    #[error("the sync folder is missing: {0}")]
    SyncFolderMissing(String),

    /// A backup that could not be written or read.
    #[error("backup error: {0}")]
    Backup(String),

    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),
}

#[cfg(feature = "backup")]
impl From<zip::result::ZipError> for Error {
    fn from(e: zip::result::ZipError) -> Self {
        Error::Backup(e.to_string())
    }
}

#[cfg(feature = "sqlite")]
impl From<rusqlite::Error> for Error {
    fn from(e: rusqlite::Error) -> Self {
        Error::Storage(e.to_string())
    }
}
