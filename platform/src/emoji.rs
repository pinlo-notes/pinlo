//! A note's emoji, drawn in colour for its desktop square:
//! an emoji, or a kaomoji such as `(｀・ω・´)` or a classic `:-)`, which are
//! drawn bold in the paper's ink, on a longer square when they are long
//! (`paint::square_width`), and shrunk to fit it.
//!
//! The squares are painted with `fontdue`, which has no colour
//! glyphs, so an emoji is rendered by Windows itself: DirectWrite with Segoe
//! UI Emoji, colour fonts on, through Direct2D into a WIC bitmap in the
//! canvas's own format (premultiplied BGRA). Each emoji is rendered once per
//! size and kept. Anywhere this cannot work (another platform, a failure),
//! [`emoji_image`] answers `None` and the square keeps its two letters.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};

use crate::paint::canvas::{Canvas, Color};

/// Each emoji, box and ink drawn so far; `None` remembers one that cannot be.
type Drawn = HashMap<(String, u32, u32, u32), Option<Arc<Canvas>>>;

/// `emoji` drawn to fit a `width` × `height` box (`paint::emoji_box`), or
/// `None` to fall back to the letters. A colour emoji keeps its own colours;
/// text (a kaomoji, a classic emoticon) is drawn bold in `ink`, the paper's
/// (bold reads better at this size).
pub fn emoji_image(emoji: &str, width: u32, height: u32, ink: Color) -> Option<Arc<Canvas>> {
    if emoji.trim().is_empty() || width == 0 || height == 0 || width > 1024 || height > 512 {
        return None;
    }
    static CACHE: OnceLock<Mutex<Drawn>> = OnceLock::new();
    let cache = CACHE.get_or_init(|| Mutex::new(HashMap::new()));
    let packed = (ink.a as u32) << 24 | (ink.r as u32) << 16 | (ink.g as u32) << 8 | ink.b as u32;
    let key = (emoji.to_string(), width, height, packed);
    if let Some(hit) = cache.lock().unwrap_or_else(|e| e.into_inner()).get(&key) {
        return hit.clone();
    }
    let bold = crate::paint::is_text_face(emoji);
    let image = render(emoji, width, height, ink, bold).map(Arc::new);
    cache
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .insert(key, image.clone());
    image
}

#[cfg(windows)]
fn render(emoji: &str, width: u32, height: u32, ink: Color, bold: bool) -> Option<Canvas> {
    windows_impl::render(emoji, width, height, ink, bold)
        .ok()
        .flatten()
}

