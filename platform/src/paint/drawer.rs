//! Drawing the Drawer: the tab, the open strip and its tooltip.
//!
//! As drawn in `References/NativeSurfaces/drawer-states-{dark,light}` (÷ 1.5625):
//!
//! - **The tab**: 112 × 16, flush with its edge and rounded (10) on the
//!   inside corners only; three grip bars in the middle and an eye near the
//!   end (the top, upright): open, a ring round a dot, while the overlay is
//!   on, and closed, a lid and three lashes, while it is off
//!   (a dot that went out before).
//! - **The strip**: 211 × 57, rounded (16) on the inside; four 44 px buttons —
//!   **+** (tan while the quick paper it dropped is up), the **eye** (filled
//!   with a tan dot while the overlay is on, struck through in a dashed frame
//!   while it is off), the **focus corners**, a hairline, and **Pinlo's two
//!   papers** (Dusty Blue under Saffron).
//! - **The tooltip**: on the inside of the screen, inverted against the strip
//!   (light on dark, dark on light), its tail pointing at the button; the
//!   label in the body face and, for a shortcut, keycaps ("Ctrl Shift Alt G").
//!
//! In Pinlo's clay ([`Clay`]) and typefaces ([`FontSet`]), dark and light.
//! No shadow under the strip or the tab: their window catches clicks while
//! the pointer is on them, and a shadow would widen that to pixels that look
//! empty. A hairline in `line` keeps the light strip apart from a white window
//! behind it. The tooltip's window is always click-through, so it has one.
//!
//! Every glyph is drawn from capsules and rounded rects, never an icon font:
//! a glyph a face lacks draws as a box, a drawn shape cannot be missing.

use crate::drawer::{Depth, DrawerAction, DrawerModel, Edge, Hit};
use crate::geometry::Rect;
use crate::paint::canvas::{Bounds, Canvas, Color};
use crate::paint::clay::ramp::CLAY_950;
use crate::paint::clay::Clay;
use crate::paint::fonts::{Face, FontSet};
use crate::paint::text;

/// Pinlo's mark: Dusty Blue under Saffron (the palette's own papers).
const MARK_BACK: Color = Color::rgb(0x9f, 0xb5, 0xc4);
const MARK_FRONT: Color = Color::rgb(0xe8, 0xc8, 0x6a);

/// What the strip shows besides the model: whether the overlay is on (both
/// eyes), from the host, which owns that fact.
pub struct DrawerLook<'a> {
    pub clay: &'a Clay,
    pub overlay_visible: bool,
}

/// Paints the drawer onto `canvas`, whose top-left pixel is `origin` in
/// physical virtual-screen pixels.
pub fn paint_drawer(
    canvas: &mut Canvas,
    origin: (i32, i32),
    model: &DrawerModel,
    look: &DrawerLook,
) {
    canvas.clear();
    let bounds = model.bounds();
    if bounds.is_empty() {
        return;
    }
    let scale = model.scale();
    let local = Bounds::new(
        (bounds.x - origin.0) as f32,
        (bounds.y - origin.1) as f32,
        bounds.width as f32,
        bounds.height as f32,
    );
    let edge = model.anchor().edge;

    match model.depth() {
        Depth::Collapsed => {
            edge_card(canvas, local, edge, 10.0 * scale, scale, look.clay);
            paint_tab(canvas, local, edge, scale, look);
        }
        Depth::Open => {
            edge_card(canvas, local, edge, 16.0 * scale, scale, look.clay);
            paint_strip(canvas, local, model, scale, look);
        }
    }
}

/// A card flush with `edge`: rounded on its inside corners only, with a
/// hairline. The square side is drawn past the canvas, which clips it.
fn edge_card(canvas: &mut Canvas, local: Bounds, edge: Edge, radius: f32, scale: f32, clay: &Clay) {
    let past = radius + 2.0;
    let card = match edge {
        Edge::Top => Bounds::new(local.x, local.y - past, local.width, local.height + past),
        Edge::Bottom => Bounds::new(local.x, local.y, local.width, local.height + past),
        Edge::Left => Bounds::new(local.x - past, local.y, local.width + past, local.height),
        Edge::Right => Bounds::new(local.x, local.y, local.width + past, local.height),
    };
    canvas.fill_rounded_rect(card, radius, clay.line);
    let hair = scale.max(1.0);
    canvas.fill_rounded_rect(card.inset(hair), (radius - hair).max(0.0), clay.panel);
}

/// The grip, and the eye that says whether the overlay is on.
fn paint_tab(canvas: &mut Canvas, local: Bounds, edge: Edge, scale: f32, look: &DrawerLook) {
    let (cx, cy) = (local.x + local.width / 2.0, local.y + local.height / 2.0);
    let (bar, length, pitch) = (1.8 * scale, 6.4 * scale, 5.1 * scale);
    let vertical = edge.is_vertical();
    for step in -1..=1 {
        let shift = step as f32 * pitch;
        let (from, to) = if vertical {
            let y = cy + shift;
            ((cx - length / 2.0, y), (cx + length / 2.0, y))
        } else {
            let x = cx + shift;
            ((x, cy - length / 2.0), (x, cy + length / 2.0))
        };
        canvas.fill_capsule(from, to, bar, look.clay.grip);
    }

    // 13 from the end: the right end lying down, the top standing up. The
    // eye is upright on every edge, as the strip's glyphs are.
    let along = 13.0 * scale;
    let (ex, ey) = if vertical {
        (cx, on_grid(local.y + along, cx))
    } else {
        (on_grid(local.x + local.width - along, cy), cy)
    };
    let (ink, ground) = (look.clay.tab_eye, look.clay.panel);
    if look.overlay_visible {
        draw_tab_eye_open(canvas, ex, ey, scale, ink, ground);
    } else {
        draw_tab_eye_closed(canvas, ex, ey, scale, ink);
    }
}

