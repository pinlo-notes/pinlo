//! A premultiplied-BGRA software canvas.
//!
//! ADR 0001 moved the overlay off the webview, which means Pinlo now owns its
//! own pixels. They are rasterised here, in ordinary Rust with no OS calls, for
//! two reasons: `UpdateLayeredWindow` wants exactly this buffer shape anyway,
//! and a paint path with no Win32 in it is one a headless Linux runner can
//! test.
//!
//! ## Pixel format
//!
//! One `u32` per pixel holding `0xAARRGGBB` with the colour channels already
//! multiplied by alpha. On a little-endian machine that is byte order
//! `B, G, R, A`, which is precisely what a top-down 32-bit `BI_RGB` DIB section
//! expects — so the buffer is handed to Windows without a conversion pass.

/// A straight (non-premultiplied) 8-bit colour.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Color {
    pub r: u8,
    pub g: u8,
    pub b: u8,
    pub a: u8,
}

impl Color {
    pub const TRANSPARENT: Color = Color::rgba(0, 0, 0, 0);

    pub const fn rgb(r: u8, g: u8, b: u8) -> Self {
        Self { r, g, b, a: 255 }
    }

    pub const fn rgba(r: u8, g: u8, b: u8, a: u8) -> Self {
        Self { r, g, b, a }
    }

    /// Parses `#rgb`, `#rrggbb` or `#rrggbbaa`. Notes carry their colour as the
    /// CSS string the UI picked, so the overlay has to read the same values the
    /// webview does rather than a second, divergent encoding.
    pub fn parse_hex(text: &str) -> Option<Color> {
        let hex = text.strip_prefix('#')?;
        let nibble = |i: usize| u8::from_str_radix(hex.get(i..i + 1)?, 16).ok();
        let byte = |i: usize| u8::from_str_radix(hex.get(i..i + 2)?, 16).ok();

        match hex.len() {
            3 => Some(Color::rgb(
                nibble(0)? * 17,
                nibble(1)? * 17,
                nibble(2)? * 17,
            )),
            6 => Some(Color::rgb(byte(0)?, byte(2)?, byte(4)?)),
            8 => Some(Color::rgba(byte(0)?, byte(2)?, byte(4)?, byte(6)?)),
            _ => None,
        }
    }

    /// Scales alpha by a 0..=1 factor. Per-note opacity is a note property, so
    /// it multiplies the colour rather than being a separate draw parameter.
    pub fn with_opacity(self, opacity: f32) -> Color {
        let scaled = (self.a as f32 * opacity.clamp(0.0, 1.0)).round();
        Color {
            a: scaled.clamp(0.0, 255.0) as u8,
            ..self
        }
    }

    /// Mixes `fraction` (0..=1) of black into the colour; alpha is untouched.
    /// Mirrors the CSS the paper look darkens its top strip with —
    /// `color-mix(in srgb, <colour> <(1 - fraction) * 100>%, black)` in
    /// `PaperNote.tsx` (`STRIP_DARKEN`).
    pub fn darkened(self, fraction: f32) -> Color {
        let keep = 1.0 - fraction.clamp(0.0, 1.0);
        let mix = |c: u8| (c as f32 * keep).round().clamp(0.0, 255.0) as u8;
        Color {
            r: mix(self.r),
            g: mix(self.g),
            b: mix(self.b),
            a: self.a,
        }
    }

    /// Perceived lightness, 0..=1, using the Rec. 601 luma weights.
    ///
    /// The overlay picks its ink from this: the palette runs from pale yellow
    /// to fairly saturated pink and a single fixed text colour is unreadable on
    /// one end or the other.
    pub fn luminance(&self) -> f32 {
        (0.299 * self.r as f32 + 0.587 * self.g as f32 + 0.114 * self.b as f32) / 255.0
    }

    /// `amount` of `self` over `base`, per channel, rounded — the arithmetic
    /// of `mixHex` in `ui/src/lib/colors.ts`, which the ink steps are made of.
    pub fn mix(self, base: Color, amount: f32) -> Color {
        let amount = amount.clamp(0.0, 1.0);
        let mix = |top: u8, bottom: u8| {
            (top as f32 * amount + bottom as f32 * (1.0 - amount)).round() as u8
        };
        Color {
            r: mix(self.r, base.r),
            g: mix(self.g, base.g),
            b: mix(self.b, base.b),
            a: self.a,
        }
    }

    /// WCAG relative luminance (the sRGB formula from 1.4.3), for contrast.
    pub fn relative_luminance(&self) -> f64 {
        let channel = |c: u8| {
            let c = c as f64 / 255.0;
            if c <= 0.03928 {
                c / 12.92
            } else {
                ((c + 0.055) / 1.055).powf(2.4)
            }
        };
        0.2126 * channel(self.r) + 0.7152 * channel(self.g) + 0.0722 * channel(self.b)
    }

    /// WCAG contrast ratio between two opaque colours.
    pub fn contrast(&self, other: Color) -> f64 {
        let (a, b) = (self.relative_luminance(), other.relative_luminance());
        (a.max(b) + 0.05) / (a.min(b) + 0.05)
    }

    fn premultiplied(&self) -> u32 {
        let a = self.a as u32;
        let mul = |c: u8| ((c as u32 * a + 127) / 255) & 0xFF;
        (a << 24) | (mul(self.r) << 16) | (mul(self.g) << 8) | mul(self.b)
    }
}

/// A rectangle in canvas-local pixels.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Bounds {
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
}

impl Bounds {
    pub const fn new(x: f32, y: f32, width: f32, height: f32) -> Self {
        Self {
            x,
            y,
            width,
            height,
        }
    }

