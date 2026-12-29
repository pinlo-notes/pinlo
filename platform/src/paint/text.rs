//! Text for the native overlay: line breaking, truncation, and glyph raster.
//!
//! The two halves are deliberately separate. **Line breaking is pure** — it
//! takes a closure that measures one character and never touches a font file —
//! so the rules that decide what a note actually says on screen are testable on
//! a headless runner with no fonts installed. **Rasterisation** needs a real
//! font and is tested only where one exists.
//!
//! Since F1.4 Pinlo ships its own faces for the native surfaces
//! ([`crate::paint::fonts`]): the overlay draws in the pair chosen in Settings.
//! The system UI face stays as the per-glyph fallback ([`Font::with_fallback`])
//! for anything outside the embedded latin subset, and as the face of a host
//! where the embedded ones somehow fail to parse.

use std::sync::Arc;

use crate::{PlatformError, Result};

/// Appended when a note says more than fits. A single character rather than
/// three dots so it costs one glyph of the width it is trying to save.
pub const ELLIPSIS: char = '\u{2026}';

/// How wide an emoji is in text, × the text's size.
///  `fontdue` has no colour glyphs, so an emoji in a title or a
/// line is drawn by Windows, as the squares' are ([`crate::emoji`]), a
/// little under the text's size. Segoe UI Emoji's own advance is 1.37 em,
/// most of it empty bearings, so the text gives it less and lets the
/// drawing overhang its slot.
pub const EMOJI_ADVANCE: f32 = 1.15;

/// The emoji's em, × the text's size, and the box Windows draws it into:
/// `emoji_image` sets the em at 0.78 of the box's height and shrinks
/// anything wider than 0.94 of its width.
const EMOJI_EM: f32 = 0.95;
const EMOJI_BOX_HEIGHT: f32 = EMOJI_EM / 0.78;
const EMOJI_BOX_WIDTH: f32 = EMOJI_EM * 1.373 / 0.94;

/// How far the middle of the emoji's box sits above the baseline, × the
/// text's size: the emoji rests on the line as it does in a browser.
const EMOJI_MIDDLE: f32 = 0.32;

/// The zero-width parts of an emoji sequence: the joiner, the presentation
/// selectors, the skin tones, the keycap and the tags of a subdivision flag.
/// They are drawn with the emoji before them, never on their own.
pub fn is_emoji_mark(c: char) -> bool {
    matches!(
        c as u32,
        0x200D | 0x20E3 | 0xFE0E | 0xFE0F | 0x1F3FB..=0x1F3FF | 0xE0020..=0xE007F
    )
}

/// A character that can be an emoji: the pictographic ones (Unicode's
/// Extended_Pictographic, the blocks it lives in). One is drawn as an emoji
/// when no face here has it, or when U+FE0F asks for it.
fn is_pictographic(c: char) -> bool {
    matches!(
        c as u32,
        0x00A9 | 0x00AE | 0x203C | 0x2049 | 0x2122 | 0x2139
            | 0x2194..=0x2199
            | 0x21A9..=0x21AA
            | 0x2300..=0x23FF
            | 0x24C2
            | 0x25A0..=0x25FF
            | 0x2600..=0x27BF
            | 0x2934..=0x2935
            | 0x2B00..=0x2BFF
            | 0x3030 | 0x303D | 0x3297 | 0x3299
            | 0x1F000..=0x1FAFF
            | 0x1FC00..=0x1FFFD
    )
}

/// Whether a line may not break before `ch`, coming after `prev`: a joining
/// part stays with its emoji, and the emoji after a joiner with the one
/// before it.
fn joins(prev: Option<char>, ch: char) -> bool {
    is_emoji_mark(ch) || prev == Some('\u{200D}')
}

/// Drops a joiner left at the end of a cut, so an ellipsis or a line break
/// never follows half an emoji sequence.
pub fn trim_partial_emoji(text: &mut String) {
    while text.ends_with('\u{200D}') || text.ends_with(' ') {
        text.pop();
    }
}

/// One laid-out line of text.
#[derive(Debug, Clone, PartialEq)]
pub struct Line {
    pub text: String,
    pub width: f32,
}

