//! Text setzen und rastern – EIN Rasterer für Vorschau (als WASM) und Export (nativ), damit Text
//! in beiden pixelgleich aussieht (Browser-Text sähe anders aus).
//!
//! Setzen und Shaping: `cosmic-text` (rustybuzz), Glyphen: swash. Nur eigene Schriften (keine
//! Systemschriften): mitgeliefert ist Inter (OFL, `fonts/`), weitere kommen als Datei dazu
//! (`add_font`, Fontsource). Ergebnis: RGBA 8 bit mit geradem Alpha, Farben codiert wie Bilder –
//! die Renderer behandeln Text wie ein Bild (Eingangs-Pass nach linear).
//!
//! Aufbau von unten nach oben: Hintergrund-Kasten, Schatten, Kontur, Füllung. Die Kontur kommt aus
//! einer euklidischen Distanztransformation der Füllung (exakt und linear in der Bildgröße, auch
//! bei dicken Konturen in 4K).

use cosmic_text::{
    Align, Attrs, Buffer, Color, Family, FontSystem, Metrics, Shaping, Style, SwashCache, Weight,
    fontdb,
};
use std::collections::HashMap;
use vx_core::text::{TextAlign, TextSpec};

/// Schrift, die immer da ist (auch ohne Internet) und als Ersatz dient.
pub const DEFAULT_FONT: &str = "inter";
const DEFAULT_FAMILY: &str = "Inter";

const BUNDLED: [&[u8]; 4] = [
    include_bytes!("../fonts/inter-latin-400-normal.ttf"),
    include_bytes!("../fonts/inter-latin-ext-400-normal.ttf"),
    include_bytes!("../fonts/inter-latin-700-normal.ttf"),
    include_bytes!("../fonts/inter-latin-ext-700-normal.ttf"),
];

/// Gerasterter Text.
#[derive(Debug, Clone, PartialEq)]
pub struct TextImage {
    pub width: u32,
    pub height: u32,
    /// RGBA 8 bit, gerades Alpha, Zeile für Zeile.
    pub rgba: Vec<u8>,
}

pub struct TextRenderer {
    fonts: FontSystem,
    cache: SwashCache,
    /// Schrift-Kennung (Fontsource-ID) → Familienname in der Font-Datenbank.
    families: HashMap<String, String>,
}

impl Default for TextRenderer {
    fn default() -> Self {
        Self::new()
    }
}

impl TextRenderer {
    pub fn new() -> Self {
        let mut db = fontdb::Database::new();
        for data in BUNDLED {
            db.load_font_data(data.to_vec());
        }
        let mut families = HashMap::new();
        families.insert(DEFAULT_FONT.to_owned(), DEFAULT_FAMILY.to_owned());
        TextRenderer {
            fonts: FontSystem::new_with_locale_and_db("en-US".into(), db),
            cache: SwashCache::new(),
            families,
        }
    }

    /// Schriftdatei (TTF/OTF) unter der Kennung `id` hinzufügen (mehrere Dateien je Kennung:
    /// Stärken, Kursiv, Zeichensatz-Teile).
    pub fn add_font(&mut self, id: &str, data: Vec<u8>) {
        let db = self.fonts.db_mut();
        let before: Vec<fontdb::ID> = db.faces().map(|f| f.id).collect();
        db.load_font_data(data);
        let family = db
            .faces()
            .find(|f| !before.contains(&f.id))
            .and_then(|f| f.families.first().map(|(name, _)| name.clone()));
        if let Some(family) = family {
            self.families.insert(id.to_owned(), family);
        }
    }

    pub fn has_font(&self, id: &str) -> bool {
        self.families.contains_key(id)
    }