    pub fn inset(&self, by: f32) -> Bounds {
        Bounds::new(
            self.x + by,
            self.y + by,
            (self.width - by * 2.0).max(0.0),
            (self.height - by * 2.0).max(0.0),
        )
    }
}

/// Where a canvas's pixels live: its own memory, or memory it was lent.
///  A window's canvas paints straight into the bitmap the OS shows
/// it from, a Win32 DIB section, so the overlay keeps one copy of its pixels
/// instead of two: on three screens that copy is about 41 MB.
enum Pixels {
    Owned(Vec<u32>),
    /// Memory owned by someone else, alive while the canvas is (see
    /// [`Canvas::over`]). Never freed here.
    Lent {
        ptr: std::ptr::NonNull<u32>,
        len: usize,
    },
}

// SAFETY: lent memory belongs to its canvas alone while the canvas lives
// (`Canvas::over`'s contract), as a `Vec` would: moving the canvas to another
// thread moves the only access with it, and `&Canvas` only reads.
unsafe impl Send for Pixels {}
unsafe impl Sync for Pixels {}

impl std::ops::Deref for Pixels {
    type Target = [u32];

    fn deref(&self) -> &[u32] {
        match self {
            Pixels::Owned(pixels) => pixels,
            // SAFETY: `Canvas::over`'s caller promised `len` u32s at `ptr`,
            // valid and not otherwise accessed while the canvas lives.
            Pixels::Lent { ptr, len } => unsafe { std::slice::from_raw_parts(ptr.as_ptr(), *len) },
        }
    }
}

impl std::ops::DerefMut for Pixels {
    fn deref_mut(&mut self) -> &mut [u32] {
        match self {
            Pixels::Owned(pixels) => pixels,
            // SAFETY: as `deref`; `&mut self` makes this the only access.
            Pixels::Lent { ptr, len } => unsafe {
                std::slice::from_raw_parts_mut(ptr.as_ptr(), *len)
            },
        }
    }
}

pub struct Canvas {
    width: u32,
    height: u32,
    pixels: Pixels,
}

impl Canvas {
    pub fn new(width: u32, height: u32) -> Self {
        Self {
            width,
            height,
            pixels: Pixels::Owned(vec![0; (width as usize) * (height as usize)]),
        }
    }

    /// A canvas over memory it doesn't own: `width` × `height` pixels at
    /// `ptr`, in this canvas's format (a DIB section's bits).
    /// Cleared before it is returned.
    ///
    /// # Safety
    /// `ptr` must point to `width * height` writable `u32`s that stay valid,
    /// and that nothing else reads or writes while the canvas is in use,
    /// until the canvas is dropped or replaced. Dropping it frees nothing.
    pub unsafe fn over(width: u32, height: u32, ptr: std::ptr::NonNull<u32>) -> Self {
        let mut canvas = Self {
            width,
            height,
            pixels: Pixels::Lent {
                ptr,
                len: (width as usize) * (height as usize),
            },
        };
        canvas.clear();
        canvas
    }

    /// Whether this canvas paints into lent memory.
    pub fn is_lent(&self) -> bool {
        matches!(self.pixels, Pixels::Lent { .. })
    }

    /// A canvas over pixels already in its format (premultiplied BGRA, a
    /// row after row): an emoji drawn by Windows (`paint::emoji`).
    pub fn from_pixels(width: u32, height: u32, pixels: Vec<u32>) -> Self {
        assert_eq!(pixels.len(), (width as usize) * (height as usize));
        Self {
            width,
            height,
            pixels: Pixels::Owned(pixels),
        }
    }

    pub fn width(&self) -> u32 {
        self.width
    }

    pub fn height(&self) -> u32 {
        self.height
    }

    /// Premultiplied BGRA, ready for `UpdateLayeredWindow`.
    pub fn pixels(&self) -> &[u32] {
        &self.pixels
    }

    pub fn pixels_mut(&mut self) -> &mut [u32] {
        &mut self.pixels
    }

    /// Every pixel fully transparent. The overlay repaints from scratch each
    /// frame: at a handful of notes it is far cheaper than tracking damage, and
    /// damage tracking that is subtly wrong shows up as smeared ghosts on a
    /// window the user cannot easily refresh.
    pub fn clear(&mut self) {
        self.pixels.fill(0);
    }

    pub fn pixel_at(&self, x: u32, y: u32) -> u32 {
        self.pixels[(y as usize) * (self.width as usize) + (x as usize)]
    }

    /// This canvas resampled to `width` × `height`
    /// (a picture in a note): each new pixel averages the source pixels it covers, so
    /// shrinking a picture does not shimmer; growing one repeats pixels
    /// smoothly enough for a reference that is shown at most at its own size.
    pub fn resampled(&self, width: u32, height: u32) -> Canvas {
        let (width, height) = (width.max(1), height.max(1));
        if (width, height) == (self.width, self.height) {
            return Canvas::from_pixels(width, height, self.pixels.to_vec());
        }
        let mut out = Canvas::new(width, height);
        if self.width == 0 || self.height == 0 {
            return out;
        }
        let sx = self.width as f32 / width as f32;
        let sy = self.height as f32 / height as f32;
        for y in 0..height {
            let y0 = ((y as f32 * sy) as u32).min(self.height - 1);
            let y1 = (((y + 1) as f32 * sy).ceil() as u32).clamp(y0 + 1, self.height);
            for x in 0..width {
                let x0 = ((x as f32 * sx) as u32).min(self.width - 1);
                let x1 = (((x + 1) as f32 * sx).ceil() as u32).clamp(x0 + 1, self.width);
                let mut sum = [0u32; 4];
                for row in y0..y1 {
                    let base = (row * self.width) as usize;
                    for p in &self.pixels[base + x0 as usize..base + x1 as usize] {
                        sum[0] += p >> 24;
                        sum[1] += p >> 16 & 0xFF;
                        sum[2] += p >> 8 & 0xFF;
                        sum[3] += p & 0xFF;
                    }
                }
                let n = (y1 - y0) * (x1 - x0);
                let avg = |v: u32| (v + n / 2) / n;
                out.pixels[(y * width + x) as usize] =
                    avg(sum[0]) << 24 | avg(sum[1]) << 16 | avg(sum[2]) << 8 | avg(sum[3]);
            }
        }
        out
    }