/// Breaks `text` into at most `max_lines` lines that each fit `max_width`.
///
/// Rules, in the order they matter:
///
/// 1. Explicit newlines in the note are honoured — a checklist rendered to the
///    overlay is one item per line and must stay that way.
/// 2. Words wrap at spaces.
/// 3. A single word longer than the line is broken mid-word rather than
///    overflowing, because a pasted URL is a normal thing to put in a note.
/// 4. Anything past `max_lines` is dropped and the last line ends in an
///    ellipsis, which is also how the reader can tell the note has more in it.
pub fn wrap(
    text: &str,
    max_width: f32,
    max_lines: usize,
    advance: &dyn Fn(char) -> f32,
) -> Vec<Line> {
    if max_lines == 0 || max_width <= 0.0 {
        return Vec::new();
    }

    let mut lines: Vec<Line> = Vec::new();
    let mut truncated = false;
    let paragraphs: Vec<&str> = text.split('\n').collect();

    'paragraphs: for (index, paragraph) in paragraphs.iter().enumerate() {
        let mut current = String::new();
        let mut width = 0.0f32;
        let mut pending_break: Option<(usize, f32)> = None;

        for ch in paragraph.chars() {
            let ch_width = advance(ch);

            if !current.is_empty()
                && width + ch_width > max_width
                && !joins(current.chars().next_back(), ch)
            {
                // Prefer the last space; fall back to breaking mid-word.
                let (head, tail, head_width) = match pending_break {
                    Some((at, at_width)) => {
                        let tail = current[at + 1..].to_string();
                        (current[..at].to_string(), tail, at_width)
                    }
                    None => (current.clone(), String::new(), width),
                };

                lines.push(Line {
                    text: head,
                    width: head_width,
                });
                if lines.len() == max_lines {
                    truncated = true;
                    break 'paragraphs;
                }

                width = tail.chars().map(&advance).sum();
                current = tail;
                pending_break = None;
            }

            if ch == ' ' && !current.is_empty() {
                pending_break = Some((current.len(), width));
            }
            current.push(ch);
            width += ch_width;
        }

        lines.push(Line {
            text: current,
            width,
        });
        if lines.len() == max_lines {
            // Filling the last line is not the same as losing something: only
            // a paragraph we never got to counts as truncation, or the note
            // gets an ellipsis while showing all of itself.
            truncated = paragraphs[index + 1..].iter().any(|p| !p.trim().is_empty());
            break;
        }
    }

    // Trailing blank lines are noise on a card: a note body ending in a newline
    // should not push the visible text upward.
    while lines.last().is_some_and(|l| l.text.trim().is_empty()) {
        lines.pop();
    }

    if truncated {
        if let Some(last) = lines.last_mut() {
            *last = ellipsise(&last.text, max_width, advance);
        }
    }

    lines
}

/// Trims `text` until it plus an ellipsis fits `max_width`.
fn ellipsise(text: &str, max_width: f32, advance: &dyn Fn(char) -> f32) -> Line {
    let ellipsis_width = advance(ELLIPSIS);
    let mut kept: Vec<char> = text.trim_end().chars().collect();
    let mut width: f32 = kept.iter().copied().map(advance).sum();

    while !kept.is_empty() && width + ellipsis_width > max_width {
        if let Some(dropped) = kept.pop() {
            width -= advance(dropped);
        }
    }

    while matches!(kept.last(), Some(' ' | '\u{200D}')) {
        if let Some(dropped) = kept.pop() {
            width -= advance(dropped);
        }
    }

    kept.push(ELLIPSIS);
    Line {
        text: kept.into_iter().collect(),
        width: width + ellipsis_width,
    }
}

/// A rasterised glyph: an 8-bit coverage mask plus where to put it.
pub struct Glyph {
    pub left: i32,
    pub top: i32,
    pub width: u32,
    pub mask: Vec<u8>,
    pub advance: f32,
}

/// A loaded typeface.
///
/// Cheap to clone — the parsed face is shared — because the overlay, the
/// drawer and every detached surface draw with the same one.
#[derive(Clone)]
pub struct Font {
    face: Arc<fontdue::Font>,
    /// Where a character this face lacks is drawn from instead. The
    /// embedded faces are a latin subset; without this, an accented name or a
    /// Greek letter in a title would be a tofu box.
    fallback: Option<Arc<fontdue::Font>>,
}

impl Font {
    pub fn from_bytes(bytes: &[u8]) -> Result<Font> {
        let face = fontdue::Font::from_bytes(bytes, fontdue::FontSettings::default())
            .map_err(|e| PlatformError::Failed(format!("font parse failed: {e}")))?;
        Ok(Font {
            face: Arc::new(face),
            fallback: None,
        })
    }