/// `at` moved to where it falls on the pixel grid as `like` does. The tab's
/// middle is on a pixel's edge or its centre; an eye centred the same way in
/// both directions has four equally crisp sides.
fn on_grid(at: f32, like: f32) -> f32 {
    (at - like.fract()).round() + like.fract()
}

/// The tab's eye while the overlay is on: a ring 10 across, 1.5 thick, round
/// a 4 px dot. At 16 px of tab there is no room for the strip's almond. The
/// ring and the dot end on whole pixels, so the gap between them stays clear
/// at 100 % rather than filling with two soft edges.
fn draw_tab_eye_open(canvas: &mut Canvas, cx: f32, cy: f32, scale: f32, ink: Color, ground: Color) {
    let whole = |radius: f32| on_grid(cy + radius, 0.0) - cy;
    let ring = 2.0 * whole(5.0 * scale);
    dot(canvas, cx, cy, ring, ink);
    dot(canvas, cx, cy, ring - 3.0 * scale, ground);
    dot(canvas, cx, cy, 2.0 * whole(1.9 * scale), ink);
}

/// The tab's eye while the overlay is off: a lowered lid as wide as the open
/// eye, and three lashes. The lashes are what make it an eye: the lid alone
/// reads as a smile, and a plain line as a fourth grip bar on a side edge,
/// where the grip's bars lie flat.
fn draw_tab_eye_closed(canvas: &mut Canvas, cx: f32, cy: f32, scale: f32, ink: Color) {
    let at = |x: f32, y: f32| (cx + x * scale, cy + y * scale);
    // The lid: a shallow bowl, 9.2 across between its ends' centres.
    let lid: Vec<(f32, f32)> = (-8..=8)
        .map(|step| {
            let t = step as f32 / 8.0;
            at(4.6 * t, -0.5 - 2.0 * t * t)
        })
        .collect();
    canvas.stroke_path(&lid, 1.6 * scale, ink);
    canvas.fill_capsule(at(0.0, -0.5), at(0.0, 2.7), 1.8 * scale, ink);
    for side in [-1.0, 1.0] {
        canvas.fill_capsule(at(side * 3.0, -1.3), at(side * 4.6, 1.5), 1.4 * scale, ink);
    }
}

fn dot(canvas: &mut Canvas, cx: f32, cy: f32, diameter: f32, color: Color) {
    canvas.fill_rounded_rect(
        Bounds::new(cx - diameter / 2.0, cy - diameter / 2.0, diameter, diameter),
        diameter / 2.0,
        color,
    );
}

fn paint_strip(
    canvas: &mut Canvas,
    local: Bounds,
    model: &DrawerModel,
    scale: f32,
    look: &DrawerLook,
) {
    let clay = look.clay;
    let vertical = model.anchor().edge.is_vertical();
    let radius = 10.0 * scale;

    for (action, rect) in model.button_rects() {
        let button = Bounds::new(
            local.x + rect.x as f32,
            local.y + rect.y as f32,
            rect.width as f32,
            rect.height as f32,
        );
        let hovered = model.hovered() == Some(Hit::Button(action));
        let lit = action == DrawerAction::NewNote && model.is_held();
        let on = action == DrawerAction::ToggleOverlay && look.overlay_visible;

        let fill = if lit {
            Some(clay.primary)
        } else if hovered {
            Some(clay.hover)
        } else if on {
            Some(clay.active)
        } else {
            None
        };
        if let Some(fill) = fill {
            canvas.fill_rounded_rect(button, radius, fill);
        }
        let ground = fill.unwrap_or(clay.panel);
        let ink = if lit { CLAY_950 } else { clay.glyph };

        let (cx, cy) = (
            button.x + button.width / 2.0,
            button.y + button.height / 2.0,
        );
        match action {
            DrawerAction::NewNote => draw_plus(canvas, cx, cy, scale, ink),
            DrawerAction::ToggleOverlay => {
                draw_eye(canvas, cx, cy, scale, ink, ground);
                if look.overlay_visible {
                    // The lit dot at the button's top right.
                    dot(
                        canvas,
                        button.x + 33.6 * scale,
                        button.y + 8.6 * scale,
                        5.1 * scale,
                        clay.primary,
                    );
                } else {
                    canvas.fill_capsule(
                        (cx - 9.0 * scale, cy - 7.0 * scale),
                        (cx + 9.0 * scale, cy + 7.0 * scale),
                        1.9 * scale,
                        ink,
                    );
                    canvas.stroke_dashed_rounded_rect(
                        button.inset(0.5 * scale),
                        radius,
                        1.0 * scale,
                        3.0 * scale,
                        3.0 * scale,
                        clay.grip,
                    );
                }
            }
            DrawerAction::FocusMode => draw_corners(canvas, cx, cy, scale, ink),
            DrawerAction::OpenPinlo => draw_mark(canvas, cx, cy, scale),
        }
    }

    // The hairline between Focus mode and Open Pinlo.
    let at = model.divider_at() as f32;
    let half = 11.0 * scale;
    let (from, to) = if vertical {
        let (x, y) = (local.x + local.width / 2.0, local.y + at);
        ((x - half, y), (x + half, y))
    } else {
        let (x, y) = (local.x + at, local.y + local.height / 2.0);
        ((x, y - half), (x, y + half))
    };
    canvas.fill_capsule(from, to, 1.2 * scale, clay.line);
}

/// **+**: 13.4 across, 1.9 thick.
fn draw_plus(canvas: &mut Canvas, cx: f32, cy: f32, scale: f32, ink: Color) {
    let half = 6.7 * scale;
    let width = 1.9 * scale;
    canvas.fill_capsule((cx - half, cy), (cx + half, cy), width, ink);
    canvas.fill_capsule((cx, cy - half), (cx, cy + half), width, ink);
}

/// An eye: an almond outline 19 × 12 and a round pupil.
fn draw_eye(canvas: &mut Canvas, cx: f32, cy: f32, scale: f32, ink: Color, ground: Color) {
    let (w, h) = (19.5 * scale, 12.0 * scale);
    let line = 1.8 * scale;
    canvas.fill_lens(cx, cy, w, h, ink);
    canvas.fill_lens(cx, cy, w - 3.2 * line, h - 2.0 * line, ground);
    dot(canvas, cx, cy, 5.6 * scale, ink);
}

