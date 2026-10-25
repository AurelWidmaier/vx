//! Mitgelieferte Vorlagen (`presets/motion-templates.json`): jede übersetzt sich, läuft über ihre
//! ganze Dauer ohne Fehler und zeigt in der Mitte etwas. Schreibt einen Kontaktbogen nach
//! `target/vx-motion-templates.png` (Zeilen = Vorlagen, Spalten = Zeitpunkte).
//!
//! Zum Gestalten: `VX_TEMPLATE_FRAME=<id>:<sekunden>[:<breite>x<höhe>]` schreibt dieses eine Bild in voller
//! Größe nach `target/vx-motion-frame.png` (über Grau).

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

fn load() -> File {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../presets/motion-templates.json");
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

/// RGBA mit geradem Alpha über eine graue Fläche legen.
fn over_grey(rgba: &mut [u8]) {
    for px in rgba.chunks_mut(4) {
        let a = u16::from(px[3]);
        for v in &mut px[..3] {
            *v = ((u16::from(*v) * a + 52 * (255 - a) + 127) / 255) as u8;
        }
        px[3] = 255;
    }
}

#[test]
fn single_frame_for_design() {
    let Ok(spec) = std::env::var("VX_TEMPLATE_FRAME") else {
        return;
    };
    let mut parts = spec.split(':');
    let id = parts.next().unwrap_or_default();
    let t: f64 = parts.next().and_then(|s| s.parse().ok()).unwrap_or(1.0);
    let (w, h) = parts
        .next()
        .and_then(|s| s.split_once('x'))
        .and_then(|(a, b)| Some((a.parse().ok()?, b.parse().ok()?)))
        .unwrap_or((1080u32, 1920u32));
    let file = load();
    let tpl = file.templates.iter().find(|t| t.id == id).expect("Vorlage");
    let script = MotionScript::compile(&tpl.script).unwrap();
    let mut renderer = Renderer::new();
    let scene = script
        .build_with(t, tpl.duration, w, h, &HashMap::new(), &mut renderer)
        .unwrap();
    let mut rgba = renderer.render_scaled(&scene, 1.0).to_canvas();
    over_grey(&mut rgba);
    let out =
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../target/vx-motion-frame.png");
    tiny_skia::Pixmap::from_vec(rgba, tiny_skia::IntSize::from_wh(w, h).unwrap())
        .unwrap()
        .save_png(out)
        .unwrap();
}

/// Zeit je Bild (Skript + Zeichnen in ½ Auflösung wie beim Abspielen): `cargo test --release -p vx-motion
/// --test templates timing -- --ignored --nocapture`.
#[test]
#[ignore]
fn timing() {
    let file = load();
    let mut renderer = Renderer::new();
    let only = std::env::var("VX_TEMPLATE_ONLY").ok();
    for tpl in &file.templates {
        if only.as_deref().is_some_and(|o| o != tpl.id) {
            continue;
        }
        let script = MotionScript::compile(&tpl.script).unwrap();
        let start = std::time::Instant::now();
        let n = 30;
        for i in 0..n {
            let t = tpl.duration * f64::from(i) / f64::from(n);
            let scene = script
                .build_with(t, tpl.duration, 1080, 1920, &HashMap::new(), &mut renderer)
                .unwrap();
            let _ = renderer.render_scaled(&scene, 0.5);
        }
        println!(
            "{:18} {:6.1} ms/Bild",
            tpl.id,
            start.elapsed().as_secs_f64() * 1000.0 / f64::from(n)
        );
    }
}

#[test]
#[ignore]
fn timing_parts() {
    let mut renderer = Renderer::new();
    for src in [
        "fn frame(c) { rect(100, 300, 800, 500, 26).fill(\"#101114\") }",
        "fn frame(c) { rect(100, 300, 800, 500, 26).fill(\"#101114\").shadow(0, 28, 35, rgba(0,0,0,0.45)) }",
        "fn frame(c) { rect(100, 300, 800, 500, 26).fill(\"#101114\").shadow(0, 28, 10, rgba(0,0,0,0.45)) }",
        "fn frame(c) { rect(100, 300, 800, 500, 26).fill(\"#101114\").blur(10) }",
        "fn frame(c) { circle(500, 500, 700).fill(radial(500, 500, 700, [[0, rgba(0,0,0,0.4)], [1, rgba(0,0,0,0)]])) }",
    ] {
        let script = MotionScript::compile(src).unwrap();
        let start = std::time::Instant::now();
        for _ in 0..30 {
            let scene = script
                .build_with(0.0, 1.0, 1080, 1920, &HashMap::new(), &mut renderer)
                .unwrap();
            let _ = renderer.render_scaled(&scene, 0.5);
        }
        println!(
            "{:6.2} ms  {src}",
            start.elapsed().as_secs_f64() * 1000.0 / 30.0
        );
    }
}

#[test]
fn all_templates_render_over_their_whole_duration() {
    let file = load();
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
