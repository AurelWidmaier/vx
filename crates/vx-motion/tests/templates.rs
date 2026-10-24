//! Mitgelieferte Vorlagen (`presets/motion-templates.json`): jede übersetzt sich, läuft über ihre
//! ganze Dauer ohne Fehler und zeigt in der Mitte etwas. Schreibt einen Kontaktbogen nach
//! `target/vx-motion-templates.png` (Zeilen = Vorlagen, Spalten = Zeitpunkte).

use serde::Deserialize;
use std::collections::HashMap;
use vx_motion::{MotionScript, Renderer};

#[derive(Deserialize)]
struct File {
    templates: Vec<Template>,
}

#[derive(Deserialize)]
struct Template {
    id: String,
    duration: f64,
    script: String,
}

#[test]
fn all_templates_render_over_their_whole_duration() {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../presets/motion-templates.json");
    let file: File = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    assert!(file.templates.len() >= 6);
    let (w, h) = (1080u32, 1920u32);
    let scale = 0.2;
    let fractions = [0.05, 0.2, 0.4, 0.6, 0.85, 0.99];
    let (cw, ch) = ((w as f32 * scale) as u32, (h as f32 * scale) as u32);
    let mut sheet = tiny_skia::Pixmap::new(
        cw * fractions.len() as u32,
        ch * file.templates.len() as u32,
    )
    .unwrap();
    sheet.fill(tiny_skia::Color::from_rgba8(46, 46, 52, 255));
    let mut renderer = Renderer::new();
    for (row, tpl) in file.templates.iter().enumerate() {
        let script =
            MotionScript::compile(&tpl.script).unwrap_or_else(|e| panic!("{}: {e}", tpl.id));
        assert!(
            !script.params().is_empty(),
            "{}: Vorlage ohne Einstellungen",
            tpl.id
        );
        for (col, f) in fractions.iter().enumerate() {
            let t = tpl.duration * f;
            let scene = script
                .build(t, tpl.duration, w, h, &HashMap::new())
                .unwrap_or_else(|e| panic!("{} bei {t:.2} s: {e}", tpl.id));
            let img = renderer.render_scaled(&scene, scale);
            if col == 3 {
                let covered = img.rgba.chunks(4).filter(|p| p[3] > 0).count();
                assert!(
                    covered > 200,
                    "{}: bei 60 % kaum sichtbar ({covered} Pixel)",
                    tpl.id
                );
            }
            let mut rgba = img.to_canvas();
            for px in rgba.chunks_mut(4) {
                let a = u16::from(px[3]);
                for v in &mut px[..3] {
                    *v = ((u16::from(*v) * a + 127) / 255) as u8;
                }
            }
            let pm =
                tiny_skia::Pixmap::from_vec(rgba, tiny_skia::IntSize::from_wh(cw, ch).unwrap())
                    .unwrap();
            sheet.draw_pixmap(
                (col as u32 * cw) as i32,
                (row as u32 * ch) as i32,
                pm.as_ref(),
                &tiny_skia::PixmapPaint::default(),
                tiny_skia::Transform::identity(),
                None,
            );
        }
    }
    let out = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../target/vx-motion-templates.png");
    sheet.save_png(out).unwrap();
}
