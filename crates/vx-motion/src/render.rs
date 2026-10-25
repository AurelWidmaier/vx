//! Zeichnet eine Szene (`scene.rs`) auf der CPU mit tiny-skia – derselbe Code als WASM in der
//! Vorschau und nativ im Export, also dieselben Pixel (Regel 7). Ausgabe: RGBA 8 bit mit geradem
//! Alpha wie Text und Sticker; die Renderer behandeln das Ergebnis wie ein Bild.
//!
//! Knoten mit Deckkraft < 1, Mischmodus, Effekten oder Maske werden erst in eine eigene Ebene
//! gezeichnet und dann als Ganzes darübergelegt (wie in Grafikprogrammen: eine halb durchsichtige
//! Gruppe zeigt ihre Teile nicht durch einander hindurch).

use crate::path;
use crate::scene::*;
use std::cell::RefCell;
use std::collections::HashMap;
use tiny_skia::{
    BlendMode, FillRule, GradientStop, LineCap, LineJoin, LinearGradient, Mask, MaskType, Pixmap,
    PixmapPaint, Point, RadialGradient, Shader, SpreadMode, StrokeDash, Transform,
};
use vx_core::text::{TextAlign, TextCase, TextSpec};
use vx_text::TextRenderer;

/// Gerenderte Szene: nur der bedeckte Ausschnitt (`x`, `y` = Lage im Bild der Größe
/// `canvas_width` × `canvas_height`) als RGBA 8 bit, gerades Alpha, Zeile für Zeile. Grafiken
/// bedecken meist wenig vom Bild – ein voller 1080×1920-Puffer je Bild wäre unnötig teuer.
#[derive(Debug, Clone, PartialEq)]
pub struct MotionImage {
    pub canvas_width: u32,
    pub canvas_height: u32,
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub rgba: Vec<u8>,
}

impl MotionImage {
    /// Leeres Ergebnis (nichts sichtbar): 1×1 durchsichtig.
    fn empty(cw: u32, ch: u32) -> Self {
        MotionImage {
            canvas_width: cw,
            canvas_height: ch,
            x: 0,
            y: 0,
            width: 1,
            height: 1,
            rgba: vec![0; 4],
        }
    }

    /// Bildpunkt im Koordinatensystem des ganzen Bildes (außerhalb des Ausschnitts durchsichtig).
    pub fn pixel(&self, x: u32, y: u32) -> [u8; 4] {
        let (lx, ly) = (x as i64 - i64::from(self.x), y as i64 - i64::from(self.y));
        if lx < 0 || ly < 0 || lx >= i64::from(self.width) || ly >= i64::from(self.height) {
            return [0; 4];
        }
        let i = ((ly as usize) * self.width as usize + lx as usize) * 4;
        [
            self.rgba[i],
            self.rgba[i + 1],
            self.rgba[i + 2],
            self.rgba[i + 3],
        ]
    }

    /// Das ganze Bild (Ausschnitt eingesetzt) – für Tests und Standbilder.
    pub fn to_canvas(&self) -> Vec<u8> {
        let (cw, ch) = (self.canvas_width as usize, self.canvas_height as usize);
        let mut out = vec![0u8; cw * ch * 4];
        for ly in 0..self.height as usize {
            let y = ly as i64 + i64::from(self.y);
            if y < 0 || y >= ch as i64 {
                continue;
            }
            for lx in 0..self.width as usize {
                let x = lx as i64 + i64::from(self.x);
                if x < 0 || x >= cw as i64 {
                    continue;
                }
                let s = (ly * self.width as usize + lx) * 4;
                let d = (y as usize * cw + x as usize) * 4;
                out[d..d + 4].copy_from_slice(&self.rgba[s..s + 4]);
            }
        }
        out
    }
}

/// Größte Kantenlänge einer Szene (Schutz gegen unsinnige Größen aus Skripten).
pub const MAX_SIZE: u32 = 8192;
/// So viele gerasterte Texte bleiben im Speicher (Titel ändern sich selten zwischen Bildern).
const TEXT_CACHE: usize = 64;