/// Focus mode: four corner brackets round a 16 px square.
fn draw_corners(canvas: &mut Canvas, cx: f32, cy: f32, scale: f32, ink: Color) {
    let (half, arm, width) = (8.0 * scale, 5.0 * scale, 1.9 * scale);
    for (sx, sy) in [(-1.0, -1.0), (1.0, -1.0), (-1.0, 1.0), (1.0, 1.0)] {
        let corner = (cx + sx * half, cy + sy * half);
        canvas.fill_capsule(corner, (corner.0 - sx * arm, corner.1), width, ink);
        canvas.fill_capsule(corner, (corner.0, corner.1 - sy * arm), width, ink);
    }
}

/// Pinlo's mark: two papers, 21 × 16 across both.
fn draw_mark(canvas: &mut Canvas, cx: f32, cy: f32, scale: f32) {
    let size = 13.5 * scale;
    let (left, top) = (cx - 10.5 * scale, cy - 8.0 * scale);
    canvas.fill_rounded_rect(
        Bounds::new(left, top + 2.5 * scale, size, size),
        3.5 * scale,
        MARK_BACK,
    );
    canvas.fill_rounded_rect(
        Bounds::new(left + 7.5 * scale, top, size, size),
        3.5 * scale,
        MARK_FRONT,
    );
}

// ---------------------------------------------------------------------------
// The tooltip
// ---------------------------------------------------------------------------

/// Sizes at 100 %, from panels 2 and 6 (÷ 1.5625).
const TIP_HEIGHT: f32 = 27.0;
const TIP_RADIUS: f32 = 8.0;
const TIP_PAD_LEFT: f32 = 10.0;
const TIP_PAD_RIGHT: f32 = 8.0;
const TIP_TEXT: f32 = 12.5;
const TIP_KEY_TEXT: f32 = 11.0;
const TIP_KEY_HEIGHT: f32 = 16.0;
const TIP_KEY_PAD: f32 = 5.0;
const TIP_KEY_GAP: f32 = 4.0;
const TIP_LABEL_TO_KEYS: f32 = 8.0;
/// From the strip's inner edge to the box (the tail's tip sits 13.5 out).
const TIP_GAP: f32 = 20.0;
const TAIL_DEPTH: f32 = 6.5;
const TAIL_BASE: f32 = 13.0;
/// On a top or bottom edge, the box starts this far before the tail.
const TAIL_FROM_LEFT: f32 = 21.0;
const TIP_SHADOW: f32 = 8.0;

/// A laid-out tooltip, in physical screen pixels.
#[derive(Debug, Clone, PartialEq)]
pub struct Tip {
    pub label: &'static str,
    pub keys: &'static [&'static str],
    /// The box itself — what the report gives the harness.
    pub rect: Rect,
    /// The tail's three corners; the first is its tip.
    pub tail: [(f32, f32); 3],
    /// The tooltip's own window: the box, the tail and room for a shadow.
    pub window: Rect,
    pub scale: f32,
}

/// Lays out the tooltip for `action`, whose button is `button` in a strip at
/// `strip` on `edge`, inside `area` (the monitor's work area).
#[allow(clippy::too_many_arguments)]
pub fn layout_tip(
    action: DrawerAction,
    button: Rect,
    strip: Rect,
    edge: Edge,
    area: Rect,
    overlay_visible: bool,
    fonts: &FontSet,
    scale: f32,
) -> Tip {
    let label = action.label(overlay_visible);
    let keys = action.keys();
    let s = |v: f32| v * scale;
    let body = fonts.face(Face::Body);
    let mut width = s(TIP_PAD_LEFT) + text::measure(label, body, s(TIP_TEXT)) + s(TIP_PAD_RIGHT);
    if !keys.is_empty() {
        width += s(TIP_LABEL_TO_KEYS);
        for (index, key) in keys.iter().enumerate() {
            if index > 0 {
                width += s(TIP_KEY_GAP);
            }
            width += keycap_width(key, fonts, scale);
        }
    }
    let (width, height) = (width.ceil() as i32, s(TIP_HEIGHT).round() as i32);
    let (bx, by) = (
        (button.x + button.width / 2) as f32,
        (button.y + button.height / 2) as f32,
    );
    let gap = s(TIP_GAP).round() as i32;
    let clamp_x = |x: i32| x.clamp(area.x + 4, (area.right() - 4 - width).max(area.x + 4));
    let clamp_y = |y: i32| y.clamp(area.y + 4, (area.bottom() - 4 - height).max(area.y + 4));

    let (rect, tail) = match edge {
        Edge::Top | Edge::Bottom => {
            let x = clamp_x((bx - s(TAIL_FROM_LEFT)).round() as i32);
            let (y, base_y, tip_y) = if edge == Edge::Top {
                let y = strip.bottom() + gap;
                (y, y as f32, y as f32 - s(TAIL_DEPTH))
            } else {
                let y = strip.y - gap - height;
                (y, (y + height) as f32, (y + height) as f32 + s(TAIL_DEPTH))
            };
            let half = s(TAIL_BASE) / 2.0;
            let tx = between(
                bx,
                x as f32 + s(TIP_RADIUS) + half,
                (x + width) as f32 - s(TIP_RADIUS) - half,
            );
            (
                Rect::new(x, y, width, height),
                [(tx, tip_y), (tx - half, base_y), (tx + half, base_y)],
            )
        }
        Edge::Left | Edge::Right => {
            let y = clamp_y((by - height as f32 / 2.0).round() as i32);
            let (x, base_x, tip_x) = if edge == Edge::Right {
                let x = strip.x - gap - width;
                (x, (x + width) as f32, (x + width) as f32 + s(TAIL_DEPTH))
            } else {
                let x = strip.right() + gap;
                (x, x as f32, x as f32 - s(TAIL_DEPTH))
            };
            let half = s(TAIL_BASE) / 2.0;
            let ty = between(by, y as f32 + half, (y + height) as f32 - half);
            (
                Rect::new(x, y, width, height),
                [(tip_x, ty), (base_x, ty - half), (base_x, ty + half)],
            )
        }
    };

    let margin = s(TIP_SHADOW).ceil() as i32;
    let (tx0, ty0) = tail
        .iter()
        .fold((f32::MAX, f32::MAX), |(a, b), p| (a.min(p.0), b.min(p.1)));
    let (tx1, ty1) = tail
        .iter()
        .fold((f32::MIN, f32::MIN), |(a, b), p| (a.max(p.0), b.max(p.1)));
    let left = rect.x.min(tx0.floor() as i32) - margin;
    let top = rect.y.min(ty0.floor() as i32) - margin;
    let right = rect.right().max(tx1.ceil() as i32) + margin;
    let bottom = rect.bottom().max(ty1.ceil() as i32) + margin;

    Tip {
        label,
        keys,
        rect,
        tail,
        window: Rect::new(left, top, right - left, bottom - top),
        scale,
    }
}