#[cfg(windows)]
mod windows_impl {
    use windows::core::w;
    use windows::Win32::Graphics::Direct2D::Common::{
        D2D1_ALPHA_MODE_PREMULTIPLIED, D2D1_COLOR_F, D2D1_PIXEL_FORMAT, D2D_RECT_F,
    };
    use windows::Win32::Graphics::Direct2D::{
        D2D1CreateFactory, ID2D1Factory, D2D1_DRAW_TEXT_OPTIONS_ENABLE_COLOR_FONT,
        D2D1_FACTORY_TYPE_SINGLE_THREADED, D2D1_FEATURE_LEVEL_DEFAULT,
        D2D1_RENDER_TARGET_PROPERTIES, D2D1_RENDER_TARGET_TYPE_DEFAULT,
        D2D1_RENDER_TARGET_USAGE_NONE,
    };
    use windows::Win32::Graphics::DirectWrite::{
        DWriteCreateFactory, IDWriteFactory, IDWriteTextFormat, DWRITE_FACTORY_TYPE_SHARED,
        DWRITE_FONT_STRETCH_NORMAL, DWRITE_FONT_STYLE_NORMAL, DWRITE_FONT_WEIGHT_BOLD,
        DWRITE_FONT_WEIGHT_NORMAL, DWRITE_MEASURING_MODE_NATURAL,
        DWRITE_PARAGRAPH_ALIGNMENT_CENTER, DWRITE_TEXT_ALIGNMENT_CENTER, DWRITE_TEXT_METRICS,
        DWRITE_WORD_WRAPPING_NO_WRAP,
    };
    use windows::Win32::Graphics::Dxgi::Common::DXGI_FORMAT_B8G8R8A8_UNORM;
    use windows::Win32::Graphics::Imaging::{
        CLSID_WICImagingFactory, GUID_WICPixelFormat32bppPBGRA, IWICImagingFactory,
        WICBitmapCacheOnDemand,
    };
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED,
    };

    use crate::paint::canvas::{Canvas, Color};

    thread_local! {
        /// COM is entered once per thread that draws an emoji (the overlay's
        /// host thread) and left for the thread's life.
        static COM: () = {
            let _ = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
        };
    }

    /// One line, centred, at `em` px, in Segoe UI Emoji with the system's
    /// font fallback (a kaomoji's symbols come from other fonts).
    unsafe fn format_at(
        dwrite: &IDWriteFactory,
        em: f32,
        bold: bool,
    ) -> windows::core::Result<IDWriteTextFormat> {
        let format = dwrite.CreateTextFormat(
            w!("Segoe UI Emoji"),
            None,
            if bold {
                DWRITE_FONT_WEIGHT_BOLD
            } else {
                DWRITE_FONT_WEIGHT_NORMAL
            },
            DWRITE_FONT_STYLE_NORMAL,
            DWRITE_FONT_STRETCH_NORMAL,
            em,
            w!("en-us"),
        )?;
        format.SetTextAlignment(DWRITE_TEXT_ALIGNMENT_CENTER)?;
        format.SetParagraphAlignment(DWRITE_PARAGRAPH_ALIGNMENT_CENTER)?;
        format.SetWordWrapping(DWRITE_WORD_WRAPPING_NO_WRAP)?;
        Ok(format)
    }

    pub fn render(
        emoji: &str,
        width: u32,
        height: u32,
        ink: Color,
        bold: bool,
    ) -> windows::core::Result<Option<Canvas>> {
        COM.with(|_| ());
        unsafe {
            let wic: IWICImagingFactory =
                CoCreateInstance(&CLSID_WICImagingFactory, None, CLSCTX_INPROC_SERVER)?;
            let bitmap = wic.CreateBitmap(
                width,
                height,
                &GUID_WICPixelFormat32bppPBGRA,
                WICBitmapCacheOnDemand,
            )?;
            let d2d: ID2D1Factory = D2D1CreateFactory(D2D1_FACTORY_TYPE_SINGLE_THREADED, None)?;
            let properties = D2D1_RENDER_TARGET_PROPERTIES {
                r#type: D2D1_RENDER_TARGET_TYPE_DEFAULT,
                pixelFormat: D2D1_PIXEL_FORMAT {
                    format: DXGI_FORMAT_B8G8R8A8_UNORM,
                    alphaMode: D2D1_ALPHA_MODE_PREMULTIPLIED,
                },
                dpiX: 96.0,
                dpiY: 96.0,
                usage: D2D1_RENDER_TARGET_USAGE_NONE,
                minLevel: D2D1_FEATURE_LEVEL_DEFAULT,
            };
            let target = d2d.CreateWicBitmapRenderTarget(&bitmap, &properties)?;
            let dwrite: IDWriteFactory = DWriteCreateFactory(DWRITE_FACTORY_TYPE_SHARED)?;
            let text: Vec<u16> = emoji.encode_utf16().collect();
            // The em a little under the box, so one emoji's side bearings and
            // descent stay inside it; text wider than that (a kaomoji, a
            // classic `:-)`) is measured and shrunk until it fits.
            let em = height as f32 * 0.78;
            let mut format = format_at(&dwrite, em, bold)?;
            let layout = dwrite.CreateTextLayout(&text, &format, 4096.0, 4096.0)?;
            let mut metrics = DWRITE_TEXT_METRICS::default();
            layout.GetMetrics(&mut metrics)?;
            let fit = (width as f32 * 0.94 / metrics.widthIncludingTrailingWhitespace.max(1.0))
                .min(height as f32 * 0.94 / metrics.height.max(1.0))
                .min(1.0);
            if fit < 1.0 {
                format = format_at(&dwrite, (em * fit).max(1.0), bold)?;
            }
            let ink = D2D1_COLOR_F {
                r: ink.r as f32 / 255.0,
                g: ink.g as f32 / 255.0,
                b: ink.b as f32 / 255.0,
                a: 1.0,
            };
            let brush = target.CreateSolidColorBrush(&ink, None)?;
            let rect = D2D_RECT_F {
                left: 0.0,
                top: 0.0,
                right: width as f32,
                bottom: height as f32,
            };
            target.BeginDraw();
            target.Clear(Some(&D2D1_COLOR_F {
                r: 0.0,
                g: 0.0,
                b: 0.0,
                a: 0.0,
            }));
            target.DrawText(
                &text,
                &format,
                &rect,
                &brush,
                D2D1_DRAW_TEXT_OPTIONS_ENABLE_COLOR_FONT,
                DWRITE_MEASURING_MODE_NATURAL,
            );
            target.EndDraw(None, None)?;

            let stride = width * 4;
            let mut bytes = vec![0u8; (stride * height) as usize];
            bitmap.CopyPixels(std::ptr::null(), stride, &mut bytes)?;
            let pixels: Vec<u32> = bytes
                .as_chunks::<4>()
                .0
                .iter()
                .map(|p| u32::from_le_bytes(*p))
                .collect();
            if pixels.iter().all(|p| p >> 24 == 0) {
                // Nothing drawn (no such glyph): the letters instead.
                return Ok(None);
            }
            Ok(Some(Canvas::from_pixels(width, height, pixels)))
        }
    }
}

/// Opens the system's emoji picker at the text field that has the focus
/// (clicking a note's emoji field opens it). On
/// Windows that is the emoji panel, opened as Win + . opens it.
///
/// The keys go to whichever window is in front, so they are sent only when
/// that window is one of Pinlo's own (the field was just clicked there);
/// otherwise this refuses and sends nothing.
pub fn open_emoji_panel() -> Result<(), String> {
    #[cfg(windows)]
    {
        panel::open()
    }
}

