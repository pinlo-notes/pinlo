//! A picture's size from its header (images in notes).
//!
//! A note keeps each image's width and height so a card can be laid out
//! before the picture is read. Only the header is looked at — PNG, JPEG, GIF,
//! WebP and BMP — so no image library is needed here; decoding is the
//! surfaces' job (the webview, and Windows' own imaging on the overlay).

/// The picture's (width, height) and its usual extension, or `None` if the
/// bytes are not a picture Pinlo takes.
pub fn sniff(bytes: &[u8]) -> Option<(u32, u32, &'static str)> {
    png(bytes)
        .map(|(w, h)| (w, h, "png"))
        .or_else(|| jpeg(bytes).map(|(w, h)| (w, h, "jpg")))
        .or_else(|| gif(bytes).map(|(w, h)| (w, h, "gif")))
        .or_else(|| webp(bytes).map(|(w, h)| (w, h, "webp")))
        .or_else(|| bmp(bytes).map(|(w, h)| (w, h, "bmp")))
        .filter(|&(w, h, _)| w > 0 && h > 0)
}

fn be16(b: &[u8], at: usize) -> Option<u32> {
    Some(u16::from_be_bytes([*b.get(at)?, *b.get(at + 1)?]) as u32)
}
fn be32(b: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_be_bytes(b.get(at..at + 4)?.try_into().ok()?))
}
fn le16(b: &[u8], at: usize) -> Option<u32> {
    Some(u16::from_le_bytes([*b.get(at)?, *b.get(at + 1)?]) as u32)
}
fn le24(b: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_le_bytes([
        *b.get(at)?,
        *b.get(at + 1)?,
        *b.get(at + 2)?,
        0,
    ]))
}
fn le32(b: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_le_bytes(b.get(at..at + 4)?.try_into().ok()?))
}

fn png(b: &[u8]) -> Option<(u32, u32)> {
    (b.get(..8)? == b"\x89PNG\r\n\x1a\n" && b.get(12..16)? == b"IHDR")
        .then(|| Some((be32(b, 16)?, be32(b, 20)?)))?
}

fn gif(b: &[u8]) -> Option<(u32, u32)> {
    matches!(b.get(..6)?, b"GIF87a" | b"GIF89a").then(|| Some((le16(b, 6)?, le16(b, 8)?)))?
}

fn bmp(b: &[u8]) -> Option<(u32, u32)> {
    if b.get(..2)? != b"BM" {
        return None;
    }
    let w = le32(b, 18)? as i32;
    let h = le32(b, 22)? as i32;
    Some((w.unsigned_abs(), h.unsigned_abs()))
}

fn webp(b: &[u8]) -> Option<(u32, u32)> {
    if b.get(..4)? != b"RIFF" || b.get(8..12)? != b"WEBP" {
        return None;
    }
    match b.get(12..16)? {
        b"VP8 " => Some((le16(b, 26)? & 0x3FFF, le16(b, 28)? & 0x3FFF)),
        b"VP8L" => {
            let bits = le32(b, 21)?;
            Some(((bits & 0x3FFF) + 1, ((bits >> 14) & 0x3FFF) + 1))
        }
        b"VP8X" => Some((le24(b, 24)? + 1, le24(b, 27)? + 1)),
        _ => None,
    }
}

fn jpeg(b: &[u8]) -> Option<(u32, u32)> {
    if b.get(..2)? != [0xFF, 0xD8] {
        return None;
    }
    let mut at = 2;
    loop {
        // Markers may be padded with extra 0xFF bytes.
        while *b.get(at)? == 0xFF && *b.get(at + 1)? == 0xFF {
            at += 1;
        }
        if *b.get(at)? != 0xFF {
            return None;
        }
        let marker = *b.get(at + 1)?;
        // The start-of-frame markers carry the size (not DHT, JPG, DAC).
        if (0xC0..=0xCF).contains(&marker) && !matches!(marker, 0xC4 | 0xC8 | 0xCC) {
            return Some((be16(b, at + 7)?, be16(b, at + 5)?));
        }
        if matches!(marker, 0xD8 | 0x01 | 0xD0..=0xD7) {
            at += 2;
            continue;
        }
        let length = be16(b, at + 2)? as usize;
        if length < 2 {
            return None;
        }
        at += 2 + length;
    }
}

#[cfg(test)]
mod tests {
    use super::sniff;

    #[test]
    fn each_kind_reads_its_size() {
        let mut png = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
        png.extend_from_slice(&640u32.to_be_bytes());
        png.extend_from_slice(&480u32.to_be_bytes());
        assert_eq!(sniff(&png), Some((640, 480, "png")));

        let gif = [b"GIF89a".as_slice(), &[0x20, 0x01, 0x10, 0x00]].concat();
        assert_eq!(sniff(&gif), Some((288, 16, "gif")));

        // A JPEG with an APP0 segment before its frame.
        let jpeg = [
            &[0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x04, 0x00, 0x00][..],
            &[0xFF, 0xC0, 0x00, 0x11, 0x08, 0x01, 0xE0, 0x02, 0x80],
        ]
        .concat();
        assert_eq!(sniff(&jpeg), Some((640, 480, "jpg")));

        let mut bmp = vec![0u8; 26];
        bmp[..2].copy_from_slice(b"BM");
        bmp[18..22].copy_from_slice(&100i32.to_le_bytes());
        bmp[22..26].copy_from_slice(&(-50i32).to_le_bytes());
        assert_eq!(sniff(&bmp), Some((100, 50, "bmp")));

        let mut webp = b"RIFF\0\0\0\0WEBPVP8X".to_vec();
        webp.extend_from_slice(&[0; 8]);
        webp.extend_from_slice(&[0x7F, 0x02, 0x00, 0xDF, 0x01, 0x00]);
        assert_eq!(sniff(&webp), Some((640, 480, "webp")));
    }

    #[test]
    fn anything_else_is_not_a_picture() {
        assert_eq!(sniff(b""), None);
        assert_eq!(sniff(b"hello world, not an image"), None);
        assert_eq!(sniff(&[0xFF, 0xD8, 0xFF]), None, "a cut-off JPEG");
        let mut png = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
        png.extend_from_slice(&[0; 8]);
        assert_eq!(sniff(&png), None, "no size");
    }
}
