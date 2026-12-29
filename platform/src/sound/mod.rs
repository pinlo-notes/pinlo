//! Reminder sounds: the four generated voices, and playing them — or
//! the user's own file — from the app core, so an alarm sounds whether or not
//! any window is open.
//!
//! **No audio dependency.** Playback is Windows' own `winmm`, through the
//! `windows` crate this crate already uses: a generated
//! voice is handed to `PlaySoundW` as an in-memory WAV, a `.wav` file by
//! name, and anything else (mp3, wma, m4a…) to MCI's DirectShow device. The
//! sound device is only opened while something plays and the buffer is
//! dropped when it stops, so a Pinlo that is not ringing carries none of
//! it. Other platforms get a silent stub until their ports.

pub mod synth;

#[cfg(windows)]
mod windows;

use std::path::PathBuf;

pub use synth::Voice;

/// What to play: one of the voices, or a file of the user's.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Sound {
    Voice(Voice),
    File(PathBuf),
}

impl Sound {
    /// From `Reminder::sound`: a voice's name, a file path, or else Chime —
    /// a reminder always has a sound (older examples stored "none").
    pub fn from_setting(value: &str) -> Self {
        if let Some(voice) = Voice::parse(value) {
            return Sound::Voice(voice);
        }
        if value.contains(['\\', '/']) {
            return Sound::File(PathBuf::from(value));
        }
        Sound::Voice(Voice::Chime)
    }
}

/// Starts `sound`, replacing whatever was playing. `looping` repeats it
/// (an alarm ringing); otherwise it plays once (a preview).
pub fn play(sound: &Sound, looping: bool) -> Result<(), String> {
    #[cfg(windows)]
    {
        windows::play(sound, looping)
    }
}

/// Stops whatever is playing and lets go of the sound device.
pub fn stop() {
    #[cfg(windows)]
    windows::stop();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_setting_is_a_voice_or_a_file() {
        assert_eq!(Sound::from_setting("bell"), Sound::Voice(Voice::Bell));
        assert_eq!(
            Sound::from_setting("C:\\Music\\wake.mp3"),
            Sound::File(PathBuf::from("C:\\Music\\wake.mp3"))
        );
        assert_eq!(
            Sound::from_setting("/home/me/wake.ogg"),
            Sound::File(PathBuf::from("/home/me/wake.ogg"))
        );
    }

    #[test]
    fn neither_a_voice_nor_a_path_is_chime() {
        // Older examples stored "none"; an empty setting is no sound chosen.
        for odd in ["none", "", "  "] {
            assert_eq!(
                Sound::from_setting(odd),
                Sound::Voice(Voice::Chime),
                "{odd:?}"
            );
        }
    }
}
