//! The crash sweep for the native surfaces: hostile note text through
//! everything the overlay draws from a note (the square's face, the hover
//! peek, an open card), and broken picture files through the decoder.
//! Release builds abort on a panic, and these run on the surface thread, so
//! a panic here takes the overlay, the tray and the alarms down with it.

use crate::appearance::{ResolvedTheme, Typeface};
use crate::geometry::Rect;
use crate::paint::card::{layout_card, paint_card, CardPaint};
use crate::paint::markdown;
use crate::paint::note::{initials, is_text_face, square_width, text_chars, Picture};
use crate::paint::peek::{
    layout_peek, paint_peek, place_peek, BandPart, PeekContent, PeekItem, PeekPlacement, PeekSource,
};
use crate::paint::text::wrap;
use crate::paint::{Canvas, Clay, Color, FontSet};

fn corpus() -> Vec<String> {
    let mut deep = String::new();
    for depth in 0..60 {
        deep.push_str(&"  ".repeat(depth));
        deep.push_str("- [ ] item\n");
    }
    vec![
        "İstanbul İİİ \u{212A}elvin ẞtraße".into(),
        "👨‍👩‍👧‍👦 🇵🇰 🏳️‍🌈 e\u{301}\u{301}\u{301}".into(),
        "مرحبا \u{202E}desrever\u{202C}".into(),
        "a\u{1}b\u{7}c\u{7f}\0d\r\ne\rf\t".into(),
        "```rust\nfn main() {\n".into(),
        "> [!note] Title\n> body\n> > nested\n>".into(),
        "[[link|shown]] [[ [[ ]] ]] [[".into(),
        "== a == b ==".into(),
        "#".repeat(80),
        "|a|b|\n|-|-|\n|1|2|".into(),
        "<script>x</script> &amp; ![i](x) [l](".into(),
        "**".repeat(400),
        "*a **b *c** d* e** ~~f".into(),
        "#fff #E8C86A #12345 #gggggg #".into(),
        "x".repeat(20_000),
        "word ".repeat(4_000),
        "line\n".repeat(2_000),
        deep,
        "(╯°□°)╯︵ ┻━┻ (｀・ω・´) ¯\\_(ツ)_/¯".into(),
        "\u{E000}\u{F8FF}\u{FEFF}𝕳𝖊𝖑𝖑𝖔".into(),
        "1. one\n2) two\n10000000000000000000. big\n- \n-".into(),
        "   ".into(),
        String::new(),
    ]
}

fn fonts() -> Option<FontSet> {
    FontSet::load(Typeface::Comfortaa, None).ok()
}

fn sources(text: &str) -> Vec<PeekSource> {
    let title: String = text.chars().take(200).collect();
    let band = vec![BandPart {
        icon: None,
        text: title.chars().take(60).collect(),
    }];
    let items = text
        .lines()
        .take(50)
        .enumerate()
        .map(|(i, line)| PeekItem {
            text: line.to_string(),
            done: i % 2 == 0,
            depth: (i % 12) as u8,
        })
        .collect();
    vec![
        PeekSource {
            band: band.clone(),
            title: title.clone(),
            content: PeekContent::Simple {
                body: text.to_string(),
                checklist: items,
            },
            summary: format!("{title} · · #x · "),
            pictures: Vec::new(),
        },
        PeekSource {
            band,
            title,
            content: PeekContent::Complex {
                markdown: text.to_string(),
            },
            summary: String::new(),
            // The strip and its "+2", unread.
            pictures: (0..5)
                .map(|i| Picture {
                    path: format!("{i}.png").into(),
                    width: 0,
                    height: u32::MAX,
                })
                .collect(),
        },
    ]
}

