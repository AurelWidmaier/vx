//! Text-, Sticker- und Motion-Ebenen im Export: gerastert von `vx-text` bzw. `vx-motion` (wie die
//! Vorschau per WASM), je Einstellung nur einmal (Cache). Zwei Schritte, damit die Bilder gleichzeitig
//! ausgeliehen werden können: erst `prepare` (rastert Fehlendes), dann `image`.
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use vx_core::motion::MotionSpec;
use vx_core::resolve::VideoLayer;
use vx_core::sticker::StickerSpec;
use vx_core::text::TextSpec;
use vx_text::{TextImage, TextRenderer};

/// Höchstens so viele gerasterte Bilder bleiben im Speicher (animierte Werte rastern je Bild neu).
const MAX_CACHED: usize = 64;

#[derive(Default)]
pub struct TextCache {
    renderer: TextRenderer,
    images: HashMap<String, TextImage>,
    /// Schriftordner (`<id>/*.ttf`, siehe `src-tauri/src/fonts.rs`); fehlt er, gilt nur Inter.
    font_dir: Option<PathBuf>,
    /// Schriften, deren Ordner schon gelesen wurde.
    loaded: HashSet<String>,
    /// Sticker-Ordner (`<id>.svg`, siehe `src-tauri/src/stickers.rs`).
    sticker_dir: Option<PathBuf>,
    /// Gelesene SVG-Dateien (`None` = fehlt/kaputt, Ebene entfällt).
    svgs: HashMap<String, Option<Vec<u8>>>,
    /// Motion Graphics: eigener Renderer (mit eigenen Schriften) und übersetzte Skripte.
    motion: vx_motion::Renderer,
    /// Skript-Text → übersetztes Skript (`Err` = fehlerhaft, Ebene entfällt).
    scripts: HashMap<String, Result<vx_motion::MotionScript, String>>,
    /// Bildgröße der Sequenz (Fläche der Motion-Ebenen).
    canvas: (u32, u32),
    /// Motion-Ebenen mit Glas-Flächen: Maske (RGBA, ganze Fläche) und Radius, je Schlüssel wie `images`.
    backdrops: HashMap<String, (Vec<u8>, f32)>,
}

fn text_key(spec: &TextSpec) -> String {
    format!("t:{}", serde_json::to_string(spec).unwrap_or_default())
}

fn sticker_key(spec: &StickerSpec) -> String {
    format!("s:{}:{}", spec.id, spec.size)
}

fn motion_key(spec: &MotionSpec) -> String {
    format!("m:{}", serde_json::to_string(spec).unwrap_or_default())
}

impl TextCache {
    pub fn with_dirs(font_dir: Option<PathBuf>, sticker_dir: Option<PathBuf>) -> Self {
        TextCache {
            font_dir,
            sticker_dir,
            ..Self::default()
        }
    }

    /// Bildgröße der Sequenz – Motion-Ebenen zeichnen auf eine Fläche dieser Größe.
    pub fn set_canvas(&mut self, width: u32, height: u32) {
        self.canvas = (width, height);
    }

    /// Alle Schriftdateien der Kennung `id` aus dem Schriftordner laden (einmal je Kennung).
    fn load_font(&mut self, id: &str) {
        if !self.loaded.insert(id.to_owned()) {
            return;
        }
        let Some(dir) = &self.font_dir else { return };
        // Kennung nur als einfacher Ordnername (wie `fonts::is_valid_id`).
        if id.is_empty()
            || !id
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        {
            return;
        }
        let Ok(entries) = std::fs::read_dir(dir.join(id)) else {
            return;
        };
        let mut files: Vec<PathBuf> = entries
            .filter_map(|e| e.ok().map(|e| e.path()))
            .filter(|p| p.extension().is_some_and(|x| x == "ttf"))
            .collect();
        files.sort();
        for f in files {
            if let Ok(data) = std::fs::read(&f) {
                self.motion.add_font(id, data.clone());
                self.renderer.add_font(id, data);
            }
        }
    }

    /// SVG eines Stickers (einmal je Kennung gelesen).
    fn svg(&mut self, id: &str) -> Option<&[u8]> {
        if !self.svgs.contains_key(id) {
            let data = self
                .sticker_dir
                .as_ref()
                .filter(|_| vx_core::sticker::is_valid_id(id))
                .and_then(|dir| std::fs::read(dir.join(format!("{id}.svg"))).ok());
            self.svgs.insert(id.to_owned(), data);
        }
        self.svgs.get(id).and_then(|d| d.as_deref())
    }

    /// Schriftdatei für die Kennung `id` (siehe `TextRenderer::add_font`).
    pub fn add_font(&mut self, id: &str, data: Vec<u8>) {
        self.motion.add_font(id, data.clone());
        self.renderer.add_font(id, data);
        self.images.clear();
        self.backdrops.clear();
    }