    /// This face, borrowing glyphs it lacks from `other`. Vertical metrics
    /// stay this face's, so a borrowed glyph sits on the same baseline.
    pub fn with_fallback(mut self, other: &Font) -> Font {
        self.fallback = Some(other.face.clone());
        self
    }

    /// The face that actually draws `ch`.
    fn face_for(&self, ch: char) -> &fontdue::Font {
        match &self.fallback {
            Some(fallback)
                if self.face.lookup_glyph_index(ch) == 0
                    && fallback.lookup_glyph_index(ch) != 0 =>
            {
                fallback
            }
            _ => &self.face,
        }
    }

    /// The host's UI face.
    ///
    /// Returns `Unsupported` rather than panicking where there is none: the
    /// overlay degrades to colour-only cards, which is a poor surface but a
    /// live one, and v1.1's macOS and Linux ports land in this branch until
    /// they name their own face.
    pub fn system() -> Result<Font> {
        for path in SYSTEM_FONT_CANDIDATES {
            if let Ok(bytes) = std::fs::read(path) {
                if let Ok(font) = Font::from_bytes(&bytes) {
                    return Ok(font);
                }
            }
        }
        Err(PlatformError::Unsupported("a system UI font"))
    }

    /// Whether the loaded face actually has this character.
    ///
    /// Worth asking, because **there is no font fallback here**. Windows
    /// composes a missing glyph from another installed face; `fontdue` hands
    /// back glyph 0 and the overlay draws a tofu box. A check mark is exactly
    /// the sort of character that is absent from a UI face and present in a
    /// symbol one, so anything the overlay can emit has to be verified against
    /// the face it will actually be drawn with.
    pub fn has_glyph(&self, ch: char) -> bool {
        self.face_for(ch).lookup_glyph_index(ch) != 0
    }

    /// Whether the face itself, not its fallback, has this character.
    pub fn has_own_glyph(&self, ch: char) -> bool {
        self.face.lookup_glyph_index(ch) != 0
    }

    /// The width `ch` takes at `size`: an emoji's ([`EMOJI_ADVANCE`]), none
    /// for the parts that join one, or the face's own.
    pub fn advance(&self, ch: char, size: f32) -> f32 {
        if is_emoji_mark(ch) {
            0.0
        } else if self.is_emoji(ch) {
            size * EMOJI_ADVANCE
        } else {
            self.face_for(ch).metrics(ch, size).advance_width
        }
    }

    /// Whether `ch` is drawn as an emoji whatever follows it: a pictographic
    /// character no face here has.
    fn is_emoji(&self, ch: char) -> bool {
        is_pictographic(ch) && !self.has_glyph(ch)
    }

    /// Where the emoji sequence starting at `chars[start]` ends, or `None`
    /// when no emoji starts there. One starts at an emoji, at a pictographic
    /// character U+FE0F asks to be one, or at a keycap's digit; it takes the
    /// joining parts after it, and the character after each joiner.
    fn emoji_end(&self, chars: &[char], start: usize) -> Option<usize> {
        let first = chars[start];
        let next = chars.get(start + 1).copied();
        let keycap = matches!(first, '0'..='9' | '#' | '*')
            && (next == Some('\u{20E3}')
                || next == Some('\u{FE0F}') && chars.get(start + 2) == Some(&'\u{20E3}'));
        let asked = is_pictographic(first) && next == Some('\u{FE0F}');
        if !(self.is_emoji(first) || asked || keycap) {
            return None;
        }
        let mut end = start + 1;
        while let Some(&ch) = chars.get(end) {
            if !is_emoji_mark(ch) {
                break;
            }
            let joined = chars.get(end + 1).copied();
            end += if ch == '\u{200D}' && joined.is_some_and(|c| !c.is_whitespace()) {
                2
            } else {
                1
            };
        }
        Some(end)
    }

    /// Distance between baselines, from the face's own vertical metrics so
    /// wrapped body text on a note is spaced the way the designer of the face
    /// intended rather than by a guessed multiplier.
    pub fn line_height(&self, size: f32) -> f32 {
        self.face
            .horizontal_line_metrics(size)
            .map(|m| m.new_line_size)
            .unwrap_or(size * 1.35)
    }

