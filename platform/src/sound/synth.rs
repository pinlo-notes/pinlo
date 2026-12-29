//! The four reminder voices, generated ("sounds are generated in
//! code, not shipped as audio files").
//!
//! Each voice is one *phrase* — the sound and the silence after it — which
//! is what loops while an alarm rings. Everything is plain arithmetic on
//! `f64`, deterministic, with no state between calls, so the web build can
//! run the very same recipe in Web Audio (`ui/src/lib/voices.ts`) and both
//! tests pin the same fingerprint for each voice: the same four voices on
//! the desktop and the web, provably rather than by ear.
//!
//! 22,050 Hz mono: the highest partial any voice uses is under 5 kHz, and a
//! phrase is then ~100 KB as 16-bit PCM, built only while a sound plays.

use std::f64::consts::PI;

pub const SAMPLE_RATE: u32 = 22_050;

/// Loudest sample of a phrase. Well short of full scale: an alarm that
/// startles is a bug, not a feature.
const PEAK: f64 = 0.7;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Voice {
    /// Two bright struck notes, high then lower — the default.
    Chime,
    /// One deep, ringing strike with a bell's uneven overtones.
    Bell,
    /// Three soft notes climbing, each a little louder.
    SoftRise,
    /// A run of quick chirps, a falling call, and a trill.
    Birdsong,
}

impl Voice {
    pub const ALL: [Voice; 4] = [Voice::Chime, Voice::Bell, Voice::SoftRise, Voice::Birdsong];

    /// The name `Reminder::sound` stores.
    pub fn as_str(&self) -> &'static str {
        match self {
            Voice::Chime => "chime",
            Voice::Bell => "bell",
            Voice::SoftRise => "soft_rise",
            Voice::Birdsong => "birdsong",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        Voice::ALL.into_iter().find(|v| v.as_str() == s)
    }

    /// How long one phrase lasts, silence included, in seconds.
    pub fn phrase_seconds(&self) -> f64 {
        match self {
            Voice::Chime => 2.2,
            Voice::Bell => 2.6,
            Voice::SoftRise => 3.0,
            Voice::Birdsong => 2.4,
        }
    }
}

/// `(ratio to the struck note, amplitude, decay time constant in seconds)`.
type Partial = (f64, f64, f64);

/// Adds a struck, decaying tone to `out` starting at `start` seconds.
fn strike(out: &mut [f64], start: f64, freq: f64, amp: f64, partials: &[Partial]) {
    let rate = f64::from(SAMPLE_RATE);
    let first = (start * rate) as usize;
    let attack = 0.004;
    for (i, sample) in out.iter_mut().enumerate().skip(first) {
        let t = (i - first) as f64 / rate;
        let rise = (t / attack).min(1.0);
        let mut v = 0.0;
        for &(ratio, a, decay) in partials {
            v += a * (2.0 * PI * freq * ratio * t).sin() * (-t / decay).exp();
        }
        *sample += amp * rise * v;
    }
}

/// Adds a soft sung note: slow attack, gentle decay, a touch of second harmonic.
fn hum(out: &mut [f64], start: f64, freq: f64, amp: f64) {
    let rate = f64::from(SAMPLE_RATE);
    let first = (start * rate) as usize;
    let attack = 0.12;
    for (i, sample) in out.iter_mut().enumerate().skip(first) {
        let t = (i - first) as f64 / rate;
        let rise = if t < attack {
            (PI * t / (2.0 * attack)).sin()
        } else {
            1.0
        };
        let fall = (-t / 0.9).exp();
        let v = (2.0 * PI * freq * t).sin() + 0.25 * (4.0 * PI * freq * t).sin();
        *sample += amp * rise * fall * v;
    }
}

/// Adds a chirp sweeping `from` -> `to` Hz over `dur` seconds.
fn chirp(out: &mut [f64], start: f64, from: f64, to: f64, dur: f64, amp: f64) {
    let rate = f64::from(SAMPLE_RATE);
    let first = (start * rate) as usize;
    let count = (dur * rate) as usize;
    let mut phase = 0.0;
    for (n, sample) in out.iter_mut().skip(first).take(count).enumerate() {
        let u = n as f64 / count as f64;
        let freq = from + (to - from) * u;
        phase += 2.0 * PI * freq / rate;
        let env = (PI * u).sin().powi(2);
        *sample += amp * env * (phase.sin() + 0.1 * (2.0 * phase).sin());
    }
}

/// One phrase of `voice`, as samples in [-1, 1], peak-normalised to [`PEAK`].
pub fn phrase(voice: Voice) -> Vec<f64> {
    let len = (voice.phrase_seconds() * f64::from(SAMPLE_RATE)) as usize;
    let mut out = vec![0.0; len];
    match voice {
        Voice::Chime => {
            let partials: &[Partial] = &[(1.0, 1.0, 0.55), (2.0, 0.35, 0.25), (3.01, 0.12, 0.12)];
            strike(&mut out, 0.0, 1318.51, 0.5, partials);
            strike(&mut out, 0.22, 1046.5, 0.5, partials);
        }
        Voice::Bell => {
            let partials: &[Partial] = &[
                (0.5, 0.35, 1.6),
                (1.0, 1.0, 1.2),
                (1.19, 0.45, 0.9),
                (1.5, 0.3, 0.7),
                (2.0, 0.35, 0.6),
                (2.74, 0.2, 0.35),
                (3.76, 0.12, 0.25),
            ];
            strike(&mut out, 0.0, 392.0, 0.45, partials);
        }
        Voice::SoftRise => {
            hum(&mut out, 0.0, 523.25, 0.35);
            hum(&mut out, 0.42, 659.26, 0.45);
            hum(&mut out, 0.84, 783.99, 0.55);
        }
        Voice::Birdsong => {
            for &(start, from, to, dur) in &[
                (0.00, 2600.0, 4100.0, 0.07),
                (0.10, 2800.0, 4300.0, 0.07),
                (0.20, 3000.0, 4500.0, 0.06),
                (0.55, 4200.0, 2700.0, 0.12),
                (0.75, 3200.0, 3900.0, 0.05),
                (0.83, 3200.0, 3900.0, 0.05),
                (0.91, 3200.0, 3900.0, 0.05),
            ] {
                chirp(&mut out, start, from, to, dur, 0.45);
            }
        }
    }
    let peak = out.iter().fold(0.0_f64, |m, v| m.max(v.abs()));
    if peak > 0.0 {
        let scale = PEAK / peak;
        for v in &mut out {
            *v *= scale;
        }
    }
    // The last few milliseconds fade out, so a loop never clicks at the seam.
    let fade = (0.01 * f64::from(SAMPLE_RATE)) as usize;
    let n = out.len();
    for k in 0..fade.min(n) {
        out[n - 1 - k] *= k as f64 / fade as f64;
    }
    out
}