#[test]
fn hostile_text_lays_out_and_paints_on_every_native_surface() {
    let Some(fonts) = fonts() else { return };
    let clay = Clay::for_theme(ResolvedTheme::Dark);
    let paper = Color::parse_hex("#9FB5C4").unwrap();
    for text in corpus() {
        markdown::parse(&text);
        let face: String = text.chars().take(24).collect();
        initials(&text, &text);
        text_chars(&face);
        is_text_face(&face);
        square_width(Some(&face), 56);
        for width in [-1.0, 0.0, 0.5, 280.0] {
            wrap(&text, width, 6, &|_| 7.0);
        }
        wrap(&text, 280.0, 6, &|_| 0.0);

        for source in sources(&text) {
            for scale in [1.0, 1.5] {
                // A thumbnail of the wrong size, and none at all.
                let mut first = true;
                let layout = layout_peek(&source, &fonts, scale).with_thumbs(|_, w, h| {
                    std::mem::take(&mut first)
                        .then(|| std::sync::Arc::new(Canvas::new(w * 3 + 1, h / 2)))
                });
                let square = Rect::new(900, 400, 56, 56);
                let work = Rect::new(0, 0, 1920, 1032);
                let (rect, side) = place_peek(square, work, layout.width, layout.height, scale);
                let mut canvas = Canvas::new(1920, 1080);
                paint_peek(
                    &mut canvas,
                    (0, 0),
                    &PeekPlacement {
                        layout: &layout,
                        paper,
                        rect,
                        side,
                        square,
                    },
                    &clay,
                    &fonts,
                );

                for size in [None, Some((0, 0)), Some((-5, -5)), Some((100_000, 100_000))] {
                    let card = layout_card(&source, &fonts, scale, size);
                    let rect = Rect::new(
                        100,
                        100,
                        card.width.max(0.0) as i32,
                        card.height.max(0.0) as i32,
                    );
                    let mut canvas = Canvas::new(1200, 1200);
                    paint_card(
                        &mut canvas,
                        (0, 0),
                        &CardPaint {
                            layout: &card,
                            paper,
                            rect,
                            hovered: true,
                            alpha: 1.0,
                        },
                        &clay,
                        &fonts,
                    );
                }
            }
        }
    }
}

#[cfg(windows)]
#[test]
fn hostile_faces_render_or_fall_back_without_panicking() {
    let ink = Color::parse_hex("#16212A").unwrap();
    for text in corpus() {
        let face: String = text.chars().take(24).collect();
        for (w, h) in [(56, 56), (96, 56), (140, 56), (1, 1), (0, 0)] {
            crate::emoji::emoji_image(&face, w, h, ink);
        }
    }
}

#[cfg(windows)]
#[test]
fn broken_picture_files_decode_to_nothing_rather_than_panicking() {
    let dir = std::env::temp_dir().join(format!("pinlo-r1-pictures-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    // A PNG header claiming 100000 × 100000 with no image data behind it.
    let mut huge = b"\x89PNG\r\n\x1a\n\0\0\0\x0dIHDR".to_vec();
    huge.extend_from_slice(&100_000u32.to_be_bytes());
    huge.extend_from_slice(&100_000u32.to_be_bytes());
    huge.extend_from_slice(&[8, 6, 0, 0, 0, 0, 0, 0, 0]);
    let files: Vec<(&str, Vec<u8>)> = vec![
        ("empty.png", Vec::new()),
        ("magic-only.png", b"\x89PNG\r\n\x1a\n".to_vec()),
        ("huge.png", huge),
        ("garbage.jpg", vec![0xFF, 0xD8, 0xFF, 0xE0, 1, 2, 3]),
        ("text.webp", b"RIFF\0\0\0\0WEBPnope".to_vec()),
        ("zero.bmp", vec![b'B', b'M', 0, 0]),
    ];
    for (name, bytes) in &files {
        let path = dir.join(name);
        std::fs::write(&path, bytes).unwrap();
        crate::picture::thumbnail(&path, 56, 56);
        crate::picture::thumbnail(&path, 0, 0);
        crate::picture::source(&path);
        crate::picture::decode(&path, 1024);
    }
    crate::picture::source(&dir.join("missing.png"));
    let _ = std::fs::remove_dir_all(&dir);
}