    /// Rounds this canvas's corners to `radius` (premultiplied, so every
    /// channel fades): a picture inside a rounded paper. `top` / `bottom`
    /// say which corners.
    pub fn round_corners(&mut self, radius: f32, top: bool, bottom: bool) {
        let r = radius
            .min(self.width as f32 / 2.0)
            .min(self.height as f32 / 2.0);
        if r <= 0.0 {
            return;
        }
        let reach = r.ceil() as u32;
        let (w, h) = (self.width, self.height);
        let mut fade = |x: u32, y: u32, cx: f32, cy: f32| {
            let (dx, dy) = (x as f32 + 0.5 - cx, y as f32 + 0.5 - cy);
            let cover = (r - (dx * dx + dy * dy).sqrt() + 0.5).clamp(0.0, 1.0);
            if cover < 1.0 {
                let p = &mut self.pixels[(y * w + x) as usize];
                let scale = |c: u32| ((c as f32) * cover).round() as u32;
                *p = scale(*p >> 24) << 24
                    | scale(*p >> 16 & 0xFF) << 16
                    | scale(*p >> 8 & 0xFF) << 8
                    | scale(*p & 0xFF);
            }
        };
        for y in 0..reach.min(h) {
            for x in 0..reach.min(w) {
                if top {
                    fade(x, y, r, r);
                    fade(w - 1 - x, y, w as f32 - r, r);
                }
                if bottom {
                    fade(x, h - 1 - y, r, h as f32 - r);
                    fade(w - 1 - x, h - 1 - y, w as f32 - r, h as f32 - r);
                }
            }
        }
    }

    /// The `width` × `height` part of this canvas at (`x`, `y`), clipped to it.
    pub fn cropped(&self, x: u32, y: u32, width: u32, height: u32) -> Canvas {
        let x = x.min(self.width);
        let y = y.min(self.height);
        let width = width.min(self.width - x);
        let height = height.min(self.height - y);
        let mut pixels = Vec::with_capacity((width * height) as usize);
        for row in y..y + height {
            let base = (row * self.width + x) as usize;
            pixels.extend_from_slice(&self.pixels[base..base + width as usize]);
        }
        Canvas::from_pixels(width, height, pixels)
    }

    /// This canvas scaled to fill `width` × `height` and cropped to it,
    /// centred: a picture as a thumbnail.
    pub fn covering(&self, width: u32, height: u32) -> Canvas {
        let (width, height) = (width.max(1), height.max(1));
        if self.width == 0 || self.height == 0 {
            return Canvas::new(width, height);
        }
        let want = width as f32 / height as f32;
        let have = self.width as f32 / self.height as f32;
        let (cw, ch) = if have > want {
            (
                ((self.height as f32) * want).round().max(1.0) as u32,
                self.height,
            )
        } else {
            (
                self.width,
                ((self.width as f32) / want).round().max(1.0) as u32,
            )
        };
        self.cropped((self.width - cw) / 2, (self.height - ch) / 2, cw, ch)
            .resampled(width, height)
    }

    /// Source-over blend of one already-premultiplied pixel, scaled by
    /// `coverage` (0..=1) for antialiasing.
    pub fn blend(&mut self, x: i32, y: i32, premultiplied: u32, coverage: f32) {
        if coverage <= 0.0 || x < 0 || y < 0 || x >= self.width as i32 || y >= self.height as i32 {
            return;
        }

        let cov = coverage.min(1.0);
        let scale = |c: u32| ((c as f32) * cov).round() as u32;
        let sa = scale(premultiplied >> 24 & 0xFF);
        if sa == 0 && cov < 1.0 {
            // A fully transparent source contributes nothing; skipping keeps
            // the common "nothing here" pixel free.
            if premultiplied & 0x00FF_FFFF == 0 {
                return;
            }
        }
        let sr = scale(premultiplied >> 16 & 0xFF);
        let sg = scale(premultiplied >> 8 & 0xFF);
        let sb = scale(premultiplied & 0xFF);

        let index = (y as usize) * (self.width as usize) + (x as usize);
        let dst = self.pixels[index];
        let inv = 255 - sa;
        let over = |s: u32, d: u32| (s + (d * inv + 127) / 255).min(255);

        self.pixels[index] = (over(sa, dst >> 24 & 0xFF) << 24)
            | (over(sr, dst >> 16 & 0xFF) << 16)
            | (over(sg, dst >> 8 & 0xFF) << 8)
            | over(sb, dst & 0xFF);
    }

