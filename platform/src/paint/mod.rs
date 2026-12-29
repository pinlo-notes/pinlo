//! Software rasterisation for the surfaces Pinlo draws itself.
//!
//! Nothing in here calls the operating system. That is what lets the pixels the
//! overlay shows be asserted on in `cargo test` on any host, and it is the only
//! reason ADR 0001's "author the note visuals twice" cost is affordable — the
//! native half is ordinary, testable Rust rather than a Win32 drawing session.

#[cfg(test)]
mod audit;
pub mod canvas;
pub mod card;
pub mod clay;
pub mod drawer;
pub mod fonts;
#[cfg(test)]
mod hostile;
pub mod markdown;
pub mod menu;
pub mod note;
pub mod palette;
pub mod peek;
pub mod status;
pub mod text;

pub use canvas::{Bounds, Canvas, Color};
pub use card::{layout_card, layout_pictures, CardLayout, PictureLayout};
pub use clay::Clay;
pub use drawer::{layout_tip, paint_drawer, paint_tip, DrawerLook, Tip};
pub use fonts::{Face, FontSet};
pub use note::{
    emoji_box, initials, is_text_face, paint_notes, square_width, EmojiImage, NoteVisual, OpenCard,
    OverlayScene, Picture, SQUARE_SIZE,
};
pub use palette::{default_color, PaletteColor, DEFAULT_NOTE_COLOR, NOTE_COLORS};
pub use peek::{BandIcon, BandPart, PeekContent, PeekItem, PeekPlacement, PeekSource};
pub use status::StatusCard;
pub use text::{Font, Line};

/// Test-only: writes a canvas over a flat background as a BMP, so a painter's
/// output can be put beside the drawings (`PINLO_SNAPSHOTS=<dir>` and the
/// ignored `snapshot_*` tests).
#[cfg(test)]
pub(crate) mod snapshot {
    use super::Canvas;

    pub fn write_bmp(canvas: &Canvas, background: (u8, u8, u8), name: &str) {
        let Ok(dir) = std::env::var("PINLO_SNAPSHOTS") else {
            return;
        };
        let (w, h) = (canvas.width() as usize, canvas.height() as usize);
        let row = (w * 3).div_ceil(4) * 4;
        let mut out = Vec::with_capacity(54 + row * h);
        let size = (54 + row * h) as u32;
        out.extend_from_slice(b"BM");
        out.extend_from_slice(&size.to_le_bytes());
        out.extend_from_slice(&[0; 4]);
        out.extend_from_slice(&54u32.to_le_bytes());
        out.extend_from_slice(&40u32.to_le_bytes());
        out.extend_from_slice(&(w as i32).to_le_bytes());
        out.extend_from_slice(&(h as i32).to_le_bytes());
        out.extend_from_slice(&1u16.to_le_bytes());
        out.extend_from_slice(&24u16.to_le_bytes());
        out.extend_from_slice(&[0; 24]);
        for y in (0..h).rev() {
            let start = out.len();
            for x in 0..w {
                let p = canvas.pixel_at(x as u32, y as u32);
                let a = (p >> 24) & 0xFF;
                // Premultiplied over the background.
                let over = |c: u32, bg: u8| (c + (bg as u32 * (255 - a)) / 255).min(255) as u8;
                out.push(over(p & 0xFF, background.2));
                out.push(over((p >> 8) & 0xFF, background.1));
                out.push(over((p >> 16) & 0xFF, background.0));
            }
            out.resize(start + row, 0);
        }
        let _ = std::fs::write(std::path::Path::new(&dir).join(format!("{name}.bmp")), out);
    }
}