thread_local! {
    /// Text-Renderer, den `Renderer::lend_text` für einen Skriptlauf hierher verleiht – damit
    /// `measure()` im Skript mit denselben Schriften setzt, mit denen danach gezeichnet wird.
    static LENT: RefCell<Option<TextRenderer>> = const { RefCell::new(None) };
    /// Rückfall ohne verliehenen Renderer (z. B. `params()` beim Übersetzen): nur Inter.
    static FALLBACK: RefCell<Option<TextRenderer>> = const { RefCell::new(None) };
}

/// Breite und Höhe des gesetzten Texts (Zeilenkasten, `TextRenderer::measure`).
pub(crate) fn measure_text(node: &TextNode) -> (f32, f32) {
    let spec = text_spec(node);
    LENT.with_borrow_mut(|lent| match lent {
        Some(r) => r.measure(&spec),
        None => {
            FALLBACK.with_borrow_mut(|f| f.get_or_insert_with(TextRenderer::new).measure(&spec))
        }
    })
}

/// Gibt den verliehenen Text-Renderer zurück – auch wenn das Skript abbricht.
struct Lent<'a>(&'a mut TextRenderer);

impl Drop for Lent<'_> {
    fn drop(&mut self) {
        if let Some(r) = LENT.with_borrow_mut(Option::take) {
            *self.0 = r;
        }
    }
}

pub struct Renderer {
    text: TextRenderer,
    text_cache: HashMap<String, Pixmap>,
    /// Maßstab des laufenden Renderns (Vorschau verkleinert); Effektgrößen skalieren mit.
    scale: f32,
}

impl Default for Renderer {
    fn default() -> Self {
        Self::new()
    }
}

fn to_transform(m: Matrix) -> Transform {
    Transform::from_row(m[0], m[1], m[2], m[3], m[4], m[5])
}

fn color(c: Color) -> tiny_skia::Color {
    tiny_skia::Color::from_rgba(
        c[0].clamp(0.0, 1.0),
        c[1].clamp(0.0, 1.0),
        c[2].clamp(0.0, 1.0),
        c[3].clamp(0.0, 1.0),
    )
    .unwrap_or(tiny_skia::Color::TRANSPARENT)
}

fn blend_mode(b: Blend) -> BlendMode {
    match b {
        Blend::Normal => BlendMode::SourceOver,
        Blend::Multiply => BlendMode::Multiply,
        Blend::Screen => BlendMode::Screen,
        Blend::Overlay => BlendMode::Overlay,
        Blend::Darken => BlendMode::Darken,
        Blend::Lighten => BlendMode::Lighten,
        Blend::ColorDodge => BlendMode::ColorDodge,
        Blend::ColorBurn => BlendMode::ColorBurn,
        Blend::HardLight => BlendMode::HardLight,
        Blend::SoftLight => BlendMode::SoftLight,
        Blend::Difference => BlendMode::Difference,
        Blend::Exclusion => BlendMode::Exclusion,
        Blend::Add => BlendMode::Plus,
    }
}

/// Verlauf in lokalen Koordinaten des Elements. Keine eigene Transform: tiny-skia legt die
/// Transform von `fill_path`/`stroke_path` selbst auf den Shader (sonst wirkte sie doppelt).
fn shader(p: &Paint) -> Shader<'static> {
    let stops = |s: &[(f32, Color)]| -> Vec<GradientStop> {
        s.iter()
            .map(|(pos, c)| GradientStop::new(pos.clamp(0.0, 1.0), color(*c)))
            .collect()
    };
    let last = |s: &[(f32, Color)]| {
        s.last()
            .map_or(tiny_skia::Color::TRANSPARENT, |x| color(x.1))
    };
    match p {
        Paint::Solid { color: c } => Shader::SolidColor(color(*c)),
        Paint::Linear { from, to, stops: s } => LinearGradient::new(
            Point::from_xy(from[0], from[1]),
            Point::from_xy(to[0], to[1]),
            stops(s),
            SpreadMode::Pad,
            Transform::identity(),
        )
        .unwrap_or(Shader::SolidColor(last(s))),
        Paint::Radial {
            center,
            radius,
            stops: s,
        } => {
            let c = Point::from_xy(center[0], center[1]);
            RadialGradient::new(
                c,
                0.0,
                c,
                radius.max(0.01),
                stops(s),
                SpreadMode::Pad,
                Transform::identity(),
            )
            .unwrap_or(Shader::SolidColor(last(s)))
        }
    }
}