    /// SVG-Datei eines Stickers direkt bereitstellen (Tests, Golden).
    pub fn add_sticker(&mut self, id: &str, data: Vec<u8>) {
        self.svgs.insert(id.to_owned(), Some(data));
        self.images.clear();
    }

    /// Texte und Sticker der Ebenen rastern, soweit noch nicht vorhanden.
    pub fn prepare(&mut self, layers: &[VideoLayer]) {
        if self.images.len() > MAX_CACHED {
            self.images.clear();
            self.backdrops.clear();
        }
        for layer in layers {
            if let Some(spec) = &layer.text {
                self.load_font(&spec.font);
                let k = text_key(spec);
                if !self.images.contains_key(&k) {
                    let img = self.renderer.rasterize(spec);
                    self.images.insert(k, img);
                }
            }
            if let Some(spec) = &layer.motion {
                let k = motion_key(spec);
                if !self.images.contains_key(&k)
                    && let Some((img, backdrop)) = self.render_motion(spec)
                {
                    if let Some(b) = backdrop {
                        self.backdrops.insert(k.clone(), b);
                    }
                    self.images.insert(k, img);
                }
            }
            if let Some(spec) = &layer.sticker {
                let k = sticker_key(spec);
                if !self.images.contains_key(&k) {
                    let size = spec.size;
                    if let Some(img) = self
                        .svg(&spec.id)
                        .and_then(|d| vx_text::svg::rasterize_svg(d, size))
                    {
                        self.images.insert(k, img);
                    }
                }
            }
        }
    }

    /// Motion-Ebene ausführen und als volle Fläche rastern (dazu die Maske der Glas-Flächen);
    /// fehlerhafte Skripte liefern nichts.
    #[allow(clippy::type_complexity)]
    fn render_motion(&mut self, spec: &MotionSpec) -> Option<(TextImage, Option<(Vec<u8>, f32)>)> {
        let (w, h) = self.canvas;
        if w == 0 || h == 0 {
            return None;
        }
        for font in vx_core::motion::script_fonts(&spec.script) {
            self.load_font(&font);
        }
        let script = self
            .scripts
            .entry(spec.script.clone())
            .or_insert_with(|| {
                vx_motion::MotionScript::compile(&spec.script).map_err(|e| e.to_string())
            })
            .as_ref()
            .ok()?;
        let values = spec
            .values
            .iter()
            .map(|(k, v)| (k.clone(), v.clone()))
            .collect();
        let scene = script
            .build_with(spec.time, spec.duration, w, h, &values, &mut self.motion)
            .ok()?;
        let img = self.motion.render(&scene);
        let backdrop = img.backdrop_canvas().map(|m| (m, img.backdrop_radius));
        Some((
            TextImage {
                width: w,
                height: h,
                rgba: img.to_canvas(),
            },
            backdrop,
        ))
    }

    /// Gerastertes Bild einer Text-, Sticker- oder Motion-Ebene (nach `prepare`).
    pub fn image(&self, layer: &VideoLayer) -> Option<&TextImage> {
        if let Some(spec) = &layer.text {
            return self.images.get(&text_key(spec));
        }
        if let Some(spec) = &layer.motion {
            return self.images.get(&motion_key(spec));
        }
        layer
            .sticker
            .as_ref()
            .and_then(|spec| self.images.get(&sticker_key(spec)))
    }

    /// Glas-Maske einer Motion-Ebene (nach `prepare`): RGBA im Format von `image`, Radius in Pixeln.
    pub fn backdrop(&self, layer: &VideoLayer) -> Option<(&[u8], f32)> {
        let spec = layer.motion.as_ref()?;
        self.backdrops
            .get(&motion_key(spec))
            .map(|(m, r)| (m.as_slice(), *r))
    }

    /// Text- oder Sticker-Ebene (Bild kommt aus diesem Cache, nicht aus einem Decoder)?
    pub fn is_raster(layer: &VideoLayer) -> bool {
        layer.text.is_some() || layer.sticker.is_some() || layer.motion.is_some()
    }
}

/// Glas-Masken der Motion-Ebenen unter `images` (Index = Lage in `images`).
pub(crate) fn backdrops<'a>(
    texts: &'a crate::text::TextCache,
    images: &[crate::renderer::LayerImage],
) -> Vec<crate::renderer::Backdrop<'a>> {
    images
        .iter()
        .enumerate()
        .filter_map(|(i, img)| {
            let (rgba, radius) = texts.backdrop(img.layer)?;
            Some(crate::renderer::Backdrop {
                layer: i,
                rgba,
                radius,
            })
        })
        .collect()
}
