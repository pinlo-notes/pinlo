//! The clay colours of Pinlo's chrome, for the native surfaces.
//!
//! Mirrors the tokens in `ui/src/index.css` the drawings use for the overlay's
//! chrome — a badge, the peek's footer, the status card — in both themes. Paper
//! colours and their inks are `palette`'s; this is everything around them. The
//! test below reads `index.css`, so a token changed there and not here fails
//! `cargo test` instead of drifting.

use crate::appearance::ResolvedTheme;
use crate::paint::canvas::Color;

/// `--color-clay-*`, the one ramp the chrome is built from.
pub mod ramp {
    use crate::paint::canvas::Color;

    pub const CLAY_0: Color = Color::rgb(0xff, 0xfd, 0xf8);
    pub const CLAY_100: Color = Color::rgb(0xf1, 0xe1, 0xcc);
    pub const CLAY_200: Color = Color::rgb(0xe3, 0xcb, 0xae);
    pub const CLAY_300: Color = Color::rgb(0xd0, 0xb0, 0x8f);
    pub const CLAY_400: Color = Color::rgb(0xb6, 0x97, 0x7e);
    pub const CLAY_500: Color = Color::rgb(0x9b, 0x7e, 0x6d);
    pub const CLAY_700: Color = Color::rgb(0x6d, 0x5b, 0x57);
    pub const CLAY_800: Color = Color::rgb(0x5b, 0x4b, 0x47);
    pub const CLAY_850: Color = Color::rgb(0x49, 0x3c, 0x3c);
    pub const CLAY_900: Color = Color::rgb(0x3a, 0x31, 0x32);
    pub const CLAY_950: Color = Color::rgb(0x28, 0x22, 0x27);
}

use ramp::*;

/// The chrome's colours in one theme.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Clay {
    /// A floating panel — the status card, a badge (`--color-overlay-panel`).
    pub panel: Color,
    /// Its hairline (`--color-overlay-line`).
    pub line: Color,
    /// Icons on a panel (`--color-overlay-icon`).
    pub icon: Color,
    /// The tan accent (`--color-overlay-primary`): the status card's dot.
    pub primary: Color,
    /// A raised button's fill (`--color-overlay-button`): the peek's footer,
    /// as drawn (#3A3031 dark, #EFE0CA light).
    pub button: Color,
    /// Text on the chrome (`--color-ink`) and its quieter step
    /// (`--color-ink-muted`).
    pub ink: Color,
    pub ink_muted: Color,
    /// The ring round a hovered square: near-white in both drawings.
    pub ring: Color,
    /// The dashed outline left where a dragged square was. Dark in both
    /// drawings, with a light halo so it reads on a dark wallpaper too.
    pub outline: Color,
    pub outline_halo: Color,
    /// The Drawer, as drawn in `drawer-states-*`. A button that is
    /// on — the overlay's eye while the overlay shows (#3A3132 dark, #E3CAAE
    /// light) — and one under the pointer (#423637 dark, #F0E0CA light).
    pub active: Color,
    pub hover: Color,
    /// The Drawer's glyphs: clay-200 on the dark strip as the token says;
    /// clay-900 on the light one, a step darker than `icon`, as drawn
    /// (#383330 measured).
    pub glyph: Color,
    /// The tab's three grip bars (clay-700 dark, clay-400 light).
    pub grip: Color,
    /// The tab's eye, open or closed: the tan accent, a step deeper on the
    /// light tab, where clay-300 read 2.01:1 and the eye alone says whether
    /// the overlay is on.
    pub tab_eye: Color,
    /// The tooltip, inverted against the strip: light on the dark theme,
    /// dark on the light one; and its keycaps.
    pub tip: Color,
    pub tip_ink: Color,
    pub keycap: Color,
    pub keycap_ink: Color,
}

impl Clay {
    pub fn for_theme(theme: ResolvedTheme) -> Clay {
        match theme {
            ResolvedTheme::Dark => Clay {
                panel: CLAY_950,
                line: CLAY_850,
                icon: CLAY_200,
                primary: CLAY_300,
                button: CLAY_900,
                ink: CLAY_100,
                ink_muted: CLAY_400,
                ring: CLAY_0,
                outline: CLAY_850,
                outline_halo: CLAY_0.with_opacity(0.55),
                active: CLAY_900,
                hover: CLAY_850.mix(CLAY_900, 0.5),
                glyph: CLAY_200,
                grip: CLAY_700,
                tab_eye: CLAY_300,
                tip: CLAY_100,
                tip_ink: CLAY_950,
                keycap: CLAY_900.mix(CLAY_100, 0.12),
                keycap_ink: CLAY_900,
            },
            ResolvedTheme::Light => Clay {
                panel: CLAY_0,
                line: CLAY_200,
                icon: CLAY_800,
                primary: CLAY_300,
                button: CLAY_100,
                ink: CLAY_900,
                ink_muted: CLAY_700,
                ring: CLAY_0,
                outline: CLAY_850,
                outline_halo: CLAY_0.with_opacity(0.55),
                active: CLAY_200,
                hover: CLAY_100,
                glyph: CLAY_900,
                grip: CLAY_400,
                tab_eye: CLAY_500,
                tip: CLAY_950,
                tip_ink: CLAY_100,
                keycap: CLAY_850,
                keycap_ink: CLAY_100,
            },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hex(c: Color) -> String {
        format!("#{:02x}{:02x}{:02x}", c.r, c.g, c.b)
    }

    #[test]
    fn the_ramp_matches_index_css() {
        let css = include_str!("../../../ui/src/index.css");
        for (token, colour) in [
            ("0", CLAY_0),
            ("100", CLAY_100),
            ("200", CLAY_200),
            ("300", CLAY_300),
            ("400", CLAY_400),
            ("500", CLAY_500),
            ("700", CLAY_700),
            ("800", CLAY_800),
            ("850", CLAY_850),
            ("900", CLAY_900),
            ("950", CLAY_950),
        ] {
            let line = format!("--color-clay-{token}: {};", hex(colour));
            assert!(css.contains(&line), "index.css lost `{line}`");
        }
    }

    #[test]
    fn the_overlay_tokens_point_where_these_colours_say() {
        // Dark is the stylesheet's :root; light is its data-theme="light" block.
        let css = include_str!("../../../ui/src/index.css");
        let (dark, light) = css
            .split_once(":root[data-theme=\"light\"]")
            .expect("index.css has a light block");
        for (block, wanted) in [
            (
                dark,
                [
                    "--color-overlay-panel: var(--color-clay-950);",
                    "--color-overlay-line: var(--color-clay-850);",
                    "--color-overlay-icon: var(--color-clay-200);",
                    "--color-overlay-button: var(--color-clay-900);",
                    "--color-ink-muted: var(--color-clay-400);",
                ],
            ),
            (
                light,
                [
                    "--color-overlay-panel: var(--color-clay-0);",
                    "--color-overlay-line: var(--color-clay-200);",
                    "--color-overlay-icon: var(--color-clay-800);",
                    "--color-overlay-button: var(--color-clay-100);",
                    "--color-ink-muted: var(--color-clay-700);",
                ],
            ),
        ] {
            for line in wanted {
                assert!(block.contains(line), "index.css lost `{line}`");
            }
        }
        assert!(dark.contains("--color-overlay-primary: var(--color-clay-300);"));
    }
}