    /// Antialiased rounded rectangle, via the signed distance to the shape.
    ///
    /// A distance field rather than supersampling because the corner radius the
    /// overlay uses is large relative to the card, so corner quality is what a
    /// note actually looks like, and an SDF is exact at any radius for the same
    /// cost per pixel.
    pub fn fill_rounded_rect(&mut self, bounds: Bounds, radius: f32, color: Color) {
        if color.a == 0 || bounds.width <= 0.0 || bounds.height <= 0.0 {
            return;
        }

        let premultiplied = color.premultiplied();
        let radius = radius
            .min(bounds.width / 2.0)
            .min(bounds.height / 2.0)
            .max(0.0);

        let half_w = bounds.width / 2.0;
        let half_h = bounds.height / 2.0;
        let cx = bounds.x + half_w;
        let cy = bounds.y + half_h;

        // One pixel of slack so the antialiased edge is not clipped.
        let x0 = (bounds.x - 1.0).floor().max(0.0) as i32;
        let y0 = (bounds.y - 1.0).floor().max(0.0) as i32;
        let x1 = (bounds.x + bounds.width + 1.0)
            .ceil()
            .min(self.width as f32) as i32;
        let y1 = (bounds.y + bounds.height + 1.0)
            .ceil()
            .min(self.height as f32) as i32;

        for y in y0..y1 {
            for x in x0..x1 {
                let px = (x as f32 + 0.5) - cx;
                let py = (y as f32 + 0.5) - cy;
                let qx = px.abs() - (half_w - radius);
                let qy = py.abs() - (half_h - radius);
                let outside = (qx.max(0.0).powi(2) + qy.max(0.0).powi(2)).sqrt();
                let distance = qx.max(qy).min(0.0) + outside - radius;

                self.blend(x, y, premultiplied, (0.5 - distance).clamp(0.0, 1.0));
            }
        }
    }

    /// A rounded rectangle whose edge fades out over `softness` pixels — a
    /// drop shadow without a blur pass. The overlay repaints whole frames, and
    /// a real Gaussian over a virtual-desktop-sized buffer is the one thing
    /// here that would show in the idle-CPU budget.
    pub fn fill_soft_rect(&mut self, bounds: Bounds, radius: f32, softness: f32, color: Color) {
        if color.a == 0 || bounds.width <= 0.0 || bounds.height <= 0.0 {
            return;
        }
        let premultiplied = color.premultiplied();
        let soft = softness.max(0.5);
        let radius = radius
            .min(bounds.width / 2.0)
            .min(bounds.height / 2.0)
            .max(0.0);
        let (half_w, half_h) = (bounds.width / 2.0, bounds.height / 2.0);
        let (cx, cy) = (bounds.x + half_w, bounds.y + half_h);
        let x0 = (bounds.x - soft - 1.0).floor().max(0.0) as i32;
        let y0 = (bounds.y - soft - 1.0).floor().max(0.0) as i32;
        let x1 = (bounds.x + bounds.width + soft + 1.0)
            .ceil()
            .min(self.width as f32) as i32;
        let y1 = (bounds.y + bounds.height + soft + 1.0)
            .ceil()
            .min(self.height as f32) as i32;
        for y in y0..y1 {
            for x in x0..x1 {
                let px = (x as f32 + 0.5) - cx;
                let py = (y as f32 + 0.5) - cy;
                let qx = px.abs() - (half_w - radius);
                let qy = py.abs() - (half_h - radius);
                let outside = (qx.max(0.0).powi(2) + qy.max(0.0).powi(2)).sqrt();
                let distance = qx.max(qy).min(0.0) + outside - radius;
                // Half the fade inside the edge, half outside; smoothstep.
                let t = (0.5 - distance / soft).clamp(0.0, 1.0);
                self.blend(x, y, premultiplied, t * t * (3.0 - 2.0 * t));
            }
        }
    }

    /// The outline of a rounded rectangle, `width` thick and centred on its
    /// edge, from the same signed distance as [`Canvas::fill_rounded_rect`].
    /// `softness` above 1 fades the stroke's sides out over that many pixels
    /// (a glow); 1 is an ordinary antialiased line.
    pub fn stroke_rounded_rect(
        &mut self,
        bounds: Bounds,
        radius: f32,
        width: f32,
        softness: f32,
        color: Color,
    ) {
        if color.a == 0 || width <= 0.0 || bounds.width <= 0.0 || bounds.height <= 0.0 {
            return;
        }
        let premultiplied = color.premultiplied();
        let soft = softness.max(1.0);
        let radius = radius
            .min(bounds.width / 2.0)
            .min(bounds.height / 2.0)
            .max(0.0);
        let half = width / 2.0;
        let reach = half + soft + 1.0;
        let (half_w, half_h) = (bounds.width / 2.0, bounds.height / 2.0);
        let (cx, cy) = (bounds.x + half_w, bounds.y + half_h);
        let x0 = (bounds.x - reach).floor().max(0.0) as i32;
        let y0 = (bounds.y - reach).floor().max(0.0) as i32;
        let x1 = (bounds.x + bounds.width + reach)
            .ceil()
            .min(self.width as f32) as i32;
        let y1 = (bounds.y + bounds.height + reach)
            .ceil()
            .min(self.height as f32) as i32;
        for y in y0..y1 {
            for x in x0..x1 {
                let px = (x as f32 + 0.5) - cx;
                let py = (y as f32 + 0.5) - cy;
                let qx = px.abs() - (half_w - radius);
                let qy = py.abs() - (half_h - radius);
                let outside = (qx.max(0.0).powi(2) + qy.max(0.0).powi(2)).sqrt();
                let distance = qx.max(qy).min(0.0) + outside - radius;
                let from_line = distance.abs() - half;
                let t = (0.5 - from_line / soft).clamp(0.0, 1.0);
                let coverage = if soft > 1.0 {
                    t * t * (3.0 - 2.0 * t)
                } else {
                    t
                };
                self.blend(x, y, premultiplied, coverage);
            }
        }
    }

