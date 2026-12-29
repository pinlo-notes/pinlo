//! The note colour palette — mirrors `ui/src/lib/colors.ts`.
//!
//! O2 puts the same six paper colours on the native overlay and drawer that
//! `PaperNote.tsx` already puts on the React surfaces, so this module is the
//! one place both `paint::note` and `paint::drawer` read them from. The test
//! below reads `colors.ts`'s own source text and checks every hex against
//! these constants, so a colour changed on one side and not the other fails
//! `cargo test` instead of silently drifting.

use crate::paint::canvas::Color;

/// One entry of the persisted note palette. `hex` is what a note stores and
/// what every surface paints it as — F1.1's paper ramp is identical in both
/// themes, so the light/dark split the `--color-paper-<token>` custom
/// property used to carry is gone and `token` is now only a name. `ink` is
/// the writing colour measured against that exact paper.
///
/// Since F1.4 the native painter reads `ink` too, through [`paper_ink`] and
/// the ink steps ([`paper_ink_at`]), so a square's initials and a peek's text
/// are the same colours the main window writes in.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PaletteColor {
    pub name: &'static str,
    pub hex: &'static str,
    pub token: &'static str,
    pub ink: &'static str,
}

/// Mirrors `NOTE_COLORS` in `ui/src/lib/colors.ts`, same order.
pub const NOTE_COLORS: &[PaletteColor] = &[
    PaletteColor {
        name: "Saffron",
        hex: "#E8C86A",
        token: "saffron",
        ink: "#2B2109",
    },
    PaletteColor {
        name: "Amber",
        hex: "#E0A878",
        token: "amber",
        ink: "#2E1D0E",
    },
    PaletteColor {
        name: "Terracotta",
        hex: "#DFA08C",
        token: "terracotta",
        ink: "#301A12",
    },
    PaletteColor {
        name: "Mauve",
        hex: "#C9A0B8",
        token: "mauve",
        ink: "#2B1A24",
    },
    PaletteColor {
        name: "Dusty Blue",
        hex: "#9FB5C4",
        token: "dusty-blue",
        ink: "#16212A",
    },
    PaletteColor {
        name: "Sage",
        hex: "#B5BE8C",
        token: "sage",
        ink: "#21260F",
    },
    PaletteColor {
        name: "Olive",
        hex: "#BDB884",
        token: "olive",
        ink: "#24220D",
    },
    PaletteColor {
        name: "Stone",
        hex: "#C3B7AC",
        token: "stone",
        ink: "#26201B",
    },
    PaletteColor {
        name: "Ink",
        hex: "#6D5B57",
        token: "ink-paper",
        ink: "#F1E1CC",
    },
];

/// Mirrors `DEFAULT_NOTE_COLOR` in `ui/src/lib/colors.ts`, which itself
/// mirrors `pinlo_core::model::DEFAULT_NOTE_COLOR`.
pub const DEFAULT_NOTE_COLOR: &str = "#E8C86A";

/// The ink steps — mirrors `INK_STEPS` in `ui/src/lib/colors.ts`.
///  Every piece of writing on paper is the paper's own ink mixed
/// back toward the paper by one of these, so a note's hierarchy has the same
/// shape on all nine papers. The `label` and `preview` steps are below AA by
/// an explicit choice (`colors.ts` records the measurements).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum InkStep {
    Title,
    Body,
    Preview,
    Label,
    Underline,
    Placeholder,
    Rule,
}

impl InkStep {
    pub const ALL: [InkStep; 7] = [
        InkStep::Title,
        InkStep::Body,
        InkStep::Preview,
        InkStep::Label,
        InkStep::Underline,
        InkStep::Placeholder,
        InkStep::Rule,
    ];

