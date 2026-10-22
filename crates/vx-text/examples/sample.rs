//! Rastert Beispieltexte nach `<ausgabe>-<n>.rgba` (+ Größe auf stdout) – zum Ansehen beim
//! Entwickeln: `cargo run -p vx-text --example sample -- <ausgabe>`
use vx_core::text::{TextAlign, TextCase, TextSpec};
use vx_text::TextRenderer;

fn base() -> TextSpec {
    TextSpec {
        text: "VX Studio\nGrüße – Äpfel".into(),
        font: "inter".into(),
        weight: 700,
        italic: false,
        underline: false,
        text_case: TextCase::None,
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
        glow: 0.0,
        glow_color: [1.0, 0.85, 0.35, 1.0],
        glow_radius: 0.0,
        curve: 0.0,
        visible_chars: None,
        cursor: false,
        highlight: None,
    }
}

fn main() {
    let out = std::env::args().nth(1).expect("Ausgabepfad");
    let mut r = TextRenderer::new();
    let samples = [
        // Hervorhebung mit Verlauf (wie „Typography“)
        TextSpec {
            text: "Present *your* services".into(),
            color: [0.05, 0.05, 0.05, 1.0],
            stroke_width: 0.0,
            shadow_opacity: 0.0,
            background: 0.0,
            highlight: Some([[0.95, 0.2, 0.75, 1.0], [0.45, 0.3, 1.0, 1.0]]),
            ..base()
        },
        // Schreibmaschine: 9 Zeichen getippt, Cursor dahinter
        TextSpec {
            text: "Simple Typewriter Animation.".into(),
            color: [1.0, 1.0, 1.0, 1.0],
            stroke_width: 0.0,
            shadow_opacity: 0.0,
            background: 0.0,
            visible_chars: Some(9),
            cursor: true,
            ..base()
        },
        // Unterstrichen, GROSS, Leuchten, Bogen nach oben
        TextSpec {
            text: "Leuchtender Bogen".into(),
            underline: true,
            text_case: TextCase::Upper,
            background: 0.0,
            shadow_opacity: 0.0,
            glow: 0.8,
            glow_radius: 24.0,
            curve: 0.45,
            ..base()
        },
        // Bogen nach unten, Wörter groß
        TextSpec {
            text: "nach unten gebogen".into(),
            text_case: TextCase::Title,
            background: 0.0,
            curve: -0.6,
            ..base()
        },
    ];
    for (i, spec) in samples.iter().enumerate() {
        let img = r.rasterize(spec);
        std::fs::write(format!("{out}-{i}.rgba"), &img.rgba).expect("schreiben");
        println!("{i}: {}x{}", img.width, img.height);
    }
}
