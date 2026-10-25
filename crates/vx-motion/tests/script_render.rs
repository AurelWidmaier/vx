//! Skript → Szene → Bild, Ende zu Ende. Das Beispiel stammt aus `API.md` (so bleibt die Doku für
//! Claude nachweislich lauffähig). Schreibt einen Filmstreifen nach `target/vx-motion-filmstrip.png`.

use std::collections::HashMap;
use vx_motion::script::API_DOC;
use vx_motion::{MotionScript, Renderer};

/// Erster ```rhai-Block der Doku.
fn doc_example() -> &'static str {
    let start = API_DOC.find("```rhai").expect("Beispiel in API.md") + "```rhai".len();
    let end = start + API_DOC[start..].find("```").expect("Ende des Beispiels");
    &API_DOC[start..end]
}

#[test]
fn doc_example_animates_in_and_out() {
    let script = MotionScript::compile(doc_example()).unwrap();
    assert_eq!(script.params().len(), 3);
    let mut renderer = Renderer::new();
    let duration = 3.0;
    let times = [0.0, 0.15, 0.3, 0.6, 1.5, 2.8, 3.0];
    let mut frames = Vec::new();
    let mut build_ms = 0.0;
    for &t in &times {
        let t0 = std::time::Instant::now();
        let scene = script
            .build(t, duration, 1080, 1920, &HashMap::new())
            .unwrap();
        build_ms += t0.elapsed().as_secs_f64() * 1000.0;
        frames.push(renderer.render_scaled(&scene, 0.25));
    }
    eprintln!(
        "Skript je Bild: {:.2} ms (Debug-Build)",
        build_ms / times.len() as f64
    );
    let covered = |i: usize| frames[i].rgba.chunks(4).filter(|p| p[3] > 0).count();
    assert_eq!(covered(0), 0, "bei t = 0 noch nichts sichtbar");
    assert!(covered(1) < covered(3), "der Balken wächst");
    assert!(covered(4) > 1000, "voll sichtbar");
    assert_eq!(covered(6), 0, "am Ende ausgeblendet");

    // Filmstreifen zum Ansehen: Bilder nebeneinander auf grauem Grund.
    let (w, h) = (270u32, 480u32);
    let mut strip = tiny_skia::Pixmap::new(w * times.len() as u32, h).unwrap();
    strip.fill(tiny_skia::Color::from_rgba8(40, 40, 46, 255));
    for (i, f) in frames.iter().enumerate() {
        let mut rgba = f.to_canvas();
        for px in rgba.chunks_mut(4) {
            let a = u16::from(px[3]);
            for v in &mut px[..3] {
                *v = ((u16::from(*v) * a + 127) / 255) as u8;
            }
        }
        let pm =
            tiny_skia::Pixmap::from_vec(rgba, tiny_skia::IntSize::from_wh(w, h).unwrap()).unwrap();
        strip.draw_pixmap(
            (i as u32 * w) as i32,
            0,
            pm.as_ref(),
            &tiny_skia::PixmapPaint::default(),
            tiny_skia::Transform::identity(),
            None,
        );
    }
    let out = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../target/vx-motion-filmstrip.png");
    strip.save_png(out).unwrap();
}

/// Glas-Fläche: `.backdrop(r)` liefert die Deckung als Maske (mit der Deckkraft der umgebenden
/// Gruppe), nicht im Bild selbst; der Radius kommt unskaliert mit.
#[test]
fn backdrop_reports_a_mask_with_the_group_opacity() {
    let src = r#"fn frame(c) {
        group([
            rect(100, 200, 400, 300, 20).fill(rgba(255, 255, 255, 0.1)).backdrop(24),
            text("x").at(900, 900),
        ]).opacity(0.5)
    }"#;
    let script = MotionScript::compile(src).unwrap();
    let scene = script
        .build(0.0, 1.0, 1080, 1920, &std::collections::HashMap::new())
        .unwrap();
    let mut r = Renderer::new();
    for scale in [1.0f32, 0.5] {
        let img = r.render_scaled(&scene, scale);
        assert_eq!(img.backdrop_radius, 24.0);
        let mask = img.backdrop.as_ref().expect("Maske");
        assert_eq!(mask.len(), (img.width * img.height) as usize);
        let at = |x: f32, y: f32| {
            let (lx, ly) = ((x * scale) as i32 - img.x, (y * scale) as i32 - img.y);
            mask[(ly * img.width as i32 + lx) as usize]
        };
        // innen: halbe Deckung (Gruppe 0,5), außen und beim Text: nichts
        assert!(
            (126..=129).contains(&at(300.0, 350.0)),
            "{}",
            at(300.0, 350.0)
        );
        assert_eq!(at(560.0, 350.0), 0);
        assert_eq!(at(900.0, 900.0), 0);
        // die Fläche selbst wird normal gezeichnet (kaum deckend)
        let px = img.pixel((300.0 * scale) as u32, (350.0 * scale) as u32);
        assert!(px[3] < 20, "{px:?}");
    }
    // ohne Glas keine Maske
    let plain = MotionScript::compile("fn frame(c) { rect(0, 0, 10, 10) }").unwrap();
    let scene = plain
        .build(0.0, 1.0, 100, 100, &std::collections::HashMap::new())
        .unwrap();
    assert!(r.render(&scene).backdrop.is_none());
}