    pub fn ascent(&self, size: f32) -> f32 {
        self.face
            .horizontal_line_metrics(size)
            .map(|m| m.ascent)
            .unwrap_or(size * 0.8)
    }

    pub fn rasterise(&self, ch: char, size: f32) -> Glyph {
        let (metrics, mask) = self.face_for(ch).rasterize(ch, size);
        Glyph {
            left: metrics.xmin,
            // fontdue reports ymin from the baseline upward; a mask is drawn
            // downward from its top, so the top edge is height + ymin above it.
            top: -(metrics.height as i32 + metrics.ymin),
            width: metrics.width as u32,
            mask,
            advance: metrics.advance_width,
        }
    }
}

impl Glyph {
    /// The glyph slanted for italic, as a browser synthesises one for a face
    /// with no italic of its own (the UI ships none, so the main window's
    /// italics are slanted too). Each row moves right by its height above the
    /// baseline × `slant`; the mask widens to hold it.
    pub fn slanted(&self, slant: f32) -> Glyph {
        let height = if self.width == 0 {
            0
        } else {
            self.mask.len() / self.width as usize
        };
        if height == 0 || slant == 0.0 {
            return Glyph {
                mask: self.mask.clone(),
                ..*self
            };
        }
        // Rows run from `top` (above the baseline, negative) downward.
        let shift = |row: usize| (-(self.top as f32 + row as f32 + 0.5)) * slant;
        let lowest = shift(height - 1).floor() as i32;
        let highest = shift(0).ceil() as i32;
        let extra = (highest - lowest).max(0) as u32 + 1;
        let width = self.width + extra;
        let mut mask = vec![0u8; width as usize * height];
        for row in 0..height {
            let offset = shift(row) - lowest as f32;
            let whole = offset.floor() as usize;
            let frac = offset - offset.floor();
            for col in 0..self.width as usize {
                let value = self.mask[row * self.width as usize + col] as f32;
                if value == 0.0 {
                    continue;
                }
                // Split across two pixels so the slant stays smooth.
                let at = row * width as usize + col + whole;
                mask[at] = (mask[at] as f32 + value * (1.0 - frac)).min(255.0) as u8;
                if col + whole + 1 < width as usize {
                    mask[at + 1] = (mask[at + 1] as f32 + value * frac).min(255.0) as u8;
                }
            }
        }
        Glyph {
            left: self.left + lowest,
            top: self.top,
            width,
            mask,
            advance: self.advance,
        }
    }
}

/// Draws `text` on one line from `left`, its baseline at `baseline`, and
/// returns the pen's x after it. `slant` is 0 for upright, [`ITALIC_SLANT`]
/// for italic.
#[allow(clippy::too_many_arguments)]
pub fn draw_run(
    canvas: &mut crate::paint::Canvas,
    text: &str,
    left: f32,
    baseline: f32,
    font: &Font,
    size: f32,
    color: crate::paint::Color,
    slant: f32,
) -> f32 {
    let chars: Vec<char> = text.chars().collect();
    let mut pen_x = left;
    let mut at = 0;
    while at < chars.len() {
        if let Some(end) = font.emoji_end(&chars, at) {
            let sequence = &chars[at..end];
            let width: f32 = sequence.iter().map(|&c| font.advance(c, size)).sum();
            if draw_emoji(canvas, sequence, pen_x, baseline, width, size, color) {
                pen_x += width;
                at = end;
                continue;
            }
            // Windows could not draw it: its characters as glyphs, below.
        }
        let ch = chars[at];
        at += 1;
        if is_emoji_mark(ch) {
            continue;
        }
        let mut glyph = font.rasterise(ch, size);
        if slant != 0.0 {
            glyph = glyph.slanted(slant);
        }
        if glyph.width > 0 && !glyph.mask.is_empty() {
            canvas.blend_mask(
                (pen_x + glyph.left as f32).round() as i32,
                (baseline + glyph.top as f32).round() as i32,
                glyph.width,
                &glyph.mask,
                color,
            );
        }
        pen_x += font.advance(ch, size);
    }
    pen_x
}

