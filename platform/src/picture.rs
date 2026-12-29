//! A note's pictures on the Unfocused desktop: decoded by
//! Windows' own imaging component (WIC) into the canvas's format
//! (premultiplied BGRA), so no image library is needed.
//!
//! Two kinds, kept apart for memory's sake:
//! - **thumbnails** for squares: decoded straight to their small size and
//!   kept (a few KB each);
//! - **sources** for open picture cards: decoded once at most
//!   [`SOURCE_SIDE`] px on the longer side and kept for the few cards that are
//!   open, then fitted to any size by [`Canvas::resampled`], so resizing a card
//!   does not read the file again.
//!
//! Anywhere this cannot work (another platform, a file that is gone or not a
//! picture) the answer is `None` and the square keeps its letters.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};

use crate::paint::canvas::Canvas;

/// The longest side a card's source picture is decoded at.
pub const SOURCE_SIDE: u32 = 1024;
/// How many sources are kept (one per open picture card, roughly).
const SOURCES_KEPT: usize = 16;
/// How many thumbnails are kept.
const THUMBS_KEPT: usize = 256;

type Kept<K> = Mutex<(u64, HashMap<K, (u64, Option<Arc<Canvas>>)>)>;

/// A small least-recently-used store.
fn remember<K: std::hash::Hash + Eq + Clone>(
    store: &Kept<K>,
    key: K,
    limit: usize,
    make: impl FnOnce() -> Option<Canvas>,
) -> Option<Arc<Canvas>> {
    {
        let mut guard = store.lock().unwrap_or_else(|e| e.into_inner());
        guard.0 += 1;
        let tick = guard.0;
        if let Some(hit) = guard.1.get_mut(&key) {
            hit.0 = tick;
            return hit.1.clone();
        }
    }
    let made = make().map(Arc::new);
    let mut guard = store.lock().unwrap_or_else(|e| e.into_inner());
    let tick = guard.0;
    if guard.1.len() >= limit {
        if let Some(oldest) = guard
            .1
            .iter()
            .min_by_key(|(_, (t, _))| *t)
            .map(|(k, _)| k.clone())
        {
            guard.1.remove(&oldest);
        }
    }
    guard.1.insert(key, (tick, made.clone()));
    made
}

/// The picture at `path`, decoded at most [`SOURCE_SIDE`] px on its longer
/// side, kept for the open cards.
pub fn source(path: &Path) -> Option<Arc<Canvas>> {
    static SOURCES: OnceLock<Kept<PathBuf>> = OnceLock::new();
    let store = SOURCES.get_or_init(|| Mutex::new((0, HashMap::new())));
    remember(store, path.to_path_buf(), SOURCES_KEPT, || {
        decode(path, SOURCE_SIDE)
    })
}

/// The picture at `path` filling a `width` × `height` box, cropped centred:
/// a square's thumbnail. Decoded small, never kept at full size.
pub fn thumbnail(path: &Path, width: u32, height: u32) -> Option<Arc<Canvas>> {
    if width == 0 || height == 0 || width > 1024 || height > 1024 {
        return None;
    }
    static THUMBS: OnceLock<Kept<(PathBuf, u32, u32)>> = OnceLock::new();
    let store = THUMBS.get_or_init(|| Mutex::new((0, HashMap::new())));
    remember(
        store,
        (path.to_path_buf(), width, height),
        THUMBS_KEPT,
        || {
            // Decoded a little over the box, so the crop still has detail.
            decode(path, width.max(height) * 2).map(|picture| picture.covering(width, height))
        },
    )
}

/// The picture at `path`, at most `longest` px on its longer side.
pub fn decode(path: &Path, longest: u32) -> Option<Canvas> {
    #[cfg(windows)]
    {
        windows_impl::decode(path, longest.max(1)).ok().flatten()
    }
}

#[cfg(windows)]
mod windows_impl {
    use std::path::Path;