/// `value` kept between `lo` and `hi`, or the middle when they cross.
fn between(value: f32, lo: f32, hi: f32) -> f32 {
    if lo > hi {
        (lo + hi) / 2.0
    } else {
        value.clamp(lo, hi)
    }
}

fn keycap_width(key: &str, fonts: &FontSet, scale: f32) -> f32 {
    text::measure(key, fonts.face(Face::Body), TIP_KEY_TEXT * scale) + TIP_KEY_PAD * 2.0 * scale
}

/// Paints `tip` onto `canvas`, whose top-left is `origin` on screen.
pub fn paint_tip(canvas: &mut Canvas, origin: (i32, i32), tip: &Tip, clay: &Clay, fonts: &FontSet) {
    canvas.clear();
    let s = |v: f32| v * tip.scale;
    let (ox, oy) = (origin.0 as f32, origin.1 as f32);
    let box_ = Bounds::new(
        tip.rect.x as f32 - ox,
        tip.rect.y as f32 - oy,
        tip.rect.width as f32,
        tip.rect.height as f32,
    );

    canvas.fill_soft_rect(
        Bounds::new(box_.x, box_.y + s(2.0), box_.width, box_.height),
        s(TIP_RADIUS),
        s(TIP_SHADOW),
        Color::rgba(0, 0, 0, 46),
    );
    canvas.fill_rounded_rect(box_, s(TIP_RADIUS), clay.tip);
    let [a, b, c] = tip.tail.map(|(x, y)| (x - ox, y - oy));
    canvas.fill_triangle(a, b, c, clay.tip);

    let body = fonts.face(Face::Body);
    let centre = box_.y + box_.height / 2.0;
    let size = s(TIP_TEXT);
    // Optical centring on the cap height (~0.7 of the size in both pairs).
    let baseline = (centre + size * 0.35).round();
    let mut pen = box_.x + s(TIP_PAD_LEFT);
    pen = text::draw_run(
        canvas,
        tip.label,
        pen,
        baseline,
        body,
        size,
        clay.tip_ink,
        0.0,
    );

    if tip.keys.is_empty() {
        return;
    }
    pen += s(TIP_LABEL_TO_KEYS);
    let key_size = s(TIP_KEY_TEXT);
    let key_h = s(TIP_KEY_HEIGHT);
    for (index, key) in tip.keys.iter().enumerate() {
        if index > 0 {
            pen += s(TIP_KEY_GAP);
        }
        let w = keycap_width(key, fonts, tip.scale);
        canvas.fill_rounded_rect(
            Bounds::new(pen, centre - key_h / 2.0, w, key_h),
            s(4.0),
            clay.keycap,
        );
        let key_baseline = (centre + key_size * 0.35).round();
        text::draw_run(
            canvas,
            key,
            pen + s(TIP_KEY_PAD),
            key_baseline,
            body,
            key_size,
            clay.keycap_ink,
            0.0,
        );
        pen += w;
    }
}

/// How long Ctrl+Shift+Alt+D's outline runs ("an outline
/// that highlights where it is, then it expands and fades"), in ms.
pub const GLOW_MS: u64 = 1300;
/// Drawn in over this long, then held until [`GLOW_HOLD_MS`]; after that it
/// grows and fades for the rest of [`GLOW_MS`].
const GLOW_IN_MS: u64 = 200;
const GLOW_HOLD_MS: u64 = 550;
/// Its distance outside the tab while it holds, how far it grows past that,
/// and the soft halo's width, at 100 %.
const GLOW_GAP: f32 = 3.0;
const GLOW_REACH: f32 = 30.0;
const GLOW_HALO: f32 = 7.0;

/// One frame of the outline: its distance outside the tab, in screen
/// pixels, and its strength.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct GlowFrame {
    pub spread: f32,
    pub opacity: f32,
}

/// The outline `elapsed` ms after the shortcut, on a screen at `scale`:
/// drawn in close round the tab, held, then grown outward as it fades.
/// `None` once it is over.
pub fn glow_frame(elapsed: u64, scale: f32) -> Option<GlowFrame> {
    if elapsed >= GLOW_MS {
        return None;
    }
    let gap = GLOW_GAP * scale;
    if elapsed < GLOW_IN_MS {
        return Some(GlowFrame {
            spread: gap,
            opacity: elapsed as f32 / GLOW_IN_MS as f32,
        });
    }
    if elapsed < GLOW_HOLD_MS {
        return Some(GlowFrame {
            spread: gap,
            opacity: 1.0,
        });
    }
    let t = (elapsed - GLOW_HOLD_MS) as f32 / (GLOW_MS - GLOW_HOLD_MS) as f32;
    let grown = 1.0 - (1.0 - t).powi(3);
    Some(GlowFrame {
        spread: gap + GLOW_REACH * scale * grown,
        opacity: (1.0 - t).powi(2),
    })
}