    /// Text setzen und rastern. Fehlt die Schrift, wird mit Inter gesetzt.
    pub fn rasterize(&mut self, spec: &TextSpec) -> TextImage {
        let family = self
            .families
            .get(&spec.font)
            .cloned()
            .unwrap_or_else(|| DEFAULT_FAMILY.to_owned());
        let size = spec.size.max(1.0) as f32;
        let metrics = Metrics::new(size, size * spec.line_height.max(0.1) as f32);
        let attrs = Attrs::new()
            .family(Family::Name(&family))
            .weight(Weight(spec.weight))
            .style(if spec.italic {
                Style::Italic
            } else {
                Style::Normal
            })
            .letter_spacing(spec.letter_spacing as f32);
        let align = match spec.align {
            TextAlign::Left => Align::Left,
            TextAlign::Center => Align::Center,
            TextAlign::Right => Align::Right,
        };
        // Erst ohne Breite messen (keine Umbrüche), dann mit der breitesten Zeile ausrichten.
        let mut buffer = Buffer::new(&mut self.fonts, metrics);
        buffer.set_size(None, None);
        buffer.set_text(&spec.text, &attrs, Shaping::Advanced, Some(align));
        buffer.shape_until_scroll(&mut self.fonts, false);
        let mut text_w = 0f32;
        let mut text_h = 0f32;
        for run in buffer.layout_runs() {
            text_w = text_w.max(run.line_w);
            text_h = text_h.max(run.line_top + run.line_height);
        }
        let text_w = text_w.ceil().max(1.0);
        buffer.set_size(Some(text_w), None);
        buffer.shape_until_scroll(&mut self.fonts, false);
        let text_h = text_h.ceil().max(1.0);

        // Ränder: Kontur, Schatten (Versatz + Weichheit), Hintergrund-Polster.
        let stroke = spec.stroke_width.max(0.0);
        let pad_bg = if spec.background > 0.0 {
            (spec.size * 0.25).ceil()
        } else {
            0.0
        };
        let shadow = if spec.shadow_opacity > 0.0 {
            spec.shadow_blur * 2.0 + spec.shadow_offset[0].abs().max(spec.shadow_offset[1].abs())
        } else {
            0.0
        };
        let margin = (stroke + shadow + pad_bg + 2.0).ceil() as i32;
        let w = (text_w as i32 + 2 * margin) as usize;
        let h = (text_h as i32 + 2 * margin) as usize;

        // Füllung als Abdeckung 0..1
        let mut fill = vec![0f32; w * h];
        buffer.draw(
            &mut self.fonts,
            &mut self.cache,
            Color::rgba(255, 255, 255, 255),
            |x, y, gw, gh, color| {
                let a = f32::from(color.a()) / 255.0;
                for dy in 0..gh as i32 {
                    for dx in 0..gw as i32 {
                        let (px, py) = (x + dx + margin, y + dy + margin);
                        if px >= 0 && py >= 0 && (px as usize) < w && (py as usize) < h {
                            let i = py as usize * w + px as usize;
                            fill[i] = fill[i].max(a);
                        }
                    }
                }
            },
        );

        let silhouette = if stroke > 0.0 {
            dilate(&fill, w, h, stroke as f32)
        } else {
            fill.clone()
        };
        let shadow_mask = if spec.shadow_opacity > 0.0 {
            let shifted = shift(
                &silhouette,
                w,
                h,
                spec.shadow_offset[0].round() as i32,
                spec.shadow_offset[1].round() as i32,
            );
            blur(&shifted, w, h, spec.shadow_blur as f32)
        } else {
            Vec::new()
        };

        let mut out = vec![[0f32; 4]; w * h]; // vormultipliziert
        if spec.background > 0.0 {
            let (x0, y0) = ((margin as f64 - pad_bg), (margin as f64 - pad_bg));
            let (x1, y1) = (
                x0 + text_w as f64 + 2.0 * pad_bg,
                y0 + text_h as f64 + 2.0 * pad_bg,
            );
            let r = spec
                .background_radius
                .min((x1 - x0) / 2.0)
                .min((y1 - y0) / 2.0);
            let c = spec.background_color;
            let alpha = (c[3] * spec.background) as f32;
            for y in 0..h {
                for x in 0..w {
                    let cov = rounded_rect(x as f64 + 0.5, y as f64 + 0.5, x0, y0, x1, y1, r);
                    if cov > 0.0 {
                        over(&mut out[y * w + x], c, alpha * cov as f32);
                    }
                }
            }
        }
        for i in 0..w * h {
            if !shadow_mask.is_empty() {
                let a = shadow_mask[i] * (spec.shadow_color[3] * spec.shadow_opacity) as f32;
                over(&mut out[i], spec.shadow_color, a);
            }
            if stroke > 0.0 {
                over(
                    &mut out[i],
                    spec.stroke_color,
                    silhouette[i] * spec.stroke_color[3] as f32,
                );
            }
            over(&mut out[i], spec.color, fill[i] * spec.color[3] as f32);
        }

        let mut rgba = Vec::with_capacity(w * h * 4);
        for p in &out {
            let a = p[3];
            let un = |c: f32| {
                if a > 1e-6 {
                    ((c / a).clamp(0.0, 1.0) * 255.0).round() as u8
                } else {
                    0
                }
            };
            rgba.extend_from_slice(&[
                un(p[0]),
                un(p[1]),
                un(p[2]),
                (a.clamp(0.0, 1.0) * 255.0).round() as u8,
            ]);
        }
        TextImage {
            width: w as u32,
            height: h as u32,
            rgba,
        }
    }
}

/// `src` mit Deckkraft `a` über den (vormultiplizierten) Bildpunkt legen.
fn over(dst: &mut [f32; 4], color: [f64; 4], a: f32) {
    if a <= 0.0 {
        return;
    }
    let k = 1.0 - a;
    for c in 0..3 {
        dst[c] = color[c] as f32 * a + dst[c] * k;
    }
    dst[3] = a + dst[3] * k;
}