    use windows::core::{GUID, HSTRING};
    use windows::Win32::Foundation::GENERIC_READ;
    use windows::Win32::Graphics::Imaging::{
        CLSID_WICImagingFactory, GUID_WICPixelFormat32bppPBGRA, IWICBitmapSource,
        IWICImagingFactory, WICBitmapDitherTypeNone, WICBitmapInterpolationModeFant,
        WICBitmapPaletteTypeMedianCut, WICDecodeMetadataCacheOnDemand,
    };
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED,
    };

    use crate::paint::canvas::Canvas;

    thread_local! {
        static COM: () = {
            let _ = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
        };
    }

    pub fn decode(path: &Path, longest: u32) -> windows::core::Result<Option<Canvas>> {
        COM.with(|_| ());
        unsafe {
            let wic: IWICImagingFactory =
                CoCreateInstance(&CLSID_WICImagingFactory, None, CLSCTX_INPROC_SERVER)?;
            let decoder = wic.CreateDecoderFromFilename(
                &HSTRING::from(path.as_os_str()),
                None,
                GENERIC_READ,
                WICDecodeMetadataCacheOnDemand,
            )?;
            let frame = decoder.GetFrame(0)?;
            let (mut w, mut h) = (0u32, 0u32);
            frame.GetSize(&mut w, &mut h)?;
            if w == 0 || h == 0 {
                return Ok(None);
            }
            let fit = (longest as f64 / w.max(h) as f64).min(1.0);
            let (tw, th) = (
                ((w as f64 * fit).round() as u32).max(1),
                ((h as f64 * fit).round() as u32).max(1),
            );
            let mut source: IWICBitmapSource = frame.into();
            if (tw, th) != (w, h) {
                let scaler = wic.CreateBitmapScaler()?;
                scaler.Initialize(&source, tw, th, WICBitmapInterpolationModeFant)?;
                source = scaler.into();
            }
            let converter = wic.CreateFormatConverter()?;
            let format: GUID = GUID_WICPixelFormat32bppPBGRA;
            converter.Initialize(
                &source,
                &format,
                WICBitmapDitherTypeNone,
                None,
                0.0,
                WICBitmapPaletteTypeMedianCut,
            )?;
            let stride = tw * 4;
            let mut bytes = vec![0u8; (stride * th) as usize];
            converter.CopyPixels(std::ptr::null(), stride, &mut bytes)?;
            let pixels: Vec<u32> = bytes
                .as_chunks::<4>()
                .0
                .iter()
                .map(|p| u32::from_le_bytes(*p))
                .collect();
            Ok(Some(Canvas::from_pixels(tw, th, pixels)))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_missing_file_is_none_not_a_panic() {
        assert!(decode(Path::new("C:/no/such/picture.png"), 64).is_none());
        assert!(thumbnail(Path::new("C:/no/such/picture.png"), 0, 10).is_none());
    }

    #[cfg(windows)]
    #[test]
    fn a_bmp_is_decoded_shrunk_and_thumbnailed() {
        // A 40 × 20 BMP: left half red, right half blue.
        let (w, h) = (40u32, 20u32);
        let mut bgra = Vec::new();
        for _y in 0..h {
            for x in 0..w {
                bgra.extend_from_slice(if x < w / 2 {
                    &[0, 0, 255, 255]
                } else {
                    &[255, 0, 0, 255]
                });
            }
        }
        let path = std::env::temp_dir().join(format!("pinlo-picture-{}.bmp", std::process::id()));
        std::fs::write(&path, crate::apps::bmp(w, h, &bgra)).unwrap();

        let full = decode(&path, 1024).expect("WIC reads a BMP");
        assert_eq!((full.width(), full.height()), (40, 20));
        let small = decode(&path, 10).unwrap();
        assert_eq!((small.width(), small.height()), (10, 5));
        let red = full.pixel_at(2, 10);
        assert_eq!(
            (red >> 16 & 0xFF, red & 0xFF),
            (255, 0),
            "red on the left: {red:#x}"
        );

        // A square thumbnail crops the middle: half red, half blue.
        let thumb = thumbnail(&path, 8, 8).unwrap();
        assert_eq!((thumb.width(), thumb.height()), (8, 8));
        assert_eq!(thumb.pixel_at(0, 4) >> 16 & 0xFF, 255);
        assert_eq!(thumb.pixel_at(7, 4) & 0xFF, 255);
        let again = thumbnail(&path, 8, 8).unwrap();
        assert!(Arc::ptr_eq(&thumb, &again), "kept");
        let _ = std::fs::remove_file(path);
    }
}