fn paint(p: &Paint) -> tiny_skia::Paint<'static> {
    tiny_skia::Paint {
        shader: shader(p),
        anti_alias: true,
        ..Default::default()
    }
}

impl Renderer {
    pub fn new() -> Self {
        Renderer {
            text: TextRenderer::new(),
            text_cache: HashMap::new(),
            scale: 1.0,
        }
    }

    /// Schriften (wie bei Text-Clips) für Texte in Szenen.
    /// `f` läuft mit dem eigenen Text-Renderer als Maß für `measure()` (Skriptlauf).
    pub(crate) fn lend_text<R>(&mut self, f: impl FnOnce() -> R) -> R {
        let mine = std::mem::replace(&mut self.text, TextRenderer::empty());
        LENT.with_borrow_mut(|l| *l = Some(mine));
        let _back = Lent(&mut self.text);
        f()
    }

    pub fn add_font(&mut self, id: &str, data: Vec<u8>) {
        self.text.add_font(id, data);
        self.text_cache.clear();
    }

    pub fn render(&mut self, scene: &Scene) -> MotionImage {
        self.render_scaled(scene, 1.0)
    }

    /// Wie `render`, aber im Maßstab `scale` (Vorschau beim Abspielen: Player-Auflösung statt voller
    /// Größe). Effekte (Weichzeichnen, Schein, Schatten) skalieren mit, damit das Bild gleich wirkt.
    pub fn render_scaled(&mut self, scene: &Scene, scale: f32) -> MotionImage {
        let scale = scale.clamp(0.05, 1.0);
        self.scale = scale;
        let w = ((scene.width as f32 * scale).round() as u32).clamp(1, MAX_SIZE);
        let h = ((scene.height as f32 * scale).round() as u32).clamp(1, MAX_SIZE);
        let root = [scale, 0.0, 0.0, scale, 0.0, 0.0];
        // Bedeckter Bereich aller Knoten (samt Effekt-Rand), aufs Bild begrenzt.
        let mut area: Option<[f32; 4]> = None;
        for node in &scene.nodes {
            if node.common().opacity <= 0.0 {
                continue;
            }
            let Some(b) = self.content_bounds(node, concat(root, node.common().matrix)) else {
                continue;
            };
            let b = inflate(b, effect_margin(&node.common().effects, scale));
            area = Some(match area {
                None => b,
                Some(a) => [
                    a[0].min(b[0]),
                    a[1].min(b[1]),
                    a[2].max(b[2]),
                    a[3].max(b[3]),
                ],
            });
        }
        let Some(a) = area else {
            return MotionImage::empty(w, h);
        };
        let x0 = a[0].floor().clamp(0.0, w as f32);
        let y0 = a[1].floor().clamp(0.0, h as f32);
        let x1 = a[2].ceil().clamp(0.0, w as f32);
        let y1 = a[3].ceil().clamp(0.0, h as f32);
        let Some(mut canvas) = Pixmap::new((x1 - x0) as u32, (y1 - y0) as u32) else {
            return MotionImage::empty(w, h);
        };
        let origin = concat([1.0, 0.0, 0.0, 1.0, -x0, -y0], root);
        for node in &scene.nodes {
            self.draw(&mut canvas, node, origin);
        }
        MotionImage {
            canvas_width: w,
            canvas_height: h,
            x: x0 as i32,
            y: y0 as i32,
            width: canvas.width(),
            height: canvas.height(),
            rgba: unpremultiply(canvas.take()),
        }
    }