/// Draws one emoji sequence in its slot, `width` wide from `left`, by
/// Windows in colour; a symbol with no colour form comes out in
/// `color`. The box is centred on the slot and may overhang it. The line's
/// opacity dims it as it dims the text. `false` where it cannot be drawn,
/// so the caller falls back to glyphs.
fn draw_emoji(
    canvas: &mut crate::paint::Canvas,
    sequence: &[char],
    left: f32,
    baseline: f32,
    width: f32,
    size: f32,
    color: crate::paint::Color,
) -> bool {
    let text: String = sequence.iter().collect();
    let height = (size * EMOJI_BOX_HEIGHT).round().max(1.0);
    let box_width = width.max(size * EMOJI_BOX_WIDTH).round().max(1.0);
    let ink = crate::paint::Color { a: 0xFF, ..color };
    let Some(image) = crate::emoji::emoji_image(&text, box_width as u32, height as u32, ink) else {
        return false;
    };
    let x = left + (width - box_width) / 2.0;
    let top = baseline - size * EMOJI_MIDDLE - height / 2.0;
    canvas.composite(
        &image,
        x.round() as i32,
        top.round() as i32,
        color.a as f32 / 255.0,
    );
    true
}

/// The width `text` takes in `font` at `size`.
pub fn measure(text: &str, font: &Font, size: f32) -> f32 {
    text.chars().map(|c| font.advance(c, size)).sum()
}

/// The slant of a synthesised italic: tan(~11°), close to what browsers use.
pub const ITALIC_SLANT: f32 = 0.2;

#[cfg(windows)]
const SYSTEM_FONT_CANDIDATES: &[&str] = &[
    "C:/Windows/Fonts/segoeui.ttf",
    "C:/Windows/Fonts/arial.ttf",
    "C:/Windows/Fonts/tahoma.ttf",
];

#[cfg(test)]
mod tests {
    use super::*;

    /// Every character exactly 10 units wide. Fixed metrics make the line
    /// breaking assertions exact instead of approximately true of one font.
    fn monospace(_: char) -> f32 {
        10.0
    }

    fn texts(lines: &[Line]) -> Vec<&str> {
        lines.iter().map(|l| l.text.as_str()).collect()
    }

    #[test]
    fn short_text_is_one_line_and_is_not_padded() {
        let lines = wrap("hello", 200.0, 4, &monospace);
        assert_eq!(texts(&lines), ["hello"]);
        assert_eq!(lines[0].width, 50.0);
    }

    #[test]
    fn words_wrap_at_spaces_rather_than_mid_word() {
        let lines = wrap("alpha beta gamma", 60.0, 4, &monospace);
        assert_eq!(texts(&lines), ["alpha", "beta", "gamma"]);
    }

    #[test]
    fn a_word_longer_than_the_line_breaks_instead_of_overflowing() {
        // A pasted URL is a normal thing to find in a note.
        let lines = wrap("https://example.com/x", 60.0, 4, &monospace);
        assert!(lines.iter().all(|l| l.width <= 60.0), "{lines:?}");
        assert_eq!(lines.concat_text(), "https://example.com/x");
    }

    #[test]
    fn explicit_newlines_survive_so_a_checklist_stays_one_item_per_line() {
        let lines = wrap("buy milk\nwalk dog\ncall mum", 200.0, 5, &monospace);
        assert_eq!(texts(&lines), ["buy milk", "walk dog", "call mum"]);
    }

    #[test]
    fn overflow_past_the_last_line_ends_in_an_ellipsis() {
        let lines = wrap("alpha beta gamma delta", 60.0, 2, &monospace);
        assert_eq!(lines.len(), 2);
        assert!(
            lines[1].text.ends_with(ELLIPSIS),
            "last line should be marked truncated, got {:?}",
            lines[1].text
        );
        assert!(lines[1].width <= 60.0);
    }

    #[test]
    fn text_that_exactly_fills_the_last_line_is_not_marked_truncated() {
        // The bug this guards: treating "used every line" as "lost something"
        // puts an ellipsis on a note that is showing all of itself.
        let lines = wrap("alpha beta", 60.0, 2, &monospace);
        assert_eq!(texts(&lines), ["alpha", "beta"]);
        assert!(!lines[1].text.contains(ELLIPSIS));
    }

    #[test]
    fn a_trailing_newline_does_not_leave_a_blank_line_on_the_card() {
        let lines = wrap("note\n\n", 200.0, 5, &monospace);
        assert_eq!(texts(&lines), ["note"]);
    }

    #[test]
    fn an_empty_note_lays_out_to_nothing_rather_than_one_empty_line() {
        assert!(wrap("", 200.0, 4, &monospace).is_empty());
        assert!(wrap("   ", 200.0, 4, &monospace).is_empty());
    }