    /// The key `colors.ts` uses, for the mirror test.
    pub fn key(self) -> &'static str {
        match self {
            InkStep::Title => "title",
            InkStep::Body => "body",
            InkStep::Preview => "preview",
            InkStep::Label => "label",
            InkStep::Underline => "underline",
            InkStep::Placeholder => "placeholder",
            InkStep::Rule => "rule",
        }
    }

    pub fn amount(self) -> f32 {
        match self {
            InkStep::Title => 1.0,
            InkStep::Body => 0.78,
            InkStep::Preview => 0.71,
            InkStep::Label => 0.58,
            InkStep::Underline => 0.5,
            InkStep::Placeholder => 0.45,
            InkStep::Rule => 0.2,
        }
    }
}

/// The palette entry for a stored hex, if it is one.
fn lookup(hex: &str) -> Option<&'static PaletteColor> {
    NOTE_COLORS
        .iter()
        .find(|c| c.hex.eq_ignore_ascii_case(hex.trim()))
}

/// Title ink for a paper — `paperInk`. An off-palette colour gets
/// `readableInk`'s near-black or white, as in the UI.
pub fn paper_ink(paper: Color) -> Color {
    let hex = format!("#{:02X}{:02X}{:02X}", paper.r, paper.g, paper.b);
    match lookup(&hex).and_then(|c| Color::parse_hex(c.ink)) {
        Some(ink) => ink,
        None if paper.relative_luminance() > 0.42 => Color::rgb(0x1c, 0x1b, 0x1a),
        None => Color::rgb(0xff, 0xff, 0xff),
    }
}

/// The ink for `step` on `paper` — `paperInkAt`. On a dark paper (Ink, light
/// ink) body copy keeps the ink at full strength, as `colors.ts` does.
pub fn paper_ink_at(paper: Color, step: InkStep) -> Color {
    let ink = paper_ink(paper);
    let reversed = ink.relative_luminance() > paper.relative_luminance();
    let amount = if step == InkStep::Body && reversed {
        1.0
    } else {
        step.amount()
    };
    ink.mix(paper, amount)
}

/// The glue strip's colour — `paperStrip`: 26 off every channel.
pub fn paper_strip(paper: Color) -> Color {
    let take = |c: u8| c.saturating_sub(26);
    Color::rgba(take(paper.r), take(paper.g), take(paper.b), paper.a)
}