    fn draw(&mut self, target: &mut Pixmap, node: &Node, parent: Matrix) {
        let c = node.common();
        if c.opacity <= 0.0 {
            return;
        }
        let m = concat(parent, c.matrix);
        let masked = matches!(node, Node::Group(g) if g.mask.is_some());
        let isolate =
            c.opacity < 1.0 || c.blend != Blend::Normal || !c.effects.is_empty() || masked;
        if !isolate {
            self.draw_content(target, node, m);
            return;
        }
        // Ebene nur so groß wie Inhalt + Effekt-Rand: Weichzeichnen und Zusammensetzen kosten pro
        // Pixel – eine volle 1080×1920-Ebene je Effekt war zu langsam für die Vorschau (gemessen).
        let Some(content) = self.content_bounds(node, m) else {
            return;
        };
        let margin = effect_margin(&c.effects, self.scale);
        let (cw, ch) = (target.width() as f32, target.height() as f32);
        // Inhalt knapp außerhalb des Bildes zählt mit (sein Schatten/Schein kann hereinragen).
        let x0 = (content[0] - margin).max(-margin).floor();
        let y0 = (content[1] - margin).max(-margin).floor();
        let x1 = (content[2] + margin).min(cw + margin).ceil();
        let y1 = (content[3] + margin).min(ch + margin).ceil();
        if x1 <= x0 || y1 <= y0 || x1 < 0.0 || y1 < 0.0 || x0 > cw || y0 > ch {
            return;
        }
        let Some(mut layer) = Pixmap::new((x1 - x0) as u32, (y1 - y0) as u32) else {
            return;
        };
        let lm = concat([1.0, 0.0, 0.0, 1.0, -x0, -y0], m);
        self.draw_content(&mut layer, node, lm);
        if let Node::Group(g) = node
            && let Some(mask_node) = &g.mask
        {
            self.apply_mask(&mut layer, mask_node, g.mask_mode, lm);
        }
        let layer = apply_effects(layer, &c.effects, self.scale);
        target.draw_pixmap(
            x0 as i32,
            y0 as i32,
            layer.as_ref(),
            &PixmapPaint {
                opacity: c.opacity.clamp(0.0, 1.0),
                blend_mode: blend_mode(c.blend),
                ..Default::default()
            },
            Transform::identity(),
            None,
        );
    }

    /// Inhalt eines Knotens ohne seine eigene Deckkraft/Mischung/Effekte.
    fn draw_content(&mut self, target: &mut Pixmap, node: &Node, m: Matrix) {
        match node {
            Node::Group(g) => {
                for child in &g.children {
                    self.draw(target, child, m);
                }
            }
            Node::Shape(s) => draw_shape(target, s, m),
            Node::Text(t) => self.draw_text(target, t, m),
        }
    }

    fn apply_mask(&mut self, layer: &mut Pixmap, mask_node: &Node, mode: MaskMode, m: Matrix) {
        let Some(mut mp) = Pixmap::new(layer.width(), layer.height()) else {
            return;
        };
        self.draw(&mut mp, mask_node, m);
        let kind = if mode == MaskMode::Luma {
            MaskType::Luminance
        } else {
            MaskType::Alpha
        };
        let mut mask = Mask::from_pixmap(mp.as_ref(), kind);
        if mode == MaskMode::Invert {
            for v in mask.data_mut() {
                *v = 255 - *v;
            }
        }
        layer.apply_mask(&mask);
    }

    /// Gerasterter Text (Cache je Aussehen); `None` bei leerem Text.
    fn text_pixmap(&mut self, t: &TextNode) -> Option<&Pixmap> {
        if t.text.trim().is_empty() || t.size <= 0.0 {
            return None;
        }
        let spec = text_spec(t);
        let key = serde_json::to_string(&spec).unwrap_or_default();
        if !self.text_cache.contains_key(&key) {
            if self.text_cache.len() >= TEXT_CACHE {
                self.text_cache.clear();
            }
            let img = self.text.rasterize(&spec);
            let pm = pixmap_from_straight(img.width, img.height, &img.rgba)?;
            self.text_cache.insert(key.clone(), pm);
        }
        self.text_cache.get(&key)
    }

    /// Bezugspunkt (z. B. Mitte) des Textbilds auf den Ursprung des Knotens legen.
    fn text_offset(t: &TextNode, pm: &Pixmap) -> Matrix {
        [
            1.0,
            0.0,
            0.0,
            1.0,
            -t.anchor[0] * pm.width() as f32,
            -t.anchor[1] * pm.height() as f32,
        ]
    }