    #[test]
    fn a_line_budget_of_zero_or_no_width_draws_nothing() {
        assert!(wrap("anything", 200.0, 0, &monospace).is_empty());
        assert!(wrap("anything", 0.0, 4, &monospace).is_empty());
    }

    #[test]
    fn ellipsising_never_produces_a_line_wider_than_the_box() {
        // One character of room: the ellipsis alone has to be the answer.
        let lines = wrap("alpha beta", 10.0, 1, &monospace);
        assert_eq!(texts(&lines), ["\u{2026}"]);
        assert!(lines[0].width <= 10.0);
    }

    #[test]
    fn the_space_before_an_ellipsis_is_eaten() {
        let lines = wrap("ab cdefgh", 40.0, 1, &monospace);
        assert!(!lines[0].text.contains(" \u{2026}"), "{:?}", lines[0].text);
    }

    // ---- rasterisation: only where the host actually has a font ----

    #[test]
    fn a_system_font_rasterises_a_glyph_with_ink_in_it() {
        let Ok(font) = Font::system() else {
            // No UI face on this host (a bare Linux container). The pure half
            // above is what CI is really guarding; this needs a real font.
            return;
        };

        let glyph = font.rasterise('H', 16.0);
        assert!(glyph.width > 0, "H should have a non-empty mask");
        assert!(glyph.mask.iter().any(|&c| c > 0), "mask should have ink");
        assert!(font.advance('H', 16.0) > 0.0);
        assert!(font.line_height(16.0) > 16.0);
    }

    #[test]
    fn a_space_rasterises_to_nothing_but_still_advances() {
        let Ok(font) = Font::system() else { return };
        assert!(font.advance(' ', 16.0) > 0.0);
        assert!(font.rasterise(' ', 16.0).mask.iter().all(|&c| c == 0));
    }

    #[test]
    fn a_slanted_glyph_leans_right_at_the_top_and_keeps_its_ink() {
        // A 2x4 bar standing on the baseline (top = -4).
        let bar = Glyph {
            left: 0,
            top: -4,
            width: 2,
            mask: vec![255; 8],
            advance: 3.0,
        };
        let slanted = bar.slanted(0.5);
        let rows = slanted
            .mask
            .chunks(slanted.width as usize)
            .collect::<Vec<_>>();
        let centre = |row: &[u8]| {
            let total: f32 = row.iter().map(|&v| v as f32).sum();
            row.iter()
                .enumerate()
                .map(|(i, &v)| i as f32 * v as f32)
                .sum::<f32>()
                / total
        };
        assert!(
            centre(rows[0]) > centre(rows[3]),
            "the top row sits further right"
        );
        let ink = |m: &[u8]| m.iter().map(|&v| v as u32).sum::<u32>();
        assert!(
            ink(&slanted.mask).abs_diff(ink(&bar.mask)) < 16,
            "ink is moved, not lost"
        );
        assert_eq!(
            slanted.advance, bar.advance,
            "the slant does not widen the advance"
        );
    }

    #[test]
    fn nonsense_bytes_are_an_error_rather_than_a_panic() {
        assert!(Font::from_bytes(b"not a font at all").is_err());
    }

    // ---- emoji in text ----

    /// 10 units a character, nothing for the parts that join an emoji.
    fn joined(c: char) -> f32 {
        if is_emoji_mark(c) {
            0.0
        } else {
            10.0
        }
    }

    #[test]
    fn a_line_never_breaks_inside_an_emoji() {
        // A skin tone stays with its hand, even on a line the hand overfills.
        assert_eq!(texts(&wrap("👍🏽", 5.0, 3, &joined)), ["👍🏽"]);
        // A family stays one picture: no break after the joiner.
        let lines = wrap("ab👨\u{200D}👩", 15.0, 4, &joined);
        assert_eq!(texts(&lines), ["a", "b", "👨\u{200D}👩"]);
    }

    #[test]
    fn an_ellipsis_never_follows_a_dangling_joiner() {
        assert_eq!(ellipsise("a👨\u{200D}👩", 30.0, &joined).text, "a👨…");
        let mut cut = String::from("Trip 👨\u{200D}");
        trim_partial_emoji(&mut cut);
        assert_eq!(cut, "Trip 👨");
    }

