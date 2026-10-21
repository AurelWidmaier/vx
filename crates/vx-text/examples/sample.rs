//! Rastert Beispieltexte nach `<ausgabe>.rgba` (+ Größe auf stdout) – zum Ansehen beim Entwickeln:
//! `cargo run -p vx-text --example sample -- <ausgabe>`
use vx_core::text::{TextAlign, TextSpec};
use vx_text::TextRenderer;

fn main() {
    let out = std::env::args().nth(1).expect("Ausgabepfad");
    let mut r = TextRenderer::new();
    let img = r.rasterize(&TextSpec {
        text: "VX Studio\nGrüße – Äpfel".into(),
        font: "inter".into(),
        weight: 700,
        italic: false,
        size: 96.0,
        color: [1.0, 0.85, 0.2, 1.0],
        align: TextAlign::Center,
        line_height: 1.15,
        letter_spacing: 0.02,
        stroke_width: 6.0,
        stroke_color: [0.05, 0.05, 0.1, 1.0],
        shadow_opacity: 0.6,
        shadow_color: [0.0, 0.0, 0.0, 1.0],
        shadow_offset: [8.0, 10.0],
        shadow_blur: 10.0,
        background: 0.85,
        background_color: [0.15, 0.35, 0.8, 1.0],
        background_radius: 28.0,
    });
    std::fs::write(&out, &img.rgba).expect("schreiben");
    println!("{}x{}", img.width, img.height);
}