#[cfg(windows)]
mod panel {
    use windows::Win32::System::Threading::GetCurrentProcessId;
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYBD_EVENT_FLAGS, KEYEVENTF_KEYUP,
        VIRTUAL_KEY, VK_LWIN, VK_OEM_PERIOD,
    };
    use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId};

    pub fn open() -> Result<(), String> {
        unsafe {
            let front = GetForegroundWindow();
            let mut pid = 0u32;
            GetWindowThreadProcessId(front, Some(&mut pid));
            if front.0.is_null() || pid != GetCurrentProcessId() {
                return Err("Pinlo is not in front; no keys sent".into());
            }
            let key = |vk: VIRTUAL_KEY, up: bool| INPUT {
                r#type: INPUT_KEYBOARD,
                Anonymous: INPUT_0 {
                    ki: KEYBDINPUT {
                        wVk: vk,
                        wScan: 0,
                        dwFlags: if up {
                            KEYEVENTF_KEYUP
                        } else {
                            KEYBD_EVENT_FLAGS(0)
                        },
                        time: 0,
                        dwExtraInfo: 0,
                    },
                },
            };
            // One batch, so nothing can come between the presses and the
            // releases, and the Windows key is never left held.
            let inputs = [
                key(VK_LWIN, false),
                key(VK_OEM_PERIOD, false),
                key(VK_OEM_PERIOD, true),
                key(VK_LWIN, true),
            ];
            let sent = SendInput(&inputs, std::mem::size_of::<INPUT>() as i32);
            if sent as usize == inputs.len() {
                Ok(())
            } else {
                Err(format!(
                    "Windows took {sent} of {} key events",
                    inputs.len()
                ))
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::emoji_image;
    use crate::paint::canvas::Color;

    #[test]
    fn the_panel_is_never_opened_for_another_apps_window() {
        // Under cargo test the window in front is never this process's own.
        assert!(super::open_emoji_panel().is_err());
    }

    const INK: Color = Color {
        r: 0x2B,
        g: 0x21,
        b: 0x09,
        a: 0xFF,
    };

    #[test]
    fn nothing_to_draw_falls_back_to_the_letters() {
        assert!(emoji_image("", 32, 32, INK).is_none());
        assert!(emoji_image("🛒", 0, 32, INK).is_none());
        assert!(emoji_image("🛒", 32, 4096, INK).is_none());
    }

    #[cfg(windows)]
    #[test]
    fn a_kaomoji_and_a_classic_emoticon_fit_the_square_in_the_papers_ink() {
        for face in ["(╯°□°)╯︵ ┻━┻", "(｀・ω・´)", ":-)", "<3"] {
            let image = emoji_image(face, 48, 48, INK).unwrap_or_else(|| panic!("{face} is drawn"));
            let px = |x: u32, y: u32| image.pixels()[(y * 48 + x) as usize];
            assert!(
                image.pixels().iter().any(|p| p >> 24 > 0x80),
                "{face} has ink"
            );
            // Shrunk to fit: nothing touches the left or right edge.
            for y in 0..48 {
                assert_eq!(px(0, y) >> 24, 0, "{face} reaches the left edge");
                assert_eq!(px(47, y) >> 24, 0, "{face} reaches the right edge");
            }
            // Drawn in the ink given: the strongest pixel, un-premultiplied,
            // is near its red (0x2B), not black or white. (Thin strokes at
            // this size never reach full opacity.)
            let strongest = image
                .pixels()
                .iter()
                .copied()
                .max_by_key(|p| p >> 24)
                .unwrap();
            let alpha = (strongest >> 24) & 0xFF;
            let red = ((strongest >> 16) & 0xFF) * 255 / alpha.max(1);
            assert!(
                red.abs_diff(0x2B) < 0x20,
                "{face} in the paper's ink: red {red:#x}"
            );
        }
    }

    #[cfg(windows)]
    #[test]
    fn an_emoji_is_drawn_in_colour_on_windows() {
        let image = emoji_image("🛒", 48, 48, INK).expect("Segoe UI Emoji draws it");
        assert_eq!((image.width(), image.height()), (48, 48));
        let opaque: Vec<u32> = image
            .pixels()
            .iter()
            .copied()
            .filter(|p| p >> 24 == 0xFF)
            .collect();
        assert!(!opaque.is_empty(), "it has a body");
        // Colour, not a black outline: some opaque pixel is not grey.
        assert!(
            opaque.iter().any(|p| {
                let (r, g, b) = ((p >> 16) & 0xFF, (p >> 8) & 0xFF, p & 0xFF);
                r.abs_diff(g) > 30 || g.abs_diff(b) > 30
            }),
            "drawn in colour"
        );
        // Kept: the same image the second time.
        let again = emoji_image("🛒", 48, 48, INK).unwrap();
        assert!(std::sync::Arc::ptr_eq(&image, &again));
    }
}
