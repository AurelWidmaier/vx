//! Text-Ebenen im Export: gerastert von `vx-text` (wie die Vorschau per WASM), je Einstellung nur
//! einmal (Cache). Zwei Schritte, damit die Bilder gleichzeitig ausgeliehen werden können:
//! erst `prepare` (rastert Fehlendes), dann `get`.
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use vx_core::resolve::VideoLayer;
use vx_core::text::TextSpec;
use vx_text::{TextImage, TextRenderer};

/// Höchstens so viele gerasterte Texte bleiben im Speicher (animierter Text rastert je Bild neu).
const MAX_CACHED: usize = 64;

#[derive(Default)]
pub struct TextCache {
    renderer: TextRenderer,
    images: HashMap<String, TextImage>,
    /// Schriftordner (`<id>/*.ttf`, siehe `src-tauri/src/fonts.rs`); fehlt er, gilt nur Inter.
    font_dir: Option<PathBuf>,
    /// Schriften, deren Ordner schon gelesen wurde.
    loaded: HashSet<String>,
}

fn key(spec: &TextSpec) -> String {
    serde_json::to_string(spec).unwrap_or_default()
}

impl TextCache {
    pub fn with_font_dir(font_dir: Option<PathBuf>) -> Self {
        TextCache {
            font_dir,
            ..Self::default()
        }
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
                self.renderer.add_font(id, data);
            }
        }
    }

    /// Schriftdatei für die Kennung `id` (siehe `TextRenderer::add_font`).
    pub fn add_font(&mut self, id: &str, data: Vec<u8>) {
        self.renderer.add_font(id, data);
        self.images.clear();
    }

    /// Texte der Ebenen rastern, soweit noch nicht vorhanden.
    pub fn prepare(&mut self, layers: &[VideoLayer]) {
        if self.images.len() > MAX_CACHED {
            self.images.clear();
        }
        for spec in layers.iter().filter_map(|l| l.text.as_ref()) {
            self.load_font(&spec.font);
            let k = key(spec);
            if !self.images.contains_key(&k) {
                let img = self.renderer.rasterize(spec);
                self.images.insert(k, img);
            }
        }
    }

    pub fn get(&self, spec: &TextSpec) -> Option<&TextImage> {
        self.images.get(&key(spec))
    }
}