/// Abdeckung eines Rechtecks mit runden Ecken am Punkt (x, y) (1 px Kantenglättung).
fn rounded_rect(x: f64, y: f64, x0: f64, y0: f64, x1: f64, y1: f64, r: f64) -> f64 {
    let (cx, cy) = ((x0 + x1) / 2.0, (y0 + y1) / 2.0);
    let (hx, hy) = ((x1 - x0) / 2.0 - r, (y1 - y0) / 2.0 - r);
    let (dx, dy) = ((x - cx).abs() - hx, (y - cy).abs() - hy);
    let outside = (dx.max(0.0).powi(2) + dy.max(0.0).powi(2)).sqrt() + dx.max(dy).min(0.0) - r;
    (0.5 - outside).clamp(0.0, 1.0)
}

/// Verschieben um (dx, dy) Bildpunkte (außerhalb = 0).
fn shift(src: &[f32], w: usize, h: usize, dx: i32, dy: i32) -> Vec<f32> {
    let mut out = vec![0f32; w * h];
    for y in 0..h as i32 {
        for x in 0..w as i32 {
            let (sx, sy) = (x - dx, y - dy);
            if sx >= 0 && sy >= 0 && (sx as usize) < w && (sy as usize) < h {
                out[y as usize * w + x as usize] = src[sy as usize * w + sx as usize];
            }
        }
    }
    out
}

/// Weichzeichnen: dreimal Kastenfilter (≈ Gauß) mit Radius `r`, waagerecht und senkrecht.
fn blur(src: &[f32], w: usize, h: usize, r: f32) -> Vec<f32> {
    let radius = (r / 1.7).round() as usize;
    if radius == 0 {
        return src.to_vec();
    }
    let mut a = src.to_vec();
    let mut b = vec![0f32; w * h];
    for _ in 0..3 {
        box_pass(&a, &mut b, w, h, radius, true);
        box_pass(&b, &mut a, w, h, radius, false);
    }
    a
}

fn box_pass(src: &[f32], dst: &mut [f32], w: usize, h: usize, r: usize, horizontal: bool) {
    let (outer, inner) = if horizontal { (h, w) } else { (w, h) };
    let at = |o: usize, i: usize| if horizontal { o * w + i } else { i * w + o };
    let norm = 1.0 / (2 * r + 1) as f32;
    for o in 0..outer {
        let mut sum = 0f32;
        for i in 0..=r.min(inner - 1) {
            sum += src[at(o, i)];
        }
        for i in 0..inner {
            dst[at(o, i)] = sum * norm;
            let add = i + r + 1;
            if add < inner {
                sum += src[at(o, add)];
            }
            if i >= r {
                sum -= src[at(o, i - r)];
            }
        }
    }
}

/// Kontur: Abdeckung im Abstand ≤ `r` um die Füllung (Distanztransformation, weiche Kante 1 px).
fn dilate(fill: &[f32], w: usize, h: usize, r: f32) -> Vec<f32> {
    // Quadrierte Abstände zu „innen“ (Abdeckung ≥ 0,5) nach Felzenszwalb & Huttenlocher.
    const INF: f32 = 1e20;
    let mut d: Vec<f32> = fill
        .iter()
        .map(|&a| if a >= 0.5 { 0.0 } else { INF })
        .collect();
    let mut f = vec![0f32; w.max(h)];
    let mut out = vec![0f32; w.max(h)];
    for x in 0..w {
        for y in 0..h {
            f[y] = d[y * w + x];
        }
        edt_1d(&f[..h], &mut out[..h]);
        for y in 0..h {
            d[y * w + x] = out[y];
        }
    }
    for y in 0..h {
        f[..w].copy_from_slice(&d[y * w..y * w + w]);
        edt_1d(&f[..w], &mut out[..w]);
        d[y * w..y * w + w].copy_from_slice(&out[..w]);
    }
    d.iter()
        .zip(fill)
        .map(|(&sq, &a)| {
            // Kantenglättung: Abstand zum Rand ≈ Abstand zur nächsten Mitte − (Abdeckung − ½)
            let dist = sq.sqrt() + 0.5 - a.min(0.5);
            (r + 0.5 - dist).clamp(0.0, 1.0).max(a)
        })
        .collect()
}