    /// Rechteck des Inhalts in Zielpixeln `[x0, y0, x1, y1]` (ohne eigene Effekte, mit denen der Kinder).
    fn content_bounds(&mut self, node: &Node, m: Matrix) -> Option<[f32; 4]> {
        match node {
            Node::Group(g) => {
                let mut out: Option<[f32; 4]> = None;
                for child in &g.children {
                    let cm = concat(m, child.common().matrix);
                    let Some(b) = self.content_bounds(child, cm) else {
                        continue;
                    };
                    let b = inflate(b, effect_margin(&child.common().effects, self.scale));
                    out = Some(match out {
                        None => b,
                        Some(o) => [
                            o[0].min(b[0]),
                            o[1].min(b[1]),
                            o[2].max(b[2]),
                            o[3].max(b[3]),
                        ],
                    });
                }
                out
            }
            Node::Shape(s) => {
                let r = path::to_tiny(&s.path)?.bounds();
                let b = transform_rect(m, [r.left(), r.top(), r.right(), r.bottom()]);
                // Kontur ragt über den Pfad hinaus (Gehrung bis zum Doppelten der halben Breite).
                let stroke = s.stroke.as_ref().map_or(0.0, |st| st.width * max_scale(m));
                Some(inflate(b, stroke + 1.0))
            }
            Node::Text(t) => {
                let pm = self.text_pixmap(t)?;
                let (w, h) = (pm.width() as f32, pm.height() as f32);
                let o = Self::text_offset(t, pm);
                Some(inflate(transform_rect(concat(m, o), [0.0, 0.0, w, h]), 2.0))
            }
        }
    }

    fn draw_text(&mut self, target: &mut Pixmap, t: &TextNode, m: Matrix) {
        let Some(pm) = self.text_pixmap(t) else {
            return;
        };
        let offset = Self::text_offset(t, pm);
        target.draw_pixmap(
            0,
            0,
            pm.as_ref(),
            &PixmapPaint {
                quality: tiny_skia::FilterQuality::Bicubic,
                ..Default::default()
            },
            to_transform(concat(m, offset)),
            None,
        );
    }
}

fn draw_shape(target: &mut Pixmap, s: &Shape, m: Matrix) {
    let ops = match s.trim {
        Some([a, b]) if a > 0.0 || b < 1.0 => path::trim(&s.path, a, b),
        _ => s.path.clone(),
    };
    let Some(p) = path::to_tiny(&ops) else {
        return;
    };
    let t = to_transform(m);
    if let Some(fill) = &s.fill {
        let rule = if s.even_odd {
            FillRule::EvenOdd
        } else {
            FillRule::Winding
        };
        target.fill_path(&p, &paint(fill), rule, t, None);
    }
    if let Some(st) = &s.stroke
        && st.width > 0.0
    {
        let stroke = tiny_skia::Stroke {
            width: st.width,
            line_cap: match st.cap {
                Cap::Butt => LineCap::Butt,
                Cap::Round => LineCap::Round,
                Cap::Square => LineCap::Square,
            },
            line_join: match st.join {
                Join::Miter => LineJoin::Miter,
                Join::Round => LineJoin::Round,
                Join::Bevel => LineJoin::Bevel,
            },
            dash: if st.dash.len() >= 2 {
                StrokeDash::new(st.dash.clone(), st.dash_offset)
            } else {
                None
            },
            ..Default::default()
        };
        target.stroke_path(&p, &paint(&st.paint), &stroke, t, None);
    }
}

#[cfg(test)]
pub(crate) fn text_spec_for_test(text: &str, size: f32, weight: u16) -> TextSpec {
    text_spec(&TextNode {
        text: text.into(),
        size,
        weight,
        ..TextNode::default()
    })
}

fn text_spec(t: &TextNode) -> TextSpec {
    let c = |c: Color| c.map(f64::from);
    TextSpec {
        text: t.text.clone(),
        font: t.font.clone(),
        weight: t.weight.clamp(100, 900),
        italic: t.italic,
        underline: false,
        text_case: TextCase::None,
        size: f64::from(t.size),
        color: c(t.color),
        align: match t.align.as_str() {
            "left" => TextAlign::Left,
            "right" => TextAlign::Right,
            _ => TextAlign::Center,
        },
        line_height: f64::from(t.line_height),
        letter_spacing: f64::from(t.letter_spacing),
        stroke_width: f64::from(t.stroke_width),
        stroke_color: c(t.stroke_color),
        shadow_opacity: 0.0,
        shadow_color: [0.0; 4],
        shadow_offset: [0.0; 2],
        shadow_blur: 0.0,
        background: 0.0,
        background_color: [0.0; 4],
        background_radius: 0.0,
        visible_chars: t.visible_chars,
        cursor: false,
        highlight: None,
        glow: 0.0,
        glow_color: [0.0; 4],
        glow_radius: 0.0,
        curve: 0.0,
    }
}