    /// An antialiased line from `from` to `to`, `width` thick with round
    /// ends — what the native icons (the bell, a tick, a strike) are drawn of.
    pub fn fill_capsule(&mut self, from: (f32, f32), to: (f32, f32), width: f32, color: Color) {
        if color.a == 0 || width <= 0.0 {
            return;
        }
        let premultiplied = color.premultiplied();
        let r = width / 2.0;
        let (ax, ay) = from;
        let (bx, by) = to;
        let x0 = (ax.min(bx) - r - 1.0).floor().max(0.0) as i32;
        let y0 = (ay.min(by) - r - 1.0).floor().max(0.0) as i32;
        let x1 = (ax.max(bx) + r + 1.0).ceil().min(self.width as f32) as i32;
        let y1 = (ay.max(by) + r + 1.0).ceil().min(self.height as f32) as i32;
        let (dx, dy) = (bx - ax, by - ay);
        let len2 = (dx * dx + dy * dy).max(f32::EPSILON);
        for y in y0..y1 {
            for x in x0..x1 {
                let (px, py) = (x as f32 + 0.5 - ax, y as f32 + 0.5 - ay);
                let t = ((px * dx + py * dy) / len2).clamp(0.0, 1.0);
                let (ex, ey) = (px - dx * t, py - dy * t);
                let distance = (ex * ex + ey * ey).sqrt() - r;
                self.blend(x, y, premultiplied, (0.5 - distance).clamp(0.0, 1.0));
            }
        }
    }

    /// An antialiased line through `points`, `width` thick with round ends and
    /// joins. Drawn as one shape, so its joins are no darker than the rest,
    /// which a chain of capsules' overlapping soft edges would be.
    pub fn stroke_path(&mut self, points: &[(f32, f32)], width: f32, color: Color) {
        if color.a == 0 || width <= 0.0 || points.is_empty() {
            return;
        }
        let premultiplied = color.premultiplied();
        let r = width / 2.0;
        let (mut left, mut top) = (f32::MAX, f32::MAX);
        let (mut right, mut bottom) = (f32::MIN, f32::MIN);
        for (x, y) in points {
            (left, right) = (left.min(*x), right.max(*x));
            (top, bottom) = (top.min(*y), bottom.max(*y));
        }
        let x0 = (left - r - 1.0).floor().max(0.0) as i32;
        let y0 = (top - r - 1.0).floor().max(0.0) as i32;
        let x1 = (right + r + 1.0).ceil().min(self.width as f32) as i32;
        let y1 = (bottom + r + 1.0).ceil().min(self.height as f32) as i32;
        let to_segment = |x: f32, y: f32, a: (f32, f32), b: (f32, f32)| {
            let (dx, dy) = (b.0 - a.0, b.1 - a.1);
            let (px, py) = (x - a.0, y - a.1);
            let len2 = (dx * dx + dy * dy).max(f32::EPSILON);
            let t = ((px * dx + py * dy) / len2).clamp(0.0, 1.0);
            (px - dx * t).hypot(py - dy * t)
        };
        for y in y0..y1 {
            for x in x0..x1 {
                let (px, py) = (x as f32 + 0.5, y as f32 + 0.5);
                let nearest = points
                    .windows(2)
                    .map(|pair| to_segment(px, py, pair[0], pair[1]))
                    .fold(f32::MAX, f32::min);
                self.blend(x, y, premultiplied, (0.5 - (nearest - r)).clamp(0.0, 1.0));
            }
        }
    }

    /// An antialiased triangle — the Drawer tooltip's tail. Coverage is the
    /// distance to the nearest edge, as `fill_rounded_rect`'s is to its shape.
    pub fn fill_triangle(&mut self, a: (f32, f32), b: (f32, f32), c: (f32, f32), color: Color) {
        if color.a == 0 {
            return;
        }
        let premultiplied = color.premultiplied();
        // Wound counter-clockwise in screen space, so "inside" is positive.
        let area = (b.0 - a.0) * (c.1 - a.1) - (b.1 - a.1) * (c.0 - a.0);
        let (a, b, c) = if area < 0.0 { (a, c, b) } else { (a, b, c) };
        let edge = |p: (f32, f32), q: (f32, f32), x: f32, y: f32| {
            let (dx, dy) = (q.0 - p.0, q.1 - p.1);
            let length = (dx * dx + dy * dy).sqrt().max(f32::EPSILON);
            (dx * (y - p.1) - dy * (x - p.0)) / length
        };
        let x0 = (a.0.min(b.0).min(c.0) - 1.0).floor().max(0.0) as i32;
        let y0 = (a.1.min(b.1).min(c.1) - 1.0).floor().max(0.0) as i32;
        let x1 = (a.0.max(b.0).max(c.0) + 1.0).ceil().min(self.width as f32) as i32;
        let y1 = (a.1.max(b.1).max(c.1) + 1.0).ceil().min(self.height as f32) as i32;
        for y in y0..y1 {
            for x in x0..x1 {
                let (px, py) = (x as f32 + 0.5, y as f32 + 0.5);
                let inside = edge(a, b, px, py)
                    .min(edge(b, c, px, py))
                    .min(edge(c, a, px, py));
                self.blend(x, y, premultiplied, (inside + 0.5).clamp(0.0, 1.0));
            }
        }
    }