/// The outline's window: round the tab, as far as the outline grows, and
/// kept on the tab's own screen so it never spills onto the next one.
pub fn glow_window(tab: Rect, screen: Rect, scale: f32) -> Rect {
    let margin = ((GLOW_GAP + GLOW_REACH + GLOW_HALO + 4.0) * scale).ceil() as i32;
    let left = (tab.x - margin).max(screen.x);
    let top = (tab.y - margin).max(screen.y);
    let right = (tab.right() + margin).min(screen.right());
    let bottom = (tab.bottom() + margin).min(screen.bottom());
    Rect::new(left, top, (right - left).max(0), (bottom - top).max(0))
}

/// Paints one frame of the outline round `tab` (screen pixels) onto
/// `canvas`, whose top-left is `origin`. Two strokes, in the theme's own
/// colours: a soft halo in the tab eye's tan, and a crisp line in the
/// tooltip's inverted chrome (light on the dark theme, dark on the light
/// one), so it reads over a light window and a dark one alike.
pub fn paint_glow(
    canvas: &mut Canvas,
    origin: (i32, i32),
    tab: Rect,
    scale: f32,
    frame: GlowFrame,
    clay: &Clay,
) {
    canvas.clear();
    if frame.opacity <= 0.0 {
        return;
    }
    let spread = frame.spread;
    let ring = Bounds::new(
        (tab.x - origin.0) as f32 - spread,
        (tab.y - origin.1) as f32 - spread,
        tab.width as f32 + 2.0 * spread,
        tab.height as f32 + 2.0 * spread,
    );
    let radius = 10.0 * scale + spread;
    canvas.stroke_rounded_rect(
        ring,
        radius,
        GLOW_HALO * scale,
        5.0 * scale,
        clay.tab_eye.with_opacity(0.6 * frame.opacity),
    );
    // A rim in the tooltip's own ink each side of the line: the cream line
    // of the dark theme over a white window, or the light theme's dark one
    // over a black window, would otherwise all but vanish.
    canvas.stroke_rounded_rect(
        ring,
        radius,
        5.0 * scale,
        1.0,
        clay.tip_ink.with_opacity(0.85 * frame.opacity),
    );
    canvas.stroke_rounded_rect(
        ring,
        radius,
        2.5 * scale,
        1.0,
        clay.tip.with_opacity(frame.opacity),
    );
}