/// Gerades → vormultipliziertes Alpha (tiny-skia rechnet vormultipliziert).
fn pixmap_from_straight(w: u32, h: u32, rgba: &[u8]) -> Option<Pixmap> {
    let mut data = rgba.to_vec();
    for px in data.as_chunks_mut::<4>().0 {
        let a = u16::from(px[3]);
        for v in &mut px[..3] {
            *v = ((u16::from(*v) * a + 127) / 255) as u8;
        }
    }
    Pixmap::from_vec(data, tiny_skia::IntSize::from_wh(w, h)?)
}

fn unpremultiply(mut data: Vec<u8>) -> Vec<u8> {
    for px in data.as_chunks_mut::<4>().0 {
        let a = u32::from(px[3]);
        if a == 0 {
            px[..3].fill(0);
        } else if a < 255 {
            for v in &mut px[..3] {
                *v = ((u32::from(*v) * 255 + a / 2) / a).min(255) as u8;
            }
        }
    }
    data
}

// ---- Geometrie der Ebenen ------------------------------------------------------------

fn transform_rect(m: Matrix, r: [f32; 4]) -> [f32; 4] {
    let pts = [[r[0], r[1]], [r[2], r[1]], [r[0], r[3]], [r[2], r[3]]];
    let mut out = [f32::MAX, f32::MAX, f32::MIN, f32::MIN];
    for [x, y] in pts {
        let (tx, ty) = (m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]);
        out = [
            out[0].min(tx),
            out[1].min(ty),
            out[2].max(tx),
            out[3].max(ty),
        ];
    }
    out
}

fn inflate(r: [f32; 4], by: f32) -> [f32; 4] {
    [r[0] - by, r[1] - by, r[2] + by, r[3] + by]
}

/// Größte Streckung einer Abbildung (für Konturbreiten).
fn max_scale(m: Matrix) -> f32 {
    (m[0] * m[0] + m[1] * m[1])
        .max(m[2] * m[2] + m[3] * m[3])
        .sqrt()
}

/// Wie weit Effekte über den Inhalt hinausreichen (Gauß ≈ 3 σ).
fn effect_margin(effects: &[Effect], scale: f32) -> f32 {
    let margin = effects
        .iter()
        .map(|e| match *e {
            Effect::Blur { radius } => 3.0 * radius,
            Effect::Glow { radius, .. } => 3.0 * radius,
            Effect::Shadow { dx, dy, blur, .. } => dx.abs().max(dy.abs()) + 3.0 * blur,
        })
        .fold(0.0, f32::max);
    (margin * scale).ceil()
}

// ---- Effekte -------------------------------------------------------------------------

fn apply_effects(mut layer: Pixmap, effects: &[Effect], scale: f32) -> Pixmap {
    let (w, h) = (layer.width() as usize, layer.height() as usize);
    let mut under: Vec<Pixmap> = Vec::new();
    for e in effects {
        match e.scaled(scale) {
            Effect::Blur { radius } => blur(&mut layer, radius),
            // Schein und Schatten sind einfarbig: nur die Deckung weichzeichnen, dann einfärben.
            Effect::Glow {
                radius,
                color: c,
                strength,
            } => {
                let soft = soft_alpha(&alpha_plane(&layer), w, h, radius, 0.0, 0.0);
                // Stärke > 1 macht den Schein dichter (heller), nicht breiter.
                under.extend(colorize(&soft, w, h, c, strength.clamp(0.0, 3.0)));
            }
            Effect::Shadow {
                dx,
                dy,
                blur: r,
                color: c,
            } => {
                let soft = soft_alpha(&alpha_plane(&layer), w, h, r, dx, dy);
                under.extend(colorize(&soft, w, h, c, 1.0));
            }
        }
    }
    if under.is_empty() {
        return layer;
    }
    let Some(mut out) = Pixmap::new(layer.width(), layer.height()) else {
        return layer;
    };
    for u in &under {
        out.draw_pixmap(
            0,
            0,
            u.as_ref(),
            &PixmapPaint::default(),
            Transform::identity(),
            None,
        );
    }
    out.draw_pixmap(
        0,
        0,
        layer.as_ref(),
        &PixmapPaint::default(),
        Transform::identity(),
        None,
    );
    out
}