    /// An almond — the overlap of two circles — `width` across and `height`
    /// tall, centred on (`cx`, `cy`): the Drawer's eye.
    pub fn fill_lens(&mut self, cx: f32, cy: f32, width: f32, height: f32, color: Color) {
        if color.a == 0 || width <= 0.0 || height <= 0.0 {
            return;
        }
        let premultiplied = color.premultiplied();
        let (half_w, sag) = (width / 2.0, height / 2.0);
        // A circle through both tips and one apex.
        let radius = (half_w * half_w + sag * sag) / (2.0 * sag);
        let offset = radius - sag;
        let x0 = (cx - half_w - 1.0).floor().max(0.0) as i32;
        let y0 = (cy - sag - 1.0).floor().max(0.0) as i32;
        let x1 = (cx + half_w + 1.0).ceil().min(self.width as f32) as i32;
        let y1 = (cy + sag + 1.0).ceil().min(self.height as f32) as i32;
        for y in y0..y1 {
            for x in x0..x1 {
                let (px, py) = (x as f32 + 0.5 - cx, y as f32 + 0.5 - cy);
                let upper = (px * px + (py - offset).powi(2)).sqrt() - radius;
                let lower = (px * px + (py + offset).powi(2)).sqrt() - radius;
                let distance = upper.max(lower);
                self.blend(x, y, premultiplied, (0.5 - distance).clamp(0.0, 1.0));
            }
        }
    }

    /// The outline of a rounded rectangle in dashes, `dash` on and `gap` off,
    /// walked along the perimeter (corners included), `width` thick.
    #[allow(clippy::too_many_arguments)]
    pub fn stroke_dashed_rounded_rect(
        &mut self,
        bounds: Bounds,
        radius: f32,
        width: f32,
        dash: f32,
        gap: f32,
        color: Color,
    ) {
        let radius = radius
            .min(bounds.width / 2.0)
            .min(bounds.height / 2.0)
            .max(0.0);
        let path = rounded_rect_path(bounds, radius);
        let period = (dash + gap).max(1.0);
        let mut walked = 0.0f32;
        for pair in path.windows(2) {
            let (a, b) = (pair[0], pair[1]);
            let length = ((b.0 - a.0).powi(2) + (b.1 - a.1).powi(2)).sqrt();
            if length == 0.0 {
                continue;
            }
            let at = |d: f32| {
                (
                    a.0 + (b.0 - a.0) * d / length,
                    a.1 + (b.1 - a.1) * d / length,
                )
            };
            // This edge's share of the on-intervals. Every step moves on by
            // at least a hundredth of a pixel: on a long perimeter (an open
            // card) `%` can round a step to nothing, and the loop then
            // never ended — it hung the surface thread.
            const MIN_STEP: f32 = 0.01;
            let mut along = 0.0f32;
            while along < length {
                let phase = (walked + along) % period;
                if phase < dash {
                    let end = (along + (dash - phase).max(MIN_STEP)).min(length);
                    self.fill_capsule(at(along), at(end), width, color);
                    along = end;
                } else {
                    along += (period - phase).max(MIN_STEP);
                }
            }
            walked += length;
        }
    }

    /// Draws `source` with its top-left at (`x`, `y`), every pixel's alpha
    /// scaled by `opacity`. A square is painted whole into its own small
    /// canvas first and then composited, so fading it fades it as one sheet
    /// rather than letting its layers (strip, paper, ink) show through each
    /// other.
    pub fn composite(&mut self, source: &Canvas, x: i32, y: i32, opacity: f32) {
        let opacity = opacity.clamp(0.0, 1.0);
        if opacity == 0.0 {
            return;
        }
        for sy in 0..source.height as i32 {
            for sx in 0..source.width as i32 {
                let pixel = source.pixels[(sy as usize) * (source.width as usize) + sx as usize];
                if pixel >> 24 == 0 {
                    continue;
                }
                self.blend(x + sx, y + sy, pixel, opacity);
            }
        }
    }

    /// Blits an 8-bit coverage mask — a rasterised glyph — in `color`.
    pub fn blend_mask(&mut self, x: i32, y: i32, width: u32, mask: &[u8], color: Color) {
        if color.a == 0 || width == 0 {
            return;
        }
        let premultiplied = color.premultiplied();

        for (index, &coverage) in mask.iter().enumerate() {
            if coverage == 0 {
                continue;
            }
            let dx = (index as u32 % width) as i32;
            let dy = (index as u32 / width) as i32;
            self.blend(x + dx, y + dy, premultiplied, coverage as f32 / 255.0);
        }
    }
}

