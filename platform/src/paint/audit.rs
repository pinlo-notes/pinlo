//! Contrast of every text and icon pair the native surfaces draw,
//! measured from the painter's own colours — the native half of
//! `desktop/spike/contrast-audit.mjs`, which can only walk a DOM.
//!
//! Colours do not change with the typeface pair, so one table covers both;
//! sizes do not change the threshold either (every native text is under
//! 18.66 px bold / 24 px, so "normal" text: 4.5:1; icons and the tick box are
//! graphics: 3:1). The label step (58 %) is below AA on every paper by
//! The maintainer's choice (`colors.ts`) and is listed as accepted.

#![cfg(test)]

use crate::appearance::ResolvedTheme;
use crate::paint::canvas::Color;
use crate::paint::clay::{ramp, Clay};
use crate::paint::palette::{paper_ink_at, paper_strip, InkStep, NOTE_COLORS};
use crate::paint::peek::tint_ink;

#[derive(Debug)]
struct Pair {
    surface: String,
    what: &'static str,
    ratio: f64,
    floor: f64,
    accepted: bool,
}

fn over(top: Color, alpha: f32, base: Color) -> Color {
    top.mix(base, alpha)
}

fn pairs() -> Vec<Pair> {
    let mut out = Vec::new();
    let mut push = |surface: String, what, fg: Color, bg: Color, floor, accepted| {
        out.push(Pair {
            surface,
            what,
            ratio: fg.contrast(bg),
            floor,
            accepted,
        })
    };
    for paper in NOTE_COLORS {
        let p = Color::parse_hex(paper.hex).unwrap();
        let name = paper.name.to_string();
        let title = paper_ink_at(p, InkStep::Title);
        let body = paper_ink_at(p, InkStep::Body);
        let label = paper_ink_at(p, InkStep::Label);
        let strip = paper_strip(p);
        push(
            name.clone(),
            "square initials (title ink)",
            title,
            p,
            4.5,
            false,
        );
        push(name.clone(), "ink dot (graphic)", title, p, 3.0, false);
        push(name.clone(), "peek title", title, p, 4.5, false);
        push(
            name.clone(),
            "peek text, open items (body 78%)",
            body,
            p,
            4.5,
            false,
        );
        push(
            name.clone(),
            "tick box outline (graphic)",
            title,
            p,
            3.0,
            false,
        );
        push(
            name.clone(),
            "bold, links, code (title ink)",
            title,
            p,
            4.5,
            false,
        );
        push(
            name.clone(),
            "highlighted text (title on 16% tint)",
            title,
            over(tint_ink(p), 0.16, p),
            4.5,
            false,
        );
        push(
            name.clone(),
            "code text (title on 9% tint)",
            title,
            over(tint_ink(p), 0.09, p),
            4.5,
            false,
        );
        push(
            name.clone(),
            "done items, summary (label 58%)",
            label,
            p,
            4.5,
            true,
        );
        push(
            name.clone(),
            "band text (label 58% on the strip)",
            label,
            strip,
            4.5,
            true,
        );
    }
    for theme in [ResolvedTheme::Dark, ResolvedTheme::Light] {
        let c = Clay::for_theme(theme);
        let t = format!("{theme:?}");
        push(
            t.clone(),
            "peek footer (muted on button)",
            c.ink_muted,
            c.button,
            4.5,
            false,
        );
        push(t.clone(), "status card heading", c.ink, c.panel, 4.5, false);
        push(
            t.clone(),
            "status card text (muted)",
            c.ink_muted,
            c.panel,
            4.5,
            false,
        );
        push(
            t.clone(),
            "status card icon (graphic)",
            c.ink,
            c.panel,
            3.0,
            false,
        );
        push(
            t.clone(),
            "badge icon (graphic)",
            c.icon,
            c.panel,
            3.0,
            false,
        );

        // The Drawer: the tab, the strip in each button state,
        // and the tooltip. Accepted as drawn: the grip and the eye-off
        // frame (clay-700 / clay-400, an affordance and a second cue: the
        // struck eye says "off" at 9.9:1 or better); the tan dots and the
        // mark on the light strip. The tab's eye says whether the overlay is on
        // alone, so it must meet 3:1 in both themes (clay-500 on the
        // light tab).
        push(
            t.clone(),
            "drawer: tab grip (graphic)",
            c.grip,
            c.panel,
            3.0,
            true,
        );
        push(
            t.clone(),
            "drawer: tab eye, open or closed (graphic)",
            c.tab_eye,
            c.panel,
            3.0,
            false,
        );
        push(
            t.clone(),
            "drawer: glyph on the strip (graphic)",
            c.glyph,
            c.panel,
            3.0,
            false,
        );
        push(
            t.clone(),
            "drawer: glyph on a hovered button",
            c.glyph,
            c.hover,
            3.0,
            false,
        );
        push(
            t.clone(),
            "drawer: eye on its 'on' fill (graphic)",
            c.glyph,
            c.active,
            3.0,
            false,
        );
        push(
            t.clone(),
            "drawer: eye's dot on its 'on' fill",
            c.primary,
            c.active,
            3.0,
            true,
        );
        push(
            t.clone(),
            "drawer: + on the lit New note (graphic)",
            ramp::CLAY_950,
            c.primary,
            3.0,
            false,
        );
        push(
            t.clone(),
            "drawer: eye off, dashed frame (graphic)",
            c.grip,
            c.panel,
            3.0,
            true,
        );
        push(
            t.clone(),
            "drawer: Pinlo's mark, Saffron (logo)",
            Color::rgb(0xe8, 0xc8, 0x6a),
            c.panel,
            3.0,
            true,
        );
        push(
            t.clone(),
            "drawer: tooltip label",
            c.tip_ink,
            c.tip,
            4.5,
            false,
        );
        push(
            t.clone(),
            "drawer: keycap text",
            c.keycap_ink,
            c.keycap,
            4.5,
            false,
        );
    }
    out
}

#[test]
fn every_native_pair_meets_its_floor_or_is_accepted_by_design() {
    let failures: Vec<String> = pairs()
        .iter()
        .filter(|p| !p.accepted && p.ratio < p.floor)
        .map(|p| format!("{} · {}: {:.2}:1 < {}", p.surface, p.what, p.ratio, p.floor))
        .collect();
    assert!(failures.is_empty(), "below AA:\n{}", failures.join("\n"));
}

#[test]
#[ignore = "prints the table for the PROGRESS entry"]
fn print_contrast_table() {
    let all = pairs();
    for p in &all {
        println!(
            "{:<10} | {:<38} | {:>5.2}:1 | {} {}",
            p.surface,
            p.what,
            p.ratio,
            if p.ratio >= p.floor { "pass" } else { "BELOW" },
            if p.accepted {
                "(accepted by design)"
            } else {
                ""
            }
        );
    }
    let measured = all.len();
    let worst = all
        .iter()
        .filter(|p| !p.accepted)
        .min_by(|a, b| (a.ratio / a.floor).total_cmp(&(b.ratio / b.floor)))
        .unwrap();
    println!(
        "pairs={measured} worst non-accepted: {} · {} {:.2}:1",
        worst.surface, worst.what, worst.ratio
    );
}