fn alpha_plane(p: &Pixmap) -> Vec<f32> {
    p.data()
        .as_chunks::<4>()
        .0
        .iter()
        .map(|px| f32::from(px[3]) / 255.0)
        .collect()
}

/// Deckung um (dx, dy) verschoben und weichgezeichnet. Große Radien rechnen in reduzierter
/// Auflösung (½ ab σ 6, ¼ ab σ 16) und werden bilinear zurückgerechnet – das Ergebnis ist ohnehin
/// weich, der Aufwand sinkt auf ¼ bzw. 1/16.
fn soft_alpha(a: &[f32], w: usize, h: usize, sigma: f32, dx: f32, dy: f32) -> Vec<f32> {
    let f = if sigma >= 16.0 {
        4
    } else if sigma >= 6.0 {
        2
    } else {
        1
    };
    let (sw, sh) = (w.div_ceil(f), h.div_ceil(f));
    let mut small = vec![0f32; sw * sh];
    for y in 0..h {
        for x in 0..w {
            small[(y / f) * sw + x / f] += a[y * w + x];
        }
    }
    let norm = 1.0 / (f * f) as f32;
    for v in &mut small {
        *v *= norm;
    }
    box_blur_plane(&mut small, sw, sh, sigma / f as f32);
    // Zurück auf volle Auflösung, dabei verschieben (Mitte der kleinen Zelle i liegt bei (i + ½)·f).
    let sample = |u: f32, v: f32| -> f32 {
        let (u, v) = (u - 0.5, v - 0.5);
        let (x0, y0) = (u.floor(), v.floor());
        let (fx, fy) = (u - x0, v - y0);
        let get = |x: f32, y: f32| {
            if x < 0.0 || y < 0.0 || x >= sw as f32 || y >= sh as f32 {
                0.0
            } else {
                small[y as usize * sw + x as usize]
            }
        };
        let top = get(x0, y0) * (1.0 - fx) + get(x0 + 1.0, y0) * fx;
        let bottom = get(x0, y0 + 1.0) * (1.0 - fx) + get(x0 + 1.0, y0 + 1.0) * fx;
        top * (1.0 - fy) + bottom * fy
    };
    let mut out = vec![0f32; w * h];
    for y in 0..h {
        for x in 0..w {
            let u = (x as f32 + 0.5 - dx) / f as f32;
            let v = (y as f32 + 0.5 - dy) / f as f32;
            out[y * w + x] = sample(u, v);
        }
    }
    out
}

/// Einfarbige Ebene aus einer Deckung (vormultipliziert).
fn colorize(a: &[f32], w: usize, h: usize, c: Color, strength: f32) -> Option<Pixmap> {
    let mut p = Pixmap::new(w as u32, h as u32)?;
    let [r, g, b, ca] = c.map(|v| v.clamp(0.0, 1.0));
    for (px, &alpha) in p.data_mut().as_chunks_mut::<4>().0.iter_mut().zip(a) {
        let al = (alpha * ca * strength).clamp(0.0, 1.0);
        px[0] = (r * al * 255.0).round() as u8;
        px[1] = (g * al * 255.0).round() as u8;
        px[2] = (b * al * 255.0).round() as u8;
        px[3] = (al * 255.0).round() as u8;
    }
    Some(p)
}

/// Breiten der drei Kästen einer Gauß-Näherung (Kovesi, „Fast almost-Gaussian filtering“) als Radien.
fn box_radii(sigma: f32) -> [usize; 3] {
    let ideal = (12.0 * sigma * sigma / 3.0 + 1.0).sqrt();
    let mut lower = ideal.floor() as i32;
    if lower % 2 == 0 {
        lower -= 1;
    }
    let upper = lower + 2;
    let m = ((12.0 * sigma * sigma - 3.0 * (lower * lower) as f32 - 12.0 * lower as f32 - 9.0)
        / (-4.0 * lower as f32 - 4.0))
        .round() as i32;
    [0, 1, 2].map(|i| (if i < m { lower } else { upper }).max(1) as usize / 2)
}

