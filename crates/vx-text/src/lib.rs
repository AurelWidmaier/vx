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
pub mod svg;

use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use vx_core::text::{TextAlign, TextSpec, shown_text};

/// Schrift, die immer da ist (auch ohne Internet) und als Ersatz dient.
pub const DEFAULT_FONT: &str = "inter";

/// Inter latin + latin-ext (Fontsource) und ein eigener Symbol-Teil (Inter 4.1, U+2000–2BFF per
/// `pyftsubset --unicodes=U+2000-2BFF --layout-features='*' --no-hinting`): Pfeile, Mathe, ✓ ★ ▶ …
/// fehlen in den Fontsource-Teilen. Er dient allen Schriften als Rückfall (`spans`).
/// Dazu Inter 900 (Black) latin + latin-ext für Schlagwörter in Motion Graphics (Film-Spezifikation);
/// Symbole in 900 fallen auf den 700er-Teil zurück.
const BUNDLED: [&[u8]; 8] = [
    include_bytes!("../fonts/inter-latin-400-normal.ttf"),
    include_bytes!("../fonts/inter-latin-ext-400-normal.ttf"),
    include_bytes!("../fonts/inter-symbols-400-normal.ttf"),
    include_bytes!("../fonts/inter-latin-700-normal.ttf"),
    include_bytes!("../fonts/inter-latin-ext-700-normal.ttf"),
    include_bytes!("../fonts/inter-symbols-700-normal.ttf"),
    include_bytes!("../fonts/inter-latin-900-normal.ttf"),
    include_bytes!("../fonts/inter-latin-ext-900-normal.ttf"),
];

/// Gerasterter Text.
#[derive(Debug, Clone, PartialEq)]
pub struct TextImage {
    pub width: u32,
    pub height: u32,
    /// RGBA 8 bit, gerades Alpha, Zeile für Zeile.
    pub rgba: Vec<u8>,
}

/// Ein Zeichensatz-Teil einer Schrift (Fontsource liefert latin, latin-ext … als eigene Dateien).
/// Jeder Teil bekommt eine eigene interne Familie; welche Zeichen er abdeckt, steht in `chars`.
/// Dateien mit (fast) gleicher Abdeckung – derselbe Teil in anderen Stärken – bilden einen Teil.
struct FaceGroup {
    family: String,
    chars: HashSet<u32>,
}

/// Gleicher Zeichensatz-Teil, wenn sich die Abdeckungen zu mindestens 80 % decken (Jaccard).
fn same_subset(a: &HashSet<u32>, b: &HashSet<u32>) -> bool {
    let common = a.intersection(b).count();
    let all = a.len() + b.len() - common;
    all > 0 && common * 5 >= all * 4
}

pub struct TextRenderer {
    fonts: FontSystem,
    cache: SwashCache,
    /// Schrift-Kennung (Fontsource-ID) → ihre Zeichensatz-Teile.
    groups: HashMap<String, Vec<FaceGroup>>,
}

/// Unicode-Zeichen, die eine Schriftdatei enthält (cmap).
fn coverage(data: &[u8], index: u32) -> HashSet<u32> {
    let mut set = HashSet::new();
    if let Some(cmap) = ttf_parser::Face::parse(data, index)
        .ok()
        .and_then(|f| f.tables().cmap)
    {
        for sub in cmap.subtables {
            if sub.is_unicode() {
                sub.codepoints(|c| {
                    set.insert(c);
                });
            }
        }
    }
    set
}

impl Default for TextRenderer {
    fn default() -> Self {
        Self::new()
    }
}

impl TextRenderer {
    pub fn new() -> Self {
        let mut r = Self::empty();
        for data in BUNDLED {
            r.add_font(DEFAULT_FONT, data.to_vec());
        }
        r
    }

    /// Ohne jede Schrift (auch ohne Inter): billiger Platzhalter, z. B. solange ein Renderer
    /// verliehen ist. Text darin setzt nichts.
    pub fn empty() -> Self {
        TextRenderer {
            fonts: FontSystem::new_with_locale_and_db("en-US".into(), fontdb::Database::new()),
            cache: SwashCache::new(),
            groups: HashMap::new(),
        }
    }