/// The default note colour, parsed. What the overlay and drawer paint a note
/// with when its persisted hex fails to parse — sourced from here rather than
/// each surface hand-parsing its own copy of the literal.
pub fn default_color() -> crate::paint::canvas::Color {
    crate::paint::canvas::Color::parse_hex(DEFAULT_NOTE_COLOR)
        .expect("DEFAULT_NOTE_COLOR is a valid hex literal")
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Pulls the first `"..."` literal out of a line. Deliberately dumb string
    /// splitting rather than a TS parser — it only has to survive this one
    /// file's shape, and a shape change that breaks it is exactly the kind of
    /// drift this test exists to catch.
    fn quoted_after(line: &str, marker: &str) -> Option<String> {
        let after = line.split_once(marker)?.1;
        let after = after.split_once('"')?.1;
        after.split_once('"').map(|(value, _)| value.to_string())
    }

    #[test]
    fn matches_the_hex_values_in_ui_src_lib_colors_ts() {
        let ts = include_str!("../../../ui/src/lib/colors.ts");

        let entries: Vec<(String, String, String, String)> = ts
            .lines()
            .filter(|line| line.contains("value: \"#"))
            .map(|line| {
                (
                    quoted_after(line, "name:").expect("name field"),
                    quoted_after(line, "value:").expect("value field"),
                    quoted_after(line, "token:").expect("token field"),
                    quoted_after(line, "ink:").expect("ink field"),
                )
            })
            .collect();

        assert_eq!(
            entries.len(),
            NOTE_COLORS.len(),
            "colors.ts's NOTE_COLORS count changed without palette::NOTE_COLORS following"
        );
        for (ts_entry, rust_entry) in entries.iter().zip(NOTE_COLORS.iter()) {
            assert_eq!(
                ts_entry.0, rust_entry.name,
                "colour name order drifted between colors.ts and palette::NOTE_COLORS"
            );
            assert_eq!(
                ts_entry.1.to_ascii_uppercase(),
                rust_entry.hex.to_ascii_uppercase(),
                "{} hex drifted between colors.ts and palette::NOTE_COLORS",
                rust_entry.name
            );
            assert_eq!(
                ts_entry.2, rust_entry.token,
                "{} token drifted between colors.ts and palette::NOTE_COLORS",
                rust_entry.name
            );
            assert_eq!(
                ts_entry.3.to_ascii_uppercase(),
                rust_entry.ink.to_ascii_uppercase(),
                "{} ink drifted between colors.ts and palette::NOTE_COLORS",
                rust_entry.name
            );
        }

        let default_line = ts
            .lines()
            .find(|line| line.contains("DEFAULT_NOTE_COLOR ="))
            .expect("colors.ts has a DEFAULT_NOTE_COLOR line");
        let default_hex =
            quoted_after(default_line, "=").expect("DEFAULT_NOTE_COLOR has a quoted hex");
        assert_eq!(
            default_hex.to_ascii_uppercase(),
            DEFAULT_NOTE_COLOR.to_ascii_uppercase(),
            "DEFAULT_NOTE_COLOR drifted between colors.ts and palette::DEFAULT_NOTE_COLOR"
        );

        // The ink steps: `export const INK_STEPS = { title: 1, body: 0.78, … }`.
        let steps = ts
            .split_once("export const INK_STEPS = {")
            .and_then(|(_, rest)| rest.split_once('}'))
            .map(|(body, _)| body)
            .expect("colors.ts has INK_STEPS");
        for step in InkStep::ALL {
            let value: f32 = steps
                .lines()
                .find_map(|line| line.trim().strip_prefix(&format!("{}:", step.key())))
                .and_then(|v| v.trim().trim_end_matches(',').parse().ok())
                .unwrap_or_else(|| panic!("INK_STEPS.{} missing", step.key()));
            assert_eq!(value, step.amount(), "INK_STEPS.{} drifted", step.key());
        }
    }

    fn hex(c: Color) -> String {
        format!("#{:02X}{:02X}{:02X}", c.r, c.g, c.b)
    }

    #[test]
    fn the_ink_steps_reproduce_the_table() {
        // colors.ts quotes these: Saffron body #55461E, label #7A6732,
        // placeholder #937D3E.
        let saffron = Color::parse_hex("#E8C86A").unwrap();
        assert_eq!(hex(paper_ink_at(saffron, InkStep::Title)), "#2B2109");
        assert_eq!(hex(paper_ink_at(saffron, InkStep::Body)), "#55461E");
        assert_eq!(hex(paper_ink_at(saffron, InkStep::Label)), "#7A6732");
        assert_eq!(hex(paper_ink_at(saffron, InkStep::Placeholder)), "#937D3E");
    }

    #[test]
    fn on_ink_paper_body_copy_keeps_the_ink_at_full_strength() {
        let ink_paper = Color::parse_hex("#6D5B57").unwrap();
        assert_eq!(hex(paper_ink_at(ink_paper, InkStep::Body)), "#F1E1CC");
        assert_ne!(hex(paper_ink_at(ink_paper, InkStep::Label)), "#F1E1CC");
    }

    #[test]
    fn the_strip_is_26_off_every_channel_as_paper_strip_is() {
        // colors.test.ts: Saffron -> #CEAE50, Sage -> #9BA472. (The comment
        // on paperStrip in colors.ts says 205,173,79, one off its own code.)
        let saffron = Color::parse_hex("#E8C86A").unwrap();
        assert_eq!(paper_strip(saffron), Color::rgb(0xCE, 0xAE, 0x50));
        let sage = Color::parse_hex("#B5BE8C").unwrap();
        assert_eq!(paper_strip(sage), Color::rgb(0x9B, 0xA4, 0x72));
    }

    #[test]
    fn an_off_palette_paper_gets_readable_ink() {
        assert_eq!(
            hex(paper_ink(Color::parse_hex("#FAFAFA").unwrap())),
            "#1C1B1A"
        );
        assert_eq!(
            hex(paper_ink(Color::parse_hex("#202020").unwrap())),
            "#FFFFFF"
        );
    }
}