/// The perimeter of a rounded rectangle as a closed polyline, clockwise from
/// the top-right corner, each corner arc in short steps.
fn rounded_rect_path(b: Bounds, r: f32) -> Vec<(f32, f32)> {
    use std::f32::consts::{FRAC_PI_2, PI};
    let steps = ((r * 0.75).ceil() as usize).clamp(2, 12);
    let corners = [
        (b.x + b.width - r, b.y + r, -FRAC_PI_2),
        (b.x + b.width - r, b.y + b.height - r, 0.0),
        (b.x + r, b.y + b.height - r, FRAC_PI_2),
        (b.x + r, b.y + r, PI),
    ];
    let mut path = Vec::with_capacity(4 * (steps + 1) + 1);
    for (cx, cy, start) in corners {
        for i in 0..=steps {
            let angle = start + FRAC_PI_2 * i as f32 / steps as f32;
            path.push((cx + r * angle.cos(), cy + r * angle.sin()));
        }
    }
    path.push(path[0]);
    path
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_dashed_outline_round_a_long_perimeter_finishes() {
        // An open card's outline hung the surface thread when `%`
        // rounded a step to nothing. These are the numbers that did it.
        let mut canvas = super::Canvas::new(400, 200);
        let s = 118.0 / 56.0;
        for (w, h) in [(329.0, 117.0), (334.0, 122.0), (519.0, 439.0)] {
            canvas.stroke_dashed_rounded_rect(
                super::Bounds::new(16.5, 20.5, w, h),
                6.0 * s,
                1.2 * s,
                4.0 * s,
                4.0 * s,
                super::Color::rgb(0, 0, 0),
            );
        }
    }

    use super::*;

    #[test]
    fn mixing_matches_the_uis_ink_arithmetic() {
        // colors.ts: Saffron body = ink #2B2109 at 78% over paper #E8C86A = #55461E.
        let ink = Color::rgb(0x2B, 0x21, 0x09);
        let paper = Color::rgb(0xE8, 0xC8, 0x6A);
        assert_eq!(ink.mix(paper, 0.78), Color::rgb(0x55, 0x46, 0x1E));
    }

    #[test]
    fn contrast_is_the_wcag_ratio() {
        let black = Color::rgb(0, 0, 0);
        let white = Color::rgb(255, 255, 255);
        assert!((black.contrast(white) - 21.0).abs() < 1e-9);
        assert!((white.contrast(white) - 1.0).abs() < 1e-9);
    }

    #[test]
    fn a_capsule_inks_its_line_and_nothing_far_from_it() {
        let mut canvas = Canvas::new(40, 20);
        canvas.fill_capsule((5.0, 10.0), (35.0, 10.0), 2.0, Color::rgb(0, 0, 0));
        assert_eq!(canvas.pixel_at(20, 9) >> 24, 255);
        assert_eq!(canvas.pixel_at(20, 15) >> 24, 0);
    }

    #[test]
    fn a_dashed_outline_has_gaps_and_no_fill() {
        let mut canvas = Canvas::new(60, 60);
        canvas.stroke_dashed_rounded_rect(
            Bounds::new(5.0, 5.0, 50.0, 50.0),
            4.0,
            1.0,
            4.0,
            3.0,
            Color::rgb(0, 0, 0),
        );
        let row: Vec<u32> = (12..48).map(|x| canvas.pixel_at(x, 5) >> 24).collect();
        assert!(row.iter().any(|&a| a > 100), "some dashes");
        assert!(row.contains(&0), "some gaps");
        assert_eq!(canvas.pixel_at(30, 30) >> 24, 0, "an outline, not a fill");
    }

    #[test]
    fn a_soft_rect_fades_out_past_its_edge() {
        let mut canvas = Canvas::new(60, 60);
        canvas.fill_soft_rect(
            Bounds::new(20.0, 20.0, 20.0, 20.0),
            2.0,
            8.0,
            Color::rgb(0, 0, 0),
        );
        let inside = canvas.pixel_at(30, 30) >> 24;
        let edge = canvas.pixel_at(41, 30) >> 24;
        let far = canvas.pixel_at(55, 30) >> 24;
        assert_eq!(inside, 255);
        assert!(edge > 0 && edge < 255, "edge {edge}");
        assert_eq!(far, 0);
    }

    #[test]
    fn hex_colours_parse_in_every_css_length() {
        assert_eq!(Color::parse_hex("#FFF4B8"), Some(Color::rgb(255, 244, 184)));
        assert_eq!(Color::parse_hex("#fff"), Some(Color::rgb(255, 255, 255)));
        assert_eq!(
            Color::parse_hex("#11223380"),
            Some(Color::rgba(17, 34, 51, 128))
        );
    }

    #[test]
    fn a_colour_the_ui_could_not_have_produced_is_rejected_rather_than_guessed() {
        assert_eq!(Color::parse_hex("FFF4B8"), None, "a hash is required");
        assert_eq!(Color::parse_hex("#12345"), None);
        assert_eq!(Color::parse_hex("#zzzzzz"), None);
    }

    #[test]
    fn opacity_scales_alpha_and_leaves_the_hue_alone() {
        let faded = Color::rgb(200, 100, 50).with_opacity(0.5);
        assert_eq!(faded.a, 128);
        assert_eq!((faded.r, faded.g, faded.b), (200, 100, 50));
    }

    #[test]
    fn opacity_outside_the_unit_range_is_clamped_not_wrapped() {
        assert_eq!(Color::rgb(1, 2, 3).with_opacity(4.0).a, 255);
        assert_eq!(Color::rgb(1, 2, 3).with_opacity(-1.0).a, 0);
    }

    #[test]
    fn premultiplication_is_byte_ordered_for_a_windows_dib() {
        // 0xAARRGGBB in a u32 is B,G,R,A in memory on little-endian, which is
        // the DIB layout UpdateLayeredWindow reads.
        let opaque = Color::rgb(0x12, 0x34, 0x56).premultiplied();
        assert_eq!(opaque, 0xFF12_3456);

        let half = Color::rgba(0xFF, 0xFF, 0xFF, 0x80).premultiplied();
        assert_eq!(half >> 24, 0x80);
        assert_eq!(half & 0xFF, 0x80, "colour is scaled by alpha, not left raw");
    }

    #[test]
    fn a_new_canvas_is_fully_transparent() {
        let canvas = Canvas::new(4, 4);
        assert!(canvas.pixels().iter().all(|&p| p == 0));
    }

    #[test]
    fn a_filled_rect_is_opaque_inside_and_untouched_outside() {
        let mut canvas = Canvas::new(20, 20);
        canvas.fill_rounded_rect(
            Bounds::new(5.0, 5.0, 10.0, 10.0),
            0.0,
            Color::rgb(255, 0, 0),
        );

        assert_eq!(canvas.pixel_at(10, 10), 0xFFFF_0000);
        assert_eq!(canvas.pixel_at(0, 0), 0, "outside the rect stays clear");
        assert_eq!(canvas.pixel_at(19, 19), 0);
    }

    #[test]
    fn a_rounded_corner_is_cut_away_but_the_centre_is_not() {
        let mut canvas = Canvas::new(40, 40);
        canvas.fill_rounded_rect(
            Bounds::new(0.0, 0.0, 40.0, 40.0),
            12.0,
            Color::rgb(0, 0, 255),
        );

        assert_eq!(canvas.pixel_at(20, 20) >> 24, 255, "centre is solid");
        assert_eq!(canvas.pixel_at(0, 0) >> 24, 0, "corner is rounded away");
        assert_eq!(canvas.pixel_at(39, 0) >> 24, 0);
        assert_eq!(canvas.pixel_at(0, 39) >> 24, 0);
        assert_eq!(canvas.pixel_at(39, 39) >> 24, 0);
    }

    #[test]
    fn an_edge_is_antialiased_rather_than_stepped() {
        let mut canvas = Canvas::new(20, 20);
        canvas.fill_rounded_rect(
            Bounds::new(5.5, 5.0, 9.0, 10.0),
            0.0,
            Color::rgb(255, 255, 255),
        );

        let edge = canvas.pixel_at(5, 10) >> 24;
        assert!(
            edge > 0 && edge < 255,
            "half-covered pixel should be partial, was {edge}"
        );
    }

    #[test]
    fn a_translucent_note_lets_the_layer_beneath_show_through() {
        let mut canvas = Canvas::new(10, 10);
        canvas.fill_rounded_rect(
            Bounds::new(0.0, 0.0, 10.0, 10.0),
            0.0,
            Color::rgb(0, 0, 255),
        );
        canvas.fill_rounded_rect(
            Bounds::new(0.0, 0.0, 10.0, 10.0),
            0.0,
            Color::rgba(255, 0, 0, 128),
        );

        let blended = canvas.pixel_at(5, 5);
        assert_eq!(blended >> 24, 255, "result is opaque");
        assert!(blended >> 16 & 0xFF > 0, "red was laid on top");
        assert!(blended & 0xFF > 0, "blue still shows through");
    }

    #[test]
    fn drawing_nothing_is_free_rather_than_wrong() {
        let mut canvas = Canvas::new(8, 8);
        canvas.fill_rounded_rect(Bounds::new(0.0, 0.0, 8.0, 8.0), 0.0, Color::TRANSPARENT);
        canvas.fill_rounded_rect(Bounds::new(0.0, 0.0, 0.0, 8.0), 0.0, Color::rgb(255, 0, 0));
        assert!(canvas.pixels().iter().all(|&p| p == 0));
    }

    #[test]
    fn a_glyph_mask_lands_where_it_is_placed() {
        let mut canvas = Canvas::new(8, 8);
        // A 2x2 fully covered block.
        canvas.blend_mask(3, 4, 2, &[255, 255, 255, 255], Color::rgb(0, 255, 0));

        assert_eq!(canvas.pixel_at(3, 4), 0xFF00_FF00);
        assert_eq!(canvas.pixel_at(4, 5), 0xFF00_FF00);
        assert_eq!(canvas.pixel_at(2, 4), 0, "nothing spills to the left");
        assert_eq!(canvas.pixel_at(5, 4), 0);
    }

    #[test]
    fn drawing_off_the_edge_clips_instead_of_panicking() {
        let mut canvas = Canvas::new(4, 4);
        canvas.fill_rounded_rect(
            Bounds::new(-10.0, -10.0, 8.0, 8.0),
            2.0,
            Color::rgb(1, 2, 3),
        );
        canvas.blend_mask(3, 3, 4, &[255; 16], Color::rgb(4, 5, 6));
        canvas.blend(-1, -1, 0xFFFF_FFFF, 1.0);
        canvas.blend(99, 99, 0xFFFF_FFFF, 1.0);
    }

    #[test]
    fn luminance_separates_the_pale_palette_from_the_saturated_end() {
        assert!(Color::rgb(255, 244, 184).luminance() > 0.8, "pale yellow");
        assert!(Color::rgb(28, 27, 26).luminance() < 0.2, "near-black ink");
    }

    #[test]
    fn a_canvas_over_lent_memory_paints_into_it_and_frees_nothing() {
        // The window's own bitmap, painted straight into.
        let mut memory = vec![0xDEAD_BEEFu32; 8 * 4];
        let ptr = std::ptr::NonNull::new(memory.as_mut_ptr()).unwrap();
        {
            let mut canvas = unsafe { Canvas::over(8, 4, ptr) };
            assert!(canvas.is_lent());
            assert!(memory_is(&canvas, 0), "cleared when lent");
            canvas.fill_rounded_rect(Bounds::new(0.0, 0.0, 8.0, 4.0), 0.0, Color::rgb(255, 0, 0));
            assert_eq!(canvas.pixels().as_ptr(), ptr.as_ptr());
        }
        assert!(
            memory.iter().all(|&p| p == 0xFFFF_0000),
            "the paint is in the lent memory"
        );
        assert!(!Canvas::new(2, 2).is_lent());
    }

    fn memory_is(canvas: &Canvas, value: u32) -> bool {
        canvas.pixels().iter().all(|&p| p == value)
    }
}