    /// Schriftdatei (TTF/OTF) unter der Kennung `id` hinzufügen (mehrere Dateien je Kennung:
    /// Stärken, Kursiv, Zeichensatz-Teile).
    ///
    /// Warum eigene Familien je Teil: cosmic-text sucht ein fehlendes Zeichen in irgendeiner
    /// Schrift der Datenbank (z. B. „ő“ in Inter statt im latin-ext-Teil der gewählten Schrift).
    /// Mit eigenen Familien wählt `rasterize` den Teil je Zeichen selbst.
    pub fn add_font(&mut self, id: &str, data: Vec<u8>) {
        let db = self.fonts.db_mut();
        let ids = db.load_font_source(fontdb::Source::Binary(Arc::new(data)));
        for fid in ids {
            let Some(mut info) = db.face(fid).cloned() else {
                continue;
            };
            let chars = db.with_face_data(fid, coverage).unwrap_or_default();
            db.remove_face(fid);
            if chars.is_empty() {
                continue;
            }
            let groups = self.groups.entry(id.to_owned()).or_default();
            let family = match groups.iter_mut().find(|g| same_subset(&g.chars, &chars)) {
                Some(g) => {
                    g.chars.extend(chars);
                    g.family.clone()
                }
                None => {
                    let family = format!("vx:{id}:{}", groups.len());
                    groups.push(FaceGroup {
                        family: family.clone(),
                        chars,
                    });
                    family
                }
            };
            // Größter Teil zuerst: er deckt meist den ganzen Text (latin-ext enthält auch ASCII),
            // dann bleibt der Text ein Stück und die Unterschneidung durchgehend.
            groups.sort_by_key(|g| std::cmp::Reverse(g.chars.len()));
            info.families = vec![(family, fontdb::Language::English_UnitedStates)];
            db.push_face_info(info);
        }
    }

    pub fn has_font(&self, id: &str) -> bool {
        self.groups.contains_key(id)
    }