/// A playable RIFF/WAVE file: 16-bit PCM, mono, [`SAMPLE_RATE`].
pub fn wav_bytes(samples: &[f64]) -> Vec<u8> {
    let data_len = (samples.len() * 2) as u32;
    let mut out = Vec::with_capacity(44 + data_len as usize);
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&(36 + data_len).to_le_bytes());
    out.extend_from_slice(b"WAVEfmt ");
    out.extend_from_slice(&16u32.to_le_bytes()); // fmt chunk size
    out.extend_from_slice(&1u16.to_le_bytes()); // PCM
    out.extend_from_slice(&1u16.to_le_bytes()); // mono
    out.extend_from_slice(&SAMPLE_RATE.to_le_bytes());
    out.extend_from_slice(&(SAMPLE_RATE * 2).to_le_bytes()); // byte rate
    out.extend_from_slice(&2u16.to_le_bytes()); // block align
    out.extend_from_slice(&16u16.to_le_bytes()); // bits per sample
    out.extend_from_slice(b"data");
    out.extend_from_slice(&data_len.to_le_bytes());
    for &s in samples {
        let v = (s.clamp(-1.0, 1.0) * f64::from(i16::MAX)).round() as i16;
        out.extend_from_slice(&v.to_le_bytes());
    }
    out
}

/// A voice's fingerprint: the mean square of its phrase. The web build's
/// test pins the same four numbers (`ui/src/lib/voices.test.ts`).
pub fn energy(samples: &[f64]) -> f64 {
    samples.iter().map(|v| v * v).sum::<f64>() / samples.len() as f64
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_voice_is_a_normalised_phrase_of_its_own_length() {
        for voice in Voice::ALL {
            let p = phrase(voice);
            assert_eq!(
                p.len(),
                (voice.phrase_seconds() * f64::from(SAMPLE_RATE)) as usize
            );
            let peak = p.iter().fold(0.0_f64, |m, v| m.max(v.abs()));
            assert!((peak - PEAK).abs() < 1e-9, "{voice:?} peak {peak}");
            assert!(p.iter().all(|v| v.is_finite()));
            assert_eq!(
                *p.last().unwrap(),
                0.0,
                "{voice:?} ends silent, so loops do not click"
            );
        }
    }

    /// Zero crossings per second of sounding signal: a rough pitch.
    fn pitch(samples: &[f64]) -> f64 {
        let loud: Vec<f64> = samples.iter().copied().filter(|v| v.abs() > 0.02).collect();
        let crossings = loud
            .windows(2)
            .filter(|w| (w[0] < 0.0) != (w[1] < 0.0))
            .count();
        crossings as f64 / (loud.len() as f64 / f64::from(SAMPLE_RATE)) / 2.0
    }

    #[test]
    fn the_four_voices_are_four_different_sounds() {
        let pitches: Vec<f64> = Voice::ALL.iter().map(|v| pitch(&phrase(*v))).collect();
        for (i, a) in pitches.iter().enumerate() {
            for b in &pitches[i + 1..] {
                assert!((a - b).abs() / a.max(*b) > 0.15, "{pitches:?}");
            }
        }
    }

    /// Pinned in `ui/src/lib/voices.test.ts` too: same recipe, same numbers.
    #[test]
    fn the_fingerprints_the_web_build_matches() {
        let expected = [
            (Voice::Chime, FINGERPRINTS[0]),
            (Voice::Bell, FINGERPRINTS[1]),
            (Voice::SoftRise, FINGERPRINTS[2]),
            (Voice::Birdsong, FINGERPRINTS[3]),
        ];
        for (voice, want) in expected {
            let got = energy(&phrase(voice));
            assert!((got - want).abs() < 1e-12, "{voice:?}: {got:.17}");
        }
    }

    const FINGERPRINTS: [f64; 4] = [
        0.0175433965495317,
        0.016277561730477192,
        0.02659815208190114,
        0.017512036062547046,
    ];

    #[test]
    fn a_wav_has_a_valid_header_and_every_sample() {
        let p = phrase(Voice::Chime);
        let wav = wav_bytes(&p);
        assert_eq!(&wav[0..4], b"RIFF");
        assert_eq!(&wav[8..16], b"WAVEfmt ");
        assert_eq!(wav.len(), 44 + p.len() * 2);
    }

    #[test]
    fn names_round_trip() {
        for voice in Voice::ALL {
            assert_eq!(Voice::parse(voice.as_str()), Some(voice));
        }
        assert_eq!(Voice::parse("C:\\a.mp3"), None);
    }
}