fn box_blur_plane(data: &mut [f32], w: usize, h: usize, sigma: f32) {
    if sigma < 0.5 {
        return;
    }
    let mut tmp = Vec::new();
    for r in box_radii(sigma) {
        if r == 0 {
            continue;
        }
        for y in 0..h {
            box_plane_line(data, y * w, 1, w, r, &mut tmp);
        }
        for x in 0..w {
            box_plane_line(data, x, w, h, r, &mut tmp);
        }
    }
}

fn box_plane_line(
    data: &mut [f32],
    start: usize,
    stride: usize,
    n: usize,
    r: usize,
    tmp: &mut Vec<f32>,
) {
    tmp.clear();
    tmp.extend((0..n).map(|i| data[start + i * stride]));
    let inv = 1.0 / (2 * r + 1) as f32;
    let mut sum: f32 = tmp.iter().take(r.min(n)).sum();
    for i in 0..n {
        if i + r < n {
            sum += tmp[i + r];
        }
        data[start + i * stride] = sum * inv;
        if i >= r {
            sum -= tmp[i - r];
        }
    }
}

/// Gauß-Näherung durch drei Kastenfilter (Standardabweichung `sigma`), nur im Bereich mit Inhalt.
fn blur(p: &mut Pixmap, sigma: f32) {
    if sigma < 0.5 {
        return;
    }
    let (w, h) = (p.width() as usize, p.height() as usize);
    let Some((x0, y0, x1, y1)) = content_bounds(p.data(), w, h) else {
        return;
    };
    let radii = box_radii(sigma);
    let margin = (3.0 * sigma).ceil() as usize + 2;
    let bx0 = x0.saturating_sub(margin);
    let by0 = y0.saturating_sub(margin);
    let bx1 = (x1 + margin).min(w - 1);
    let by1 = (y1 + margin).min(h - 1);
    let data = p.data_mut();
    let mut line = Vec::new();
    for r in radii {
        if r == 0 {
            continue;
        }
        for y in by0..=by1 {
            box_line(data, (y * w + bx0) * 4, 4, bx1 - bx0 + 1, r, &mut line);
        }
        for x in bx0..=bx1 {
            box_line(data, (by0 * w + x) * 4, w * 4, by1 - by0 + 1, r, &mut line);
        }
    }
}

/// Ein Kastenfilter (Radius `r`) entlang einer Zeile/Spalte mit laufender Summe, Ränder = 0.
fn box_line(
    data: &mut [u8],
    start: usize,
    stride: usize,
    n: usize,
    r: usize,
    tmp: &mut Vec<[u32; 4]>,
) {
    tmp.clear();
    tmp.extend((0..n).map(|i| {
        let o = start + i * stride;
        [data[o], data[o + 1], data[o + 2], data[o + 3]].map(u32::from)
    }));
    let width = (2 * r + 1) as u32;
    let mut sum = [0u32; 4];
    for px in tmp.iter().take(r.min(n)) {
        for k in 0..4 {
            sum[k] += px[k];
        }
    }
    for i in 0..n {
        if i + r < n {
            for k in 0..4 {
                sum[k] += tmp[i + r][k];
            }
        }
        let o = start + i * stride;
        for k in 0..4 {
            data[o + k] = ((sum[k] + width / 2) / width) as u8;
        }
        if i >= r {
            for k in 0..4 {
                sum[k] -= tmp[i - r][k];
            }
        }
    }
}

fn content_bounds(data: &[u8], w: usize, h: usize) -> Option<(usize, usize, usize, usize)> {
    let (mut x0, mut y0, mut x1, mut y1) = (w, h, 0, 0);
    for y in 0..h {
        let row = &data[y * w * 4..(y + 1) * w * 4];
        for x in 0..w {
            if row[x * 4 + 3] != 0 {
                x0 = x0.min(x);
                x1 = x1.max(x);
                y0 = y0.min(y);
                y1 = y1.max(y);
            }
        }
    }
    (x0 <= x1).then_some((x0, y0, x1, y1))
}