/// The edge a collapsed tab sits on, for the report the harness reads.
pub fn edge_name(edge: Edge) -> &'static str {
    match edge {
        Edge::Left => "left",
        Edge::Right => "right",
        Edge::Top => "top",
        Edge::Bottom => "bottom",
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::appearance::{ResolvedTheme, Typeface};
    use crate::geometry::Monitor;

    fn screen() -> Vec<Monitor> {
        vec![Monitor {
            name: "DISPLAY1".into(),
            id: String::new(),
            bounds: Rect::new(0, 0, 1920, 1080),
            work_area: Rect::new(0, 0, 1920, 1032),
            scale: 1.0,
            is_primary: true,
        }]
    }

    fn model() -> DrawerModel {
        let mut model = DrawerModel::new();
        model.set_monitors(screen());
        model
    }

    fn open(model: &mut DrawerModel) {
        let tab = model.tab_rect();
        for t in 0..20 {
            model.set_clock(t * 8);
            model.pointer_moved(tab.x + 50, tab.y + 8);
        }
        assert_eq!(model.depth(), Depth::Open);
    }

    fn paint(model: &DrawerModel, theme: ResolvedTheme, overlay: bool) -> Canvas {
        let bounds = model.bounds();
        let mut canvas = Canvas::new(bounds.width.max(1) as u32, bounds.height.max(1) as u32);
        let clay = Clay::for_theme(theme);
        paint_drawer(
            &mut canvas,
            (bounds.x, bounds.y),
            model,
            &DrawerLook {
                clay: &clay,
                overlay_visible: overlay,
            },
        );
        canvas
    }

    fn rgb(canvas: &Canvas, x: u32, y: u32) -> (u8, u8, u8) {
        let p = canvas.pixel_at(x, y);
        ((p >> 16) as u8, (p >> 8) as u8, p as u8)
    }

    fn has(canvas: &Canvas, color: Color) -> bool {
        (0..canvas.height())
            .any(|y| (0..canvas.width()).any(|x| rgb(canvas, x, y) == (color.r, color.g, color.b)))
    }

    #[test]
    fn the_tab_is_the_panel_colour_flush_with_the_edge_and_round_inside() {
        let model = model();
        for theme in [ResolvedTheme::Dark, ResolvedTheme::Light] {
            let clay = Clay::for_theme(theme);
            let canvas = paint(&model, theme, true);
            assert_eq!(
                rgb(&canvas, 30, 1),
                (clay.panel.r, clay.panel.g, clay.panel.b)
            );
            // The top corners are square (against the screen's edge)…
            assert_eq!(canvas.pixel_at(0, 0) >> 24, 255);
            // …and the bottom ones round.
            assert_eq!(canvas.pixel_at(0, 15) >> 24, 0);
        }
    }

    /// The tab on `edge` of a screen at `scale`, away from its corners.
    fn tab_on(edge: Edge, scale: f64) -> DrawerModel {
        let mut screens = screen();
        screens[0].scale = scale;
        let mut model = DrawerModel::new();
        model.set_monitors(screens);
        model.set_anchor_at(900, 500, edge, 300);
        model
    }

    /// Windows' own steps, and 110 % and 120 %, where the tab's thickness is
    /// 18 and 19 px (an odd one puts its middle on a pixel's centre).
    const SCALES: [f64; 7] = [1.0, 1.1, 1.2, 1.25, 1.5, 1.75, 2.0];
    const EDGES: [Edge; 4] = [Edge::Top, Edge::Bottom, Edge::Left, Edge::Right];

    /// The box round every pixel the open and the closed eye do not share:
    /// (left, top, right, bottom), the last two exclusive.
    fn eye_box(on: &Canvas, off: &Canvas) -> (u32, u32, u32, u32) {
        let mut found = (u32::MAX, u32::MAX, 0, 0);
        for y in 0..on.height() {
            for x in 0..on.width() {
                if on.pixel_at(x, y) != off.pixel_at(x, y) {
                    found = (
                        found.0.min(x),
                        found.1.min(y),
                        found.2.max(x + 1),
                        found.3.max(y + 1),
                    );
                }
            }
        }
        found
    }

    /// Whether two pixels are the same colour to the eye: within `by` levels
    /// of 255 on every channel.
    fn near(a: u32, b: u32, by: u8) -> bool {
        a.to_be_bytes()
            .iter()
            .zip(b.to_be_bytes())
            .all(|(a, b)| a.abs_diff(b) <= by)
    }

    #[test]
    fn the_tabs_eye_is_a_ring_round_a_dot_while_the_overlay_is_on() {
        let model = model();
        for theme in [ResolvedTheme::Dark, ResolvedTheme::Light] {
            let clay = Clay::for_theme(theme);
            let canvas = paint(&model, theme, true);
            let (eye, panel) = (
                (clay.tab_eye.r, clay.tab_eye.g, clay.tab_eye.b),
                (clay.panel.r, clay.panel.g, clay.panel.b),
            );
            // Centred 13 from the right end, on the tab's middle: (99, 8).
            assert_eq!(rgb(&canvas, 99, 8), eye, "the dot");
            assert_eq!(rgb(&canvas, 101, 8), panel, "a clear gap round it");
            // The ring curves through its pixel, so it is a shade short of full.
            assert!(
                near(canvas.pixel_at(103, 8), canvas.pixel_at(99, 8), 8),
                "the ring"
            );
            assert_eq!(rgb(&canvas, 105, 8), panel, "and nothing past it");
        }
    }

    #[test]
    fn the_tabs_eye_closes_to_a_lid_and_lashes_while_the_overlay_is_off() {
        let model = model();
        for theme in [ResolvedTheme::Dark, ResolvedTheme::Light] {
            let clay = Clay::for_theme(theme);
            let canvas = paint(&model, theme, false);
            let panel = (clay.panel.r, clay.panel.g, clay.panel.b);
            assert!(has(&canvas, clay.tab_eye), "drawn, not out");
            assert_eq!(rgb(&canvas, 99, 3), panel, "no ring over the lid");
            assert_ne!(rgb(&canvas, 99, 9), panel, "the middle lash");
            assert_eq!(rgb(&canvas, 101, 10), panel, "daylight between lashes");
            assert_ne!(rgb(&canvas, 103, 8), panel, "a side lash");
        }
    }

    #[test]
    fn the_tabs_eye_keeps_clear_of_the_tabs_sides_on_every_edge_and_scale() {
        for scale in SCALES {
            for edge in EDGES {
                let model = tab_on(edge, scale);
                let on = paint(&model, ResolvedTheme::Dark, true);
                let off = paint(&model, ResolvedTheme::Dark, false);
                let (left, top, right, bottom) = eye_box(&on, &off);
                // Across the tab: how far in from each long side.
                let (near, far) = if edge.is_vertical() {
                    (left, on.width() - right)
                } else {
                    (top, on.height() - bottom)
                };
                let clear = (2.0 * scale) as u32;
                assert!(
                    near >= clear && far >= clear,
                    "{edge:?} at {scale}: {near} and {far} px clear"
                );
                assert!(near.abs_diff(far) <= 1, "{edge:?} at {scale}: off centre");
                // Along it: well short of the grip, whose bars end 6 from the middle.
                let (length, inner) = if edge.is_vertical() {
                    (on.height(), on.height() / 2 - bottom)
                } else {
                    (on.width(), left - on.width() / 2)
                };
                assert!(
                    inner as f64 > 24.0 * scale,
                    "{edge:?} at {scale}: {inner} of {length}"
                );
            }
        }
    }

    #[test]
    fn the_tabs_eye_is_upright_and_the_same_on_every_edge() {
        for scale in SCALES {
            for overlay in [true, false] {
                let eye = |edge: Edge| {
                    let model = tab_on(edge, scale);
                    let on = paint(&model, ResolvedTheme::Light, true);
                    let off = paint(&model, ResolvedTheme::Light, false);
                    let (left, top, right, bottom) = eye_box(&on, &off);
                    let canvas = if overlay { on } else { off };
                    canvas
                        .cropped(left, top, right - left, bottom - top)
                        .pixels()
                        .to_vec()
                };
                let lying = eye(Edge::Top);
                for edge in EDGES {
                    let other = eye(edge);
                    // One level apart is the arithmetic, not the shape.
                    assert!(
                        other.len() == lying.len()
                            && other.iter().zip(&lying).all(|(a, b)| near(*a, *b, 1)),
                        "{edge:?} at {scale}, overlay {overlay}"
                    );
                }
            }
        }
    }

    #[test]
    fn the_open_strip_fills_the_eye_while_on_and_dashes_it_while_off() {
        let mut model = model();
        open(&mut model);
        let clay = Clay::for_theme(ResolvedTheme::Light);
        let (_, eye) = model.button_rects()[1];
        let corner = (eye.x as u32 + 6, eye.y as u32 + 22);
        let on = paint(&model, ResolvedTheme::Light, true);
        assert_eq!(
            rgb(&on, corner.0, corner.1),
            (clay.active.r, clay.active.g, clay.active.b)
        );
        let off = paint(&model, ResolvedTheme::Light, false);
        assert_eq!(
            rgb(&off, corner.0, corner.1),
            (clay.panel.r, clay.panel.g, clay.panel.b)
        );
    }

    #[test]
    fn new_note_is_lit_tan_while_its_paper_is_up() {
        let mut model = model();
        open(&mut model);
        model.set_held(true);
        let clay = Clay::for_theme(ResolvedTheme::Dark);
        let (_, plus) = model.button_rects()[0];
        let canvas = paint(&model, ResolvedTheme::Dark, true);
        assert_eq!(
            rgb(&canvas, plus.x as u32 + 6, plus.y as u32 + 22),
            (clay.primary.r, clay.primary.g, clay.primary.b)
        );
    }

    #[test]
    fn a_hidden_drawer_paints_nothing() {
        let mut model = model();
        model.set_visible(false);
        let mut canvas = Canvas::new(10, 10);
        let clay = Clay::for_theme(ResolvedTheme::Dark);
        paint_drawer(
            &mut canvas,
            (0, 0),
            &model,
            &DrawerLook {
                clay: &clay,
                overlay_visible: true,
            },
        );
        assert!(canvas.pixels().iter().all(|p| *p == 0));
    }

    fn fonts() -> FontSet {
        FontSet::load(Typeface::Comfortaa, None).expect("embedded faces parse")
    }

    #[test]
    fn a_top_tooltip_hangs_under_its_button_with_the_tail_pointing_up() {
        let fonts = fonts();
        let strip = Rect::new(854, 0, 211, 56);
        let button = Rect::new(957, 6, 44, 44);
        let tip = layout_tip(
            DrawerAction::FocusMode,
            button,
            strip,
            Edge::Top,
            Rect::new(0, 0, 1920, 1032),
            true,
            &fonts,
            1.0,
        );
        assert_eq!(tip.rect.y, 76);
        assert_eq!(tip.rect.height, 27);
        assert_eq!(tip.rect.x, 979 - 21);
        let (tx, ty) = tip.tail[0];
        assert!((tx - 979.0).abs() < 1.0 && ty < tip.rect.y as f32);
        assert!(tip.window.contains(tip.rect.x, tip.rect.y));
        // "Focus mode" and three keycaps: wider than the label alone.
        assert!(tip.rect.width > 140, "{}", tip.rect.width);
    }

    #[test]
    fn a_right_edge_tooltip_sits_inside_the_screen_pointing_right() {
        let fonts = fonts();
        let strip = Rect::new(1864, 400, 56, 211);
        let button = Rect::new(1870, 407, 44, 44);
        let tip = layout_tip(
            DrawerAction::NewNote,
            button,
            strip,
            Edge::Right,
            Rect::new(0, 0, 1920, 1032),
            true,
            &fonts,
            1.0,
        );
        assert_eq!(tip.rect.right(), 1864 - 20);
        assert!(tip.tail[0].0 > tip.rect.right() as f32);
        assert_eq!(tip.rect.y + tip.rect.height / 2, 429);
    }

    #[test]
    fn a_tooltip_at_the_screens_edge_is_kept_on_it() {
        let fonts = fonts();
        let tip = layout_tip(
            DrawerAction::OpenPinlo,
            Rect::new(1870, 6, 44, 44),
            Rect::new(1709, 0, 211, 56),
            Edge::Top,
            Rect::new(0, 0, 1920, 1032),
            true,
            &fonts,
            1.0,
        );
        assert!(tip.rect.right() <= 1916);
    }

    #[test]
    fn the_tooltip_paints_its_box_its_label_and_its_keycaps() {
        let fonts = fonts();
        let tip = layout_tip(
            DrawerAction::FocusMode,
            Rect::new(957, 6, 44, 44),
            Rect::new(854, 0, 211, 56),
            Edge::Top,
            Rect::new(0, 0, 1920, 1032),
            true,
            &fonts,
            1.0,
        );
        for theme in [ResolvedTheme::Dark, ResolvedTheme::Light] {
            let clay = Clay::for_theme(theme);
            let mut canvas = Canvas::new(tip.window.width as u32, tip.window.height as u32);
            paint_tip(
                &mut canvas,
                (tip.window.x, tip.window.y),
                &tip,
                &clay,
                &fonts,
            );
            assert!(has(&canvas, clay.tip));
            assert!(has(&canvas, clay.keycap));
            assert!(has(&canvas, clay.tip_ink) || has(&canvas, clay.keycap_ink));
        }
    }

    #[test]
    fn every_label_and_key_is_in_both_pairs() {
        for typeface in [Typeface::Comfortaa, Typeface::Outfit] {
            let fonts = FontSet::load(typeface, None).unwrap();
            let body = fonts.face(Face::Body);
            for action in crate::drawer::BUTTONS {
                for text in [action.label(true), action.label(false)]
                    .into_iter()
                    .chain(action.keys().iter().copied())
                {
                    for ch in text.chars() {
                        assert!(body.has_own_glyph(ch), "{typeface:?} lacks {ch:?}");
                    }
                }
            }
        }
    }

    #[test]
    fn a_triangle_fills_its_inside_only() {
        let mut canvas = Canvas::new(20, 20);
        canvas.fill_triangle((2.0, 2.0), (18.0, 2.0), (2.0, 18.0), Color::rgb(255, 0, 0));
        assert_eq!(canvas.pixel_at(5, 5) >> 24, 255);
        assert_eq!(canvas.pixel_at(16, 16) >> 24, 0);
    }

    // ---- Ctrl+Shift+Alt+D's outline ----

    #[test]
    fn the_outline_draws_in_holds_then_grows_and_fades() {
        let start = glow_frame(0, 1.0).unwrap();
        assert_eq!(start.opacity, 0.0);
        let held = glow_frame(400, 1.0).unwrap();
        assert_eq!(
            held,
            GlowFrame {
                spread: 3.0,
                opacity: 1.0
            }
        );
        let going = glow_frame(900, 1.0).unwrap();
        assert!(going.spread > held.spread && going.opacity < 1.0);
        let late = glow_frame(GLOW_MS - 10, 1.0).unwrap();
        assert!(late.spread > going.spread && late.opacity < going.opacity);
        assert!(late.spread <= 3.0 + 30.0 + 0.01);
        assert_eq!(glow_frame(GLOW_MS, 1.0), None);
        // At 150 % it sits and grows 1.5 times as far.
        assert_eq!(glow_frame(400, 1.5).unwrap().spread, 4.5);
    }

    #[test]
    fn the_outlines_window_stays_on_the_tabs_screen() {
        let screen = Rect::new(-1920, 0, 1920, 1080);
        let tab = Rect::new(-1016, 0, 112, 16);
        let window = glow_window(tab, screen, 1.0);
        assert_eq!(window.y, 0, "not onto a screen above");
        assert!(window.x < tab.x && window.right() > tab.right());
        assert!(window.bottom() >= tab.bottom() + 3 + 30 + 7);
        // In a corner it stops at the screen's edges.
        let corner = glow_window(Rect::new(-1920, 0, 112, 16), screen, 1.0);
        assert_eq!((corner.x, corner.y), (-1920, 0));
    }

    #[test]
    fn the_outline_is_drawn_round_the_tab_not_over_it() {
        let tab = Rect::new(100, 0, 112, 16);
        let window = glow_window(tab, Rect::new(0, 0, 1920, 1080), 1.0);
        let mut canvas = Canvas::new(window.width as u32, window.height as u32);
        let frame = glow_frame(400, 1.0).unwrap();
        let clay = Clay::for_theme(ResolvedTheme::Dark);
        paint_glow(&mut canvas, (window.x, window.y), tab, 1.0, frame, &clay);
        let alpha =
            |x: i32, y: i32| canvas.pixel_at((x - window.x) as u32, (y - window.y) as u32) >> 24;
        assert_eq!(alpha(156, 8), 0, "the tab itself stays clear");
        assert!(alpha(156, 16 + 3) > 200, "a line just under it");
        assert!(alpha(100 - 3, 8) > 200, "and beside it");
        assert_eq!(alpha(156, 16 + 30), 0, "nothing far out while it holds");
    }

    /// `PINLO_SNAPSHOTS=<dir> cargo test -p pinlo-platform snapshot_glow -- --ignored`
    /// writes the outline at five moments, both themes, over a light and a
    /// dark backdrop.
    #[test]
    #[ignore]
    fn snapshot_glow() {
        let tab_model = model();
        for (theme, name) in [
            (ResolvedTheme::Dark, "dark"),
            (ResolvedTheme::Light, "light"),
        ] {
            let clay = Clay::for_theme(theme);
            let tab = tab_model.tab_rect();
            let window = glow_window(tab, Rect::new(0, 0, 1920, 1080), 1.0);
            for ms in [100u64, 400, 700, 950, 1200] {
                let mut canvas = Canvas::new(window.width as u32, window.height as u32);
                paint_drawer(
                    &mut canvas,
                    (window.x, window.y),
                    &tab_model,
                    &DrawerLook {
                        clay: &clay,
                        overlay_visible: true,
                    },
                );
                let mut glow = Canvas::new(window.width as u32, window.height as u32);
                paint_glow(
                    &mut glow,
                    (window.x, window.y),
                    tab,
                    1.0,
                    glow_frame(ms, 1.0).unwrap(),
                    &clay,
                );
                canvas.composite(&glow, 0, 0, 1.0);
                for (backdrop, bg) in [((240, 240, 240), "on-light"), ((30, 30, 32), "on-dark")] {
                    crate::paint::snapshot::write_bmp(
                        &canvas,
                        backdrop,
                        &format!("glow-{name}-{bg}-{ms}"),
                    );
                }
            }
        }
    }

    /// `PINLO_SNAPSHOTS=<dir> cargo test -p pinlo-platform snapshot_tab_eye
    /// -- --ignored` writes the tab with its eye open and closed, on a top and
    /// a left edge, at every scale, both themes.
    #[test]
    #[ignore]
    fn snapshot_tab_eye() {
        for (theme, name) in [
            (ResolvedTheme::Dark, "dark"),
            (ResolvedTheme::Light, "light"),
        ] {
            for scale in SCALES {
                for (edge, side) in [(Edge::Top, "top"), (Edge::Left, "left")] {
                    for (overlay, state) in [(true, "open"), (false, "closed")] {
                        let canvas = paint(&tab_on(edge, scale), theme, overlay);
                        let percent = (scale * 100.0).round();
                        crate::paint::snapshot::write_bmp(
                            &canvas,
                            (120, 120, 120),
                            &format!("tab-eye-{name}-{side}-{percent}-{state}"),
                        );
                    }
                }
            }
        }
    }

    /// `PINLO_SNAPSHOTS=<dir> cargo test -p pinlo-platform snapshot_drawer
    /// -- --ignored` writes the tab, the strip and a tooltip, both themes, for
    /// putting beside the drawings.
    #[test]
    #[ignore]
    fn snapshot_drawer() {
        let fonts = fonts();
        for (theme, name) in [
            (ResolvedTheme::Dark, "dark"),
            (ResolvedTheme::Light, "light"),
        ] {
            let backdrop = (220, 220, 232);
            let tab = paint(&model(), theme, true);
            crate::paint::snapshot::write_bmp(&tab, backdrop, &format!("drawer-tab-{name}"));
            let mut m = model();
            open(&mut m);
            let strip = paint(&m, theme, true);
            crate::paint::snapshot::write_bmp(&strip, backdrop, &format!("drawer-open-{name}"));
            let off = paint(&m, theme, false);
            crate::paint::snapshot::write_bmp(&off, backdrop, &format!("drawer-off-{name}"));
            let tip = layout_tip(
                DrawerAction::FocusMode,
                Rect::new(957, 6, 44, 44),
                Rect::new(854, 0, 211, 56),
                Edge::Top,
                Rect::new(0, 0, 1920, 1032),
                true,
                &fonts,
                1.0,
            );
            let clay = Clay::for_theme(theme);
            let mut canvas = Canvas::new(tip.window.width as u32, tip.window.height as u32);
            paint_tip(
                &mut canvas,
                (tip.window.x, tip.window.y),
                &tip,
                &clay,
                &fonts,
            );
            crate::paint::snapshot::write_bmp(&canvas, backdrop, &format!("drawer-tip-{name}"));
        }
    }
}
