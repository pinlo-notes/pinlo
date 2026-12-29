//! Windows playback through `winmm` — see the module doc comment on why no
//! audio crate.
//!
//! Every call runs on one small worker thread, started the first time a
//! sound plays: MCI devices belong to the thread that opened them, so the
//! thread that opens a file must be the one that closes it. Between sounds
//! that thread is parked on its channel and costs nothing.

use std::path::Path;
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::{Mutex, OnceLock};
use std::thread;
use std::time::Duration;

use windows::core::{HSTRING, PCWSTR};
use windows::Win32::Foundation::{HMODULE, HWND};
use windows::Win32::Media::Audio::{
    PlaySoundW, SND_ASYNC, SND_FILENAME, SND_FLAGS, SND_LOOP, SND_MEMORY, SND_NODEFAULT,
};
use windows::Win32::Media::Multimedia::mciSendStringW;
use windows::Win32::System::Com::{CoInitializeEx, COINIT_APARTMENTTHREADED};

use super::synth::{phrase, wav_bytes};
use super::Sound;

/// The MCI alias a user's file is opened under.
const ALIAS: &str = "pinlo_sound";

enum Command {
    Play(Sound, bool, Sender<Result<(), String>>),
    Stop,
}

static WORKER: OnceLock<Mutex<Option<Sender<Command>>>> = OnceLock::new();

fn send(command: Command) -> bool {
    let slot = WORKER.get_or_init(|| {
        let (tx, rx) = channel();
        let started = thread::Builder::new()
            .name("pinlo-sound".into())
            .spawn(move || run(rx))
            .is_ok();
        Mutex::new(started.then_some(tx))
    });
    let guard = slot.lock().unwrap_or_else(|e| e.into_inner());
    guard.as_ref().is_some_and(|tx| tx.send(command).is_ok())
}

pub fn play(sound: &Sound, looping: bool) -> Result<(), String> {
    let (reply, answer) = channel();
    if !send(Command::Play(sound.clone(), looping, reply)) {
        return Err("the sound thread is not running".into());
    }
    answer
        .recv_timeout(Duration::from_secs(5))
        .unwrap_or_else(|_| Err("the sound did not start in time".into()))
}

pub fn stop() {
    let _ = send(Command::Stop);
}

#[derive(Default)]
struct State {
    /// The in-memory WAV `PlaySoundW` is reading from. It has to outlive the
    /// asynchronous play, so it lives here until the sound is stopped.
    buffer: Option<Vec<u8>>,
    mci_open: bool,
}

fn run(commands: Receiver<Command>) {
    // MCI's mpegvideo device is DirectShow underneath, which needs COM on
    // the thread that drives it.
    // SAFETY: called once, first thing on this thread, before any COM use.
    let _ = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
    let mut state = State::default();
    for command in commands {
        match command {
            Command::Play(sound, looping, reply) => {
                let result = start(&mut state, &sound, looping);
                let _ = reply.send(result);
            }
            Command::Stop => silence(&mut state),
        }
    }
}

fn silence(state: &mut State) {
    // SAFETY: a null sound name with no flags is PlaySound's documented way
    // to stop whatever it is playing; it touches no buffer of ours.
    unsafe {
        let _ = PlaySoundW(PCWSTR::null(), HMODULE::default(), SND_FLAGS(0));
    }
    if state.mci_open {
        let _ = mci(&format!("close {ALIAS}"));
        state.mci_open = false;
    }
    state.buffer = None;
}

fn start(state: &mut State, sound: &Sound, looping: bool) -> Result<(), String> {
    silence(state);
    let repeat = if looping { SND_LOOP } else { SND_FLAGS(0) };
    match sound {
        Sound::Voice(voice) => {
            let wav = wav_bytes(&phrase(*voice));
            // SAFETY: with SND_MEMORY the "name" is a pointer to a complete
            // WAV image. `wav` is moved into `state.buffer` below without
            // reallocating, and is only dropped after `silence` has stopped
            // the play, so the memory outlives every read PlaySound makes.
            let ok = unsafe {
                PlaySoundW(
                    PCWSTR(wav.as_ptr().cast()),
                    HMODULE::default(),
                    SND_MEMORY | SND_ASYNC | SND_NODEFAULT | repeat,
                )
            };
            state.buffer = Some(wav);
            ok.ok()
                .map_err(|e| format!("could not play the sound: {e}"))
        }
        Sound::File(path) => play_file(state, path, looping, repeat),
    }
}

fn play_file(
    state: &mut State,
    path: &Path,
    looping: bool,
    repeat: SND_FLAGS,
) -> Result<(), String> {
    if !path.is_file() {
        return Err(format!("{} is not a file", path.display()));
    }
    let is_wav = path
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("wav"));
    if is_wav {
        let name = HSTRING::from(path.as_os_str());
        // SAFETY: SND_FILENAME takes a null-terminated path; `name` lives
        // across the call and PlaySound copies what it needs.
        let ok = unsafe {
            PlaySoundW(
                &name,
                HMODULE::default(),
                SND_FILENAME | SND_ASYNC | SND_NODEFAULT | repeat,
            )
        };
        return ok
            .ok()
            .map_err(|e| format!("could not play {}: {e}", path.display()));
    }

    // Anything else goes to DirectShow's MCI device, which reads whatever
    // codecs Windows has (mp3, wma, m4a, …).
    let quoted = path
        .display()
        .to_string()
        .replace('"', "")
        .replace('/', "\\");
    mci(&format!("open \"{quoted}\" type mpegvideo alias {ALIAS}"))?;
    state.mci_open = true;
    let played = if looping {
        mci(&format!("play {ALIAS} repeat")).or_else(|_| mci(&format!("play {ALIAS}")))
    } else {
        mci(&format!("play {ALIAS}"))
    };
    if played.is_err() {
        silence(state);
    }
    played
}

fn mci(command: &str) -> Result<(), String> {
    let text = HSTRING::from(command);
    // SAFETY: a null-terminated command string, no return buffer, no window.
    let code = unsafe { mciSendStringW(&text, None, HWND::default()) };
    if code == 0 {
        Ok(())
    } else {
        Err(format!("MCI error {code} on \"{command}\""))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sound::Voice;

    /// Real playback, so ignored by default: it makes a noise. Run with
    /// `cargo test -p pinlo-platform plays_through_winmm -- --ignored`.
    #[test]
    #[ignore]
    fn plays_through_winmm() {
        for voice in Voice::ALL {
            play(&Sound::Voice(voice), false).expect("a generated voice plays");
            thread::sleep(Duration::from_millis(300));
        }
        play(&Sound::Voice(Voice::Chime), true).expect("a voice loops");
        thread::sleep(Duration::from_millis(300));
        let wav = std::path::PathBuf::from(r"C:\Windows\Media\chimes.wav");
        if wav.is_file() {
            play(&Sound::File(wav), true).expect("a .wav file plays");
            thread::sleep(Duration::from_millis(300));
        }
        // A non-WAV file goes through MCI. Point PINLO_MCI_TEST at one (any
        // audio file Windows can decode) to exercise that path too.
        if let Some(other) = std::env::var_os("PINLO_MCI_TEST") {
            play(&Sound::File(other.into()), true).expect("an MCI file plays");
            thread::sleep(Duration::from_millis(600));
        }
        assert!(play(&Sound::File(r"C:\no\such.mp3".into()), false).is_err());
        stop();
        thread::sleep(Duration::from_millis(100));
    }
}