/// 1D-Distanztransformation (quadriert) der unteren Hüllkurve von Parabeln.
fn edt_1d(f: &[f32], d: &mut [f32]) {
    let n = f.len();
    let mut v = vec![0usize; n];
    let mut z = vec![0f32; n + 1];
    let mut k = 0usize;
    z[0] = f32::NEG_INFINITY;
    z[1] = f32::INFINITY;
    for q in 1..n {
        loop {
            let p = v[k];
            let s =
                ((f[q] + (q * q) as f32) - (f[p] + (p * p) as f32)) / (2.0 * (q as f32 - p as f32));
            if s <= z[k] && k > 0 {
                k -= 1;
                continue;
            }
            if s <= z[k] {
                // k == 0: erste Parabel ersetzen
                v[0] = q;
                z[0] = f32::NEG_INFINITY;
                z[1] = f32::INFINITY;
                break;
            }
            k += 1;
            v[k] = q;
            z[k] = s;
            z[k + 1] = f32::INFINITY;
            break;
        }
    }
    k = 0;
    for (q, out) in d.iter_mut().enumerate() {
        while z[k + 1] < q as f32 {
            k += 1;
        }
        let p = v[k];
        let dq = q as f32 - p as f32;
        *out = dq * dq + f[p];
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use vx_core::text::{TextAlign, TextSpec};

    fn spec(text: &str) -> TextSpec {
        TextSpec {
            text: text.into(),
            font: "inter".into(),
            weight: 700,
            italic: false,
            size: 64.0,
            color: [1.0, 1.0, 1.0, 1.0],
            align: TextAlign::Center,
            line_height: 1.2,
            letter_spacing: 0.0,
            stroke_width: 0.0,
            stroke_color: [0.0, 0.0, 0.0, 1.0],
            shadow_opacity: 0.0,
            shadow_color: [0.0, 0.0, 0.0, 1.0],
            shadow_offset: [0.0, 0.0],
            shadow_blur: 0.0,
            background: 0.0,
            background_color: [0.0, 0.0, 0.0, 1.0],
            background_radius: 0.0,
        }
    }

    fn alpha_sum(img: &TextImage) -> u64 {
        img.rgba.chunks(4).map(|p| u64::from(p[3])).sum()
    }

    #[test]
    fn renders_text_with_the_bundled_font() {
        let mut r = TextRenderer::new();
        let img = r.rasterize(&spec("Hallo Ü"));
        assert!(
            img.width > 150 && img.height > 60,
            "{}×{}",
            img.width,
            img.height
        );
        assert!(alpha_sum(&img) > 1000, "Glyphen gezeichnet");
        // Weiß bleibt weiß (gerades Alpha)
        let opaque = img.rgba.chunks(4).find(|p| p[3] == 255).unwrap();
        assert_eq!(&opaque[..3], &[255, 255, 255]);
        // Zwei Zeilen sind höher, eine längere Zeile ist breiter
        let two = r.rasterize(&spec("Hallo\nWelt"));
        assert!(two.height > img.height);
        assert!(r.rasterize(&spec("Hallo Welt, ein langer Satz")).width > img.width);
    }

    #[test]
    fn stroke_shadow_and_background_add_coverage() {
        let mut r = TextRenderer::new();
        let plain = r.rasterize(&spec("Ab"));
        let mut s = spec("Ab");
        s.stroke_width = 6.0;
        let stroked = r.rasterize(&s);
        assert!(alpha_sum(&stroked) > alpha_sum(&plain));
        // Kontur ist schwarz: es gibt dunkle, deckende Bildpunkte
        assert!(stroked.rgba.chunks(4).any(|p| p[3] == 255 && p[0] < 10));
        let mut b = spec("Ab");
        b.background = 1.0;
        let boxed = r.rasterize(&b);
        // Ecke des Hintergrunds (innen) deckend
        let mid_row = (boxed.height / 2) as usize * boxed.width as usize * 4;
        assert_eq!(boxed.rgba[mid_row + 4 * 4 + 3], 255);
        let mut sh = spec("Ab");
        sh.shadow_opacity = 1.0;
        sh.shadow_offset = [8.0, 8.0];
        sh.shadow_blur = 4.0;
        assert!(alpha_sum(&r.rasterize(&sh)) > alpha_sum(&plain));
    }

    #[test]
    fn distance_transform_matches_brute_force() {
        let (w, h) = (12, 9);
        let mut fill = vec![0f32; w * h];
        fill[4 * w + 5] = 1.0;
        fill[2 * w + 2] = 1.0;
        let out = dilate(&fill, w, h, 2.0);
        for y in 0..h {
            for x in 0..w {
                let d = [(5.0, 4.0), (2.0, 2.0)]
                    .iter()
                    .map(|(cx, cy): &(f32, f32)| {
                        ((x as f32 - cx).powi(2) + (y as f32 - cy).powi(2)).sqrt()
                    })
                    .fold(f32::INFINITY, f32::min);
                let expected = (2.0 + 0.5 - (d + 0.5 - 0.0f32.min(0.5))).clamp(0.0, 1.0);
                let a = fill[y * w + x];
                assert!((out[y * w + x] - expected.max(a)).abs() < 1e-4, "{x},{y}");
            }
        }
    }
}