    /// Text in Stücke je Zeichensatz-Teil zerlegen (Leerzeichen bleiben beim laufenden Teil).
    /// Fehlt die Schrift, gilt Inter. Zeichen, die keiner Teil der Schrift enthält (z. B. „→“),
    /// kommen aus Inter – sonst stünde dort ein Ersatzkasten.
    fn spans<'t>(&self, font: &str, text: &'t str) -> Vec<(&'t str, String)> {
        let fallback = self.groups.get(DEFAULT_FONT).map_or(&[][..], Vec::as_slice);
        let own = self.groups.get(font).map_or(&[][..], Vec::as_slice);
        let groups: Vec<&FaceGroup> = if own.is_empty() {
            fallback.iter().collect()
        } else if font == DEFAULT_FONT {
            own.iter().collect()
        } else {
            own.iter().chain(fallback).collect()
        };
        if groups.is_empty() {
            return vec![(text, String::new())];
        }
        let mut out = Vec::new();
        let mut start = 0;
        let mut current = 0;
        for (i, ch) in text.char_indices() {
            let next = if ch.is_whitespace() {
                current
            } else {
                groups
                    .iter()
                    .position(|g| g.chars.contains(&u32::from(ch)))
                    .unwrap_or(current)
            };
            if next != current && i > start {
                out.push((&text[start..i], groups[current].family.clone()));
                start = i;
            }
            current = next;
        }
        out.push((&text[start..], groups[current].family.clone()));
        out
    }

    /// Breite und Höhe des gesetzten Texts in Pixeln (Zeilenkasten ohne Kontur, Schatten und
    /// Rand) – dasselbe Layout wie `rasterize`, z. B. für Pillen und Kästen um Text in Skripten.
    pub fn measure(&mut self, spec: &TextSpec) -> (f32, f32) {
        let (text, _) = shown_text(&spec.text, spec.text_case, spec.highlight.is_some());
        let (_, w, h) = self.layout(spec, &text);
        (w, h)
    }

    /// Setzt `text` (schon in Schreibweise) mit den Angaben aus `spec`: Puffer mit der Breite der
    /// breitesten Zeile, Breite und Höhe (aufgerundet, mindestens 1).
    fn layout(&mut self, spec: &TextSpec, text: &str) -> (Buffer, f32, f32) {
        let spans = self.spans(&spec.font, text);
        let size = spec.size.max(1.0) as f32;
        let metrics = Metrics::new(size, size * spec.line_height.max(0.1) as f32);
        let attrs = Attrs::new()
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
        buffer.set_rich_text(
            spans
                .iter()
                .map(|(s, family)| (*s, attrs.clone().family(Family::Name(family)))),
            &attrs,
            Shaping::Advanced,
            Some(align),
        );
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
        (buffer, text_w, text_h.ceil().max(1.0))
    }

    /// Text setzen und rastern. Fehlt die Schrift, wird mit Inter gesetzt.
    pub fn rasterize(&mut self, spec: &TextSpec) -> TextImage {
        let (text, marked) = shown_text(&spec.text, spec.text_case, spec.highlight.is_some());
        let (buffer, text_w, text_h) = self.layout(spec, &text);
        let size = spec.size.max(1.0) as f32;

        // 1. Füllung gerade rastern (Abdeckung 0..1), mit Unterstrich je Zeile. Glyph für Glyph:
        //    die Schreibmaschine lässt Zeichen weg (Layout bleibt), hervorgehobene Zeichen kommen
        //    in eine eigene Abdeckung (später mit Verlauf gefärbt).
        let pad = 2i32;
        let sw = (text_w as i32 + 2 * pad) as usize;
        let sh = (text_h as i32 + 2 * pad) as usize;
        let mut straight = vec![0f32; sw * sh];
        let mut marked_cov = vec![0f32; if marked.is_empty() { 0 } else { sw * sh }];
        // Zeichen vor jeder Zeile (ohne Umbrüche) – Zählung wie `visible_chars`.
        let line_texts: Vec<&str> = text.split('\n').collect();
        let mut line_start = Vec::with_capacity(line_texts.len());
        let mut count = 0u32;
        for l in &line_texts {
            line_start.push(count);
            count += l.chars().count() as u32;
        }
        let visible = spec.visible_chars.unwrap_or(u32::MAX);
        // Cursor: hinter dem letzten sichtbaren Zeichen (x, Grundlinie), sonst am Zeilenanfang.
        let mut cursor_at: Option<(f32, f32)> = None;
        let mut first_line: Option<(f32, f32)> = None;
        let runs: Vec<_> = buffer
            .layout_runs()
            .map(|run| {
                let base = line_start.get(run.line_i).copied().unwrap_or(0);
                let line = line_texts.get(run.line_i).copied().unwrap_or("");
                let glyphs: Vec<_> = run
                    .glyphs
                    .iter()
                    .map(|g| {
                        let index = base + line[..g.start.min(line.len())].chars().count() as u32;
                        (g.physical((0.0, run.line_y), 1.0), index, g.x, g.w)
                    })
                    .collect();
                (run.line_y, glyphs)
            })
            .collect();
        for (line_y, glyphs) in &runs {
            if first_line.is_none() {
                first_line = Some((glyphs.first().map_or(0.0, |g| g.2), *line_y));
            }
            for (physical, index, x, gw) in glyphs {
                if *index >= visible {
                    continue;
                }
                cursor_at = Some((x + gw, *line_y));
                let is_marked = marked.iter().any(|(a, b)| index >= a && index < b);
                let target = if is_marked {
                    &mut marked_cov
                } else {
                    &mut straight
                };
                self.cache.with_pixels(
                    &mut self.fonts,
                    physical.cache_key,
                    Color::rgba(255, 255, 255, 255),
                    |gx, gy, color| {
                        let (px, py) = (physical.x + gx + pad, physical.y + gy + pad);
                        if px >= 0 && py >= 0 && (px as usize) < sw && (py as usize) < sh {
                            let i = py as usize * sw + px as usize;
                            target[i] = target[i].max(f32::from(color.a()) / 255.0);
                        }
                    },
                );
            }
        }
        if spec.cursor {
            let (x, line_y) = cursor_at.or(first_line).unwrap_or((0.0, size));
            let bar = (size * 0.07).max(1.0);
            let x0 = x + size * 0.06 + pad as f32;
            fill_rect(
                &mut straight,
                sw,
                sh,
                x0,
                line_y - size * 0.8 + pad as f32,
                x0 + bar,
                line_y + size * 0.12 + pad as f32,
            );
        }
        if spec.underline {
            // Unter der Grundlinie, Dicke ~6 % der Schriftgröße (mind. 1 px), über die Zeilenbreite.
            let thick = (spec.size * 0.06).max(1.0) as f32;
            for run in buffer.layout_runs() {
                let (Some(first), Some(last)) = (run.glyphs.first(), run.glyphs.last()) else {
                    continue;
                };
                let x0 = first.x.min(last.x) + pad as f32;
                let x1 = (first.x + first.w).max(last.x + last.w) + pad as f32;
                let y0 = run.line_y + size * 0.1 + pad as f32;
                fill_rect(&mut straight, sw, sh, x0, y0, x1, y0 + thick);
            }
        }
        // 2. Kurve: Füllung auf einen Bogen abbilden; Rand, Schatten usw. folgen der Form.
        let (bent, fw, fh) = bend(&straight, sw, sh, spec.curve);
        let bent_marked = if marked_cov.is_empty() {
            Vec::new()
        } else {
            bend(&marked_cov, sw, sh, spec.curve).0
        };

        // 3. Ränder: Kontur, Schatten (Versatz + Weichheit), Leuchten, Hintergrund-Polster.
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
        let glow = if spec.glow > 0.0 {
            spec.glow_radius * 2.0
        } else {
            0.0
        };
        let margin = (stroke + shadow.max(glow) + pad_bg + 2.0).ceil() as i32;
        let w = fw + 2 * margin as usize;
        let h = fh + 2 * margin as usize;
        let mut fill = vec![0f32; w * h];
        let mut marked_fill = vec![0f32; if bent_marked.is_empty() { 0 } else { w * h }];
        for y in 0..fh {
            let row = (y + margin as usize) * w + margin as usize;
            fill[row..row + fw].copy_from_slice(&bent[y * fw..(y + 1) * fw]);
            if !marked_fill.is_empty() {
                marked_fill[row..row + fw].copy_from_slice(&bent_marked[y * fw..(y + 1) * fw]);
            }
        }
        // Silhouette für Kontur/Schatten/Leuchten: normale und hervorgehobene Zeichen zusammen.
        let all = if marked_fill.is_empty() {
            fill.clone()
        } else {
            fill.iter()
                .zip(&marked_fill)
                .map(|(a, b)| a.max(*b))
                .collect()
        };
        // Verlauf der Hervorhebung über ihre waagerechte Ausdehnung.
        let marked_span = (!marked_fill.is_empty()).then(|| {
            let (mut x0, mut x1) = (w, 0);
            for y in 0..h {
                for x in 0..w {
                    if marked_fill[y * w + x] > 0.0 {
                        x0 = x0.min(x);
                        x1 = x1.max(x);
                    }
                }
            }
            (x0 as f32, (x1.max(x0 + 1)) as f32)
        });

        let silhouette = if stroke > 0.0 {
            dilate(&all, w, h, stroke as f32)
        } else {
            all.clone()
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
        // Leuchten: weicher Schein um die Form (leicht verbreitert, damit er auch bei dünner
        // Schrift sichtbar ist), unter Kontur und Füllung.
        let glow_mask = if spec.glow > 0.0 {
            let grown = dilate(&silhouette, w, h, (spec.glow_radius * 0.15) as f32);
            blur(&grown, w, h, spec.glow_radius as f32)
        } else {
            Vec::new()
        };

        let mut out = vec![[0f32; 4]; w * h]; // vormultipliziert
        if spec.background > 0.0 {
            let (x0, y0) = ((margin as f64 - pad_bg), (margin as f64 - pad_bg));
            let (x1, y1) = (x0 + fw as f64 + 2.0 * pad_bg, y0 + fh as f64 + 2.0 * pad_bg);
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
            if !glow_mask.is_empty() {
                let a = (glow_mask[i] * (spec.glow_color[3] * spec.glow) as f32 * 1.6).min(1.0);
                over(&mut out[i], spec.glow_color, a);
            }
            if stroke > 0.0 {
                over(
                    &mut out[i],
                    spec.stroke_color,
                    silhouette[i] * spec.stroke_color[3] as f32,
                );
            }
            over(&mut out[i], spec.color, fill[i] * spec.color[3] as f32);
            if let (Some([c1, c2]), Some((x0, x1))) = (spec.highlight, marked_span) {
                let k = (((i % w) as f32 - x0) / (x1 - x0)).clamp(0.0, 1.0) as f64;
                let c = [0, 1, 2, 3].map(|j| c1[j] + (c2[j] - c1[j]) * k);
                over(&mut out[i], c, marked_fill[i] * c[3] as f32);
            }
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
/// Rechteck mit Kantenglättung (Teilabdeckung an den Rändern) in eine Abdeckung zeichnen.
fn fill_rect(dst: &mut [f32], w: usize, h: usize, x0: f32, y0: f32, x1: f32, y1: f32) {
    let cover = |a: f32, b: f32, p: f32| (b.min(p + 1.0) - a.max(p)).clamp(0.0, 1.0);
    let ys = (y0.floor().max(0.0) as usize)..(y1.ceil().max(0.0) as usize).min(h);
    for y in ys {
        let cy = cover(y0, y1, y as f32);
        let xs = (x0.floor().max(0.0) as usize)..(x1.ceil().max(0.0) as usize).min(w);
        for x in xs {
            let c = cy * cover(x0, x1, x as f32);
            let i = y * w + x;
            dst[i] = dst[i].max(c);
        }
    }
}

/// Abdeckung bilinear lesen (außerhalb = 0).
fn sample(src: &[f32], w: usize, h: usize, x: f64, y: f64) -> f32 {
    let (x, y) = (x - 0.5, y - 0.5);
    let (x0, y0) = (x.floor(), y.floor());
    let (fx, fy) = ((x - x0) as f32, (y - y0) as f32);
    let at = |xi: f64, yi: f64| -> f32 {
        if xi < 0.0 || yi < 0.0 || xi >= w as f64 || yi >= h as f64 {
            0.0
        } else {
            src[yi as usize * w + xi as usize]
        }
    };
    let top = at(x0, y0) * (1.0 - fx) + at(x0 + 1.0, y0) * fx;
    let bottom = at(x0, y0 + 1.0) * (1.0 - fx) + at(x0 + 1.0, y0 + 1.0) * fx;
    top * (1.0 - fy) + bottom * fy
}

/// Kurve: gerade gesetzte Füllung auf einen Kreisbogen abbilden. `amount` −1..1 = Anteil eines
/// Halbkreises (positiv: Bogen nach oben, Mitte der Schrift auf dem Kreis). Liefert das neue Bild
/// mit Breite und Höhe; bei ~0 unverändert.
fn bend(src: &[f32], w: usize, h: usize, amount: f64) -> (Vec<f32>, usize, usize) {
    let theta = amount.abs().min(1.0) * std::f64::consts::PI;
    if theta < 1e-3 || w < 2 {
        return (src.to_vec(), w, h);
    }
    let (wf, hf) = (w as f64, h as f64);
    let radius = wf / theta;
    // Bogen nach unten = gespiegelt rechnen (Quelle und Ergebnis senkrecht spiegeln).
    let down = amount < 0.0;
    let src_y = |y: f64| if down { hf - y } else { y };
    // Lage eines Quellpunkts (u, v) relativ zum Kreismittelpunkt (y nach unten).
    let place = |u: f64, v: f64| {
        let r = radius + (hf / 2.0 - v);
        let phi = (u - wf / 2.0) / radius;
        (r * phi.sin(), -r * phi.cos())
    };
    let (mut minx, mut miny, mut maxx, mut maxy) = (f64::MAX, f64::MAX, f64::MIN, f64::MIN);
    for i in 0..=64 {
        let u = wf * i as f64 / 64.0;
        for v in [0.0, hf] {
            let (x, y) = place(u, v);
            minx = minx.min(x);
            maxx = maxx.max(x);
            miny = miny.min(y);
            maxy = maxy.max(y);
        }
    }
    let ow = (maxx - minx).ceil() as usize + 2;
    let oh = (maxy - miny).ceil() as usize + 2;
    let mut out = vec![0f32; ow * oh];
    for oy in 0..oh {
        for ox in 0..ow {
            let px = ox as f64 + 0.5 + minx - 1.0;
            let py = oy as f64 + 0.5 + miny - 1.0;
            let r = (px * px + py * py).sqrt();
            let phi = px.atan2(-py);
            let u = phi * radius + wf / 2.0;
            let v = hf / 2.0 - (r - radius);
            if u < 0.0 || u > wf || v < 0.0 || v > hf {
                continue;
            }
            let row = if down { oh - 1 - oy } else { oy };
            out[row * ow + ox] = sample(src, w, h, u, src_y(v));
        }
    }
    (out, ow, oh)
}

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
    use vx_core::text::{TextAlign, TextCase, TextSpec, apply_case};

    #[test]
    fn letter_case_is_applied_unicode_aware() {
        assert_eq!(
            apply_case("Grüße aus Köln", TextCase::Upper),
            "GRÜSSE AUS KÖLN"
        );
        assert_eq!(apply_case("HALLO Welt", TextCase::Lower), "hallo welt");
        assert_eq!(
            apply_case("hallo wELT-test", TextCase::Title),
            "Hallo Welt-Test"
        );
    }

    #[test]
    fn bending_keeps_coverage_and_flat_text_is_unchanged() {
        let (w, h) = (200, 20);
        let src = vec![1.0f32; w * h];
        let (flat, fw, fh) = bend(&src, w, h, 0.0);
        assert_eq!((fw, fh), (w, h));
        assert_eq!(flat, src);
        let (up, uw, uh) = bend(&src, w, h, 0.5);
        // Bogen: schmaler, aber höher; die Fläche bleibt ungefähr gleich.
        assert!(uw < w && uh > h, "{uw}x{uh}");
        let area: f32 = up.iter().sum();
        assert!((area / (w * h) as f32 - 1.0).abs() < 0.05, "{area}");
        // Nach unten = senkrecht gespiegelt
        let (down, dw, dh) = bend(&src, w, h, -0.5);
        assert_eq!((dw, dh), (uw, uh));
        for y in 0..uh {
            for x in 0..uw {
                assert!((down[y * uw + x] - up[(uh - 1 - y) * uw + x]).abs() < 1e-4);
            }
        }
    }

    #[test]
    fn characters_use_the_subset_of_the_chosen_font() {
        let r = TextRenderer::new();
        let groups = &r.groups[DEFAULT_FONT];
        assert_eq!(groups.len(), 3, "latin, latin-ext, Symbole");
        let text = "Gruß Łódź ok € → ✓ ≤";
        let spans = r.spans(DEFAULT_FONT, text);
        // Jedes Zeichen kommt aus einem Teil, der es enthält.
        for (s, family) in &spans {
            let g = groups.iter().find(|g| &g.family == family).unwrap();
            for ch in s.chars().filter(|c| !c.is_whitespace()) {
                assert!(g.chars.contains(&u32::from(ch)), "{ch} in {family}");
            }
        }
        assert_eq!(spans.iter().map(|(s, _)| *s).collect::<String>(), text);
        // Unbekannte Schrift → Inter
        assert_eq!(r.spans("gibt-es-nicht", "A")[0].1, groups[0].family);
    }

    #[test]
    fn black_weight_is_bundled() {
        let mut r = TextRenderer::new();
        let mut s = spec("VIDEO-EDITOR");
        let ink = |img: TextImage| img.rgba.chunks(4).map(|p| u64::from(p[3])).sum::<u64>();
        s.weight = 700;
        let bold = ink(r.rasterize(&s));
        s.weight = 900;
        let black = ink(r.rasterize(&s));
        // Inter Black hat deutlich dickere Striche (sonst wäre 900 auf 700 zurückgefallen).
        assert!(black * 10 > bold * 11, "{black} vs {bold}");
    }

    #[test]
    fn measure_matches_the_rasterized_layout() {
        let mut r = TextRenderer::new();
        let mut s = spec("Preis");
        let (w, h) = r.measure(&s);
        let img = r.rasterize(&s);
        // Raster = Zeilenkasten + fester Rand (ohne Kontur/Schatten), für jeden Text gleich.
        let margin = (img.width - w as u32, img.height - h as u32);
        assert!(
            margin.0 > 0 && margin.0 <= 8 && margin == (margin.0, margin.0),
            "{margin:?}"
        );
        s.text = "Preis Preis".into();
        let (lw, lh) = r.measure(&s);
        let long = r.rasterize(&s);
        assert_eq!((long.width - lw as u32, long.height - lh as u32), margin);
        assert!(lw > 1.9 * w);
        s.size *= 2.0;
        let (w2, h2) = r.measure(&s);
        assert!(w2 > 3.8 * w && h2 > 1.9 * h, "{w2} {h2}");
    }

    #[test]
    fn missing_characters_fall_back_to_inter() {
        let mut r = TextRenderer::new();
        // Schrift, die nur latin hat (wie die meisten Fontsource-Schriften ohne Pfeile)
        r.add_font("nur-latin", BUNDLED[0].to_vec());
        let own = r.groups["nur-latin"][0].family.clone();
        let spans = r.spans("nur-latin", "Weiter → jetzt");
        assert_eq!(spans.len(), 3, "{spans:?}");
        assert_eq!(spans[0].1, own);
        assert_eq!(spans[1].0, "→ ");
        let symbols = &r.groups[DEFAULT_FONT];
        assert!(
            symbols
                .iter()
                .any(|g| g.family == spans[1].1 && g.chars.contains(&0x2192))
        );
        assert_eq!(spans[2].1, own);
    }

    fn spec(text: &str) -> TextSpec {
        TextSpec {
            text: text.into(),
            font: "inter".into(),
            weight: 700,
            italic: false,
            underline: false,
            text_case: vx_core::text::TextCase::None,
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
            glow: 0.0,
            glow_color: [1.0, 0.85, 0.35, 1.0],
            glow_radius: 0.0,
            curve: 0.0,
            visible_chars: None,
            cursor: false,
            highlight: None,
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
