//! Text-Ebenen im Export: gerastert von `vx-text` (wie die Vorschau per WASM), je Einstellung nur
//! einmal (Cache). Zwei Schritte, damit die Bilder gleichzeitig ausgeliehen werden können:
//! erst `prepare` (rastert Fehlendes), dann `get`.
use std::collections::HashMap;
use vx_core::resolve::VideoLayer;
use vx_core::text::TextSpec;
use vx_text::{TextImage, TextRenderer};

/// Höchstens so viele gerasterte Texte bleiben im Speicher (animierter Text rastert je Bild neu).
const MAX_CACHED: usize = 64;

#[derive(Default)]
pub struct TextCache {
    renderer: TextRenderer,
    images: HashMap<String, TextImage>,
}

fn key(spec: &TextSpec) -> String {
    serde_json::to_string(spec).unwrap_or_default()
}

impl TextCache {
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