    #[test]
    fn an_emoji_takes_one_emoji_width_and_its_joining_parts_none() {
        let Ok(font) = Font::system() else { return };
        for mark in ['\u{FE0F}', '\u{200D}', '\u{1F3FD}', '\u{20E3}', '\u{E0067}'] {
            assert_eq!(font.advance(mark, 20.0), 0.0, "U+{:04X}", mark as u32);
        }
        assert_eq!(font.advance('🎉', 20.0), 20.0 * EMOJI_ADVANCE);
        assert_eq!(measure("👍🏽", &font, 20.0), 20.0 * EMOJI_ADVANCE);
        // Letters, and a symbol the face has, keep their own widths.
        assert!(font.advance('H', 20.0) < 20.0);
        assert!(font.advance('©', 20.0) < 20.0 * EMOJI_ADVANCE);
    }

    #[cfg(windows)]
    mod drawn {
        use super::super::*;
        use crate::paint::{Canvas, Color};

        const INK: Color = Color {
            r: 0x2B,
            g: 0x21,
            b: 0x09,
            a: 0xFF,
        };

        /// `text` drawn at 20 px on a clear canvas, and where its pen ended.
        fn drawn(font: &Font, text: &str) -> (Canvas, f32) {
            let mut canvas = Canvas::new(160, 40);
            let end = draw_run(&mut canvas, text, 4.0, 28.0, font, 20.0, INK, 0.0);
            (canvas, end)
        }

        /// Columns `from..to` hold a pixel that is opaque and plainly coloured.
        fn coloured(canvas: &Canvas, from: f32, to: f32, hue: fn(u32, u32, u32) -> bool) -> bool {
            (from.max(0.0) as u32..(to as u32).min(canvas.width())).any(|x| {
                (0..canvas.height()).any(|y| {
                    let p = canvas.pixel_at(x, y);
                    let (a, r, g, b) = (p >> 24, (p >> 16) & 0xFF, (p >> 8) & 0xFF, p & 0xFF);
                    a > 0xC0 && hue(r, g, b)
                })
            })
        }

        #[test]
        fn an_emoji_in_text_is_drawn_in_colour_by_windows_not_as_a_box() {
            let Ok(font) = Font::system() else { return };
            let (canvas, end) = drawn(&font, "a💙b");
            assert_eq!(end, 4.0 + measure("a💙b", &font, 20.0));
            let from = 4.0 + font.advance('a', 20.0);
            let to = from + 20.0 * EMOJI_ADVANCE;
            let blue = |r: u32, g: u32, b: u32| b > r + 60 && b > g + 30;
            assert!(coloured(&canvas, from, to, blue), "the heart is blue");
            assert!(
                !coloured(&canvas, to + 1.0, 160.0, blue),
                "and only where it is"
            );
        }

        #[test]
        fn a_heart_asked_for_as_an_emoji_is_red_and_a_skin_tone_joins_its_hand() {
            let Ok(font) = Font::system() else { return };
            let red = |r: u32, g: u32, b: u32| r > g + 80 && r > b + 80;
            let (heart, _) = drawn(&font, "❤\u{FE0F}");
            assert!(coloured(&heart, 0.0, 160.0, red), "a red heart");
            // One hand, toned: the swatch is not drawn after it as well.
            let (hand, end) = drawn(&font, "👍🏽");
            assert_eq!(end, 4.0 + 20.0 * EMOJI_ADVANCE);
            let skin = |r: u32, g: u32, b: u32| r > b + 40 && g > b + 10;
            assert!(coloured(&hand, 0.0, end, skin), "a toned hand");
            assert!(
                !coloured(&hand, end + 1.0, 160.0, |_, _, _| true),
                "nothing after it"
            );
        }

        #[test]
        fn a_dimmed_line_dims_its_emoji_too() {
            let Ok(font) = Font::system() else { return };
            let mut canvas = Canvas::new(60, 40);
            draw_run(
                &mut canvas,
                "💙",
                4.0,
                28.0,
                &font,
                20.0,
                INK.with_opacity(0.4),
                0.0,
            );
            let strongest = canvas.pixels().iter().map(|p| p >> 24).max().unwrap();
            assert!((0x50..=0x70).contains(&strongest), "alpha {strongest:#x}");
        }
    }

    trait ConcatText {
        fn concat_text(&self) -> String;
    }

    impl ConcatText for Vec<Line> {
        fn concat_text(&self) -> String {
            self.iter().map(|l| l.text.as_str()).collect()
        }
    }
}
