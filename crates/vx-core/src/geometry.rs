//! Bildgeometrie einer Video-Ebene – EINE Rechnung für Vorschau (WASM) und Export (nativ).
//!
//! Koordinaten: Sequenz-Pixel, Ursprung Bildmitte, y nach unten.
//! 1. Quelle um ihre Metadaten-Rotation drehen (Handy hochkant),
//! 2. ins Sequenzformat einpassen („contain“) – das ist Skalierung 1,
//! 3. Clip-Transform: Zuschneiden und Spiegeln (Texturkoordinaten in Anzeigerichtung),
//!    Skalierung X/Y, Drehung (im Uhrzeigersinn), Position.
//!
//! Zuschneiden kürzt Ecken und Texturkoordinaten gleich: das übrige Bild bleibt an seiner Stelle
//! (es wird nicht neu zentriert), Drehung und Position beziehen sich weiter auf die ganze Ebene.

use crate::resolve::VideoLayer;

/// Größe der Ebene in Sequenz-Pixeln bei Skalierung 1 („contain“ nach der Quell-Drehung).
pub fn fit_size(
    source_width: f64,
    source_height: f64,
    rotation: u16,
    seq_width: f64,
    seq_height: f64,
) -> [f64; 2] {
    let quarter = rotation == 90 || rotation == 270;
    let (w0, h0) = if quarter {
        (source_height, source_width)
    } else {
        (source_width, source_height)
    };
    if w0 <= 0.0 || h0 <= 0.0 {
        return [seq_width, seq_height];
    }
    let fit = (seq_width / w0).min(seq_height / h0);
    [w0 * fit, h0 * fit]
}

/// Vier Ecken als Triangle-Strip (oben links, unten links, oben rechts, unten rechts),
/// je `[x_ndc, y_ndc, u, v]` – NDC mit y nach oben, Texturkoordinaten mit v nach unten.
pub fn layer_quad(
    layer: &VideoLayer,
    source_width: f64,
    source_height: f64,
    seq_width: f64,
    seq_height: f64,
    // Bereits gedrehte Quelle (Proxy, Export-Decoder): Metadaten-Rotation ignorieren.
    pre_rotated: bool,
) -> [f32; 16] {
    let corners = quad_corners(
        layer,
        source_width,
        source_height,
        seq_width,
        seq_height,
        pre_rotated,
        0.0,
    );
    let mut out = [0f32; 16];
    for (i, c) in corners.iter().enumerate() {
        out[i * 4..i * 4 + 4].copy_from_slice(&c[..4]);
    }
    out
}

/// Ecken `[x_ndc, y_ndc, u, v, lx, ly]` der Ebene, um `extend` Sequenz-Pixel nach außen erweitert
/// (Texturkoordinaten laufen dabei linear über die Kante hinaus). `lx, ly` = Lage relativ zur Mitte
/// des sichtbaren (zugeschnittenen) Kastens in Sequenz-Pixeln, entlang der Achsen der Ebene.
fn quad_corners(
    layer: &VideoLayer,
    source_width: f64,
    source_height: f64,
    seq_width: f64,
    seq_height: f64,
    pre_rotated: bool,
    extend: f64,
) -> [[f32; 6]; 4] {
    let rotation = if pre_rotated {
        0
    } else {
        layer.source_rotation
    };
    // Text und Sticker sind in Sequenz-Pixeln gerastert: 1:1, nicht ins Bild eingepasst.
    let [fw, fh] = if matches!(
        layer.kind,
        crate::model::MediaKind::Text
            | crate::model::MediaKind::Sticker
            | crate::model::MediaKind::Motion
    ) {
        [source_width, source_height]
    } else {
        fit_size(source_width, source_height, rotation, seq_width, seq_height)
    };
    let hw = fw * layer.transform.scale[0] / 2.0;
    let hh = fh * layer.transform.scale[1] / 2.0;
    let [flip_x, flip_y] = layer.transform.flip;
    // Ausschnitt in Anzeige-UV; mindestens 1 % bleibt stehen, auch bei unsinnigen Werten.
    let [cl, ct, cr, cb] = layer.transform.crop.map(|c| c.clamp(0.0, 0.99));
    let (u0, u1) = (cl.min(0.99 - cr), (1.0 - cr).max(cl + 0.01));
    let (v0, v1) = (ct.min(0.99 - cb), (1.0 - cb).max(ct + 0.01));
    // Erweiterung in UV (je Achse über die Größe der Ebene; gespiegelte Ebenen haben negative
    // Skalierung nicht – Spiegeln läuft über UV).
    let (eu, ev) = (
        extend / (2.0 * hw.abs()).max(1e-9),
        extend / (2.0 * hh.abs()).max(1e-9),
    );
    let (cu, cv) = ((u0 + u1) / 2.0, (v0 + v1) / 2.0);
    let a = layer.transform.rotation.to_radians();
    let (sin, cos) = a.sin_cos();
    let [px, py] = layer.transform.position;

    // Ecke (Anzeige-UV) → Lage in der ungedrehten Ebene: u 0..1 entspricht x -hw..hw.
    let at = |u: f64, v: f64| (-hw + 2.0 * hw * u, -hh + 2.0 * hh * v, u, v);
    let corners = [
        at(u0 - eu, v0 - ev),
        at(u0 - eu, v1 + ev),
        at(u1 + eu, v0 - ev),
        at(u1 + eu, v1 + ev),
    ];
    let mut out = [[0f32; 6]; 4];
    for (i, (x, y, u, v)) in corners.into_iter().enumerate() {
        // Drehung im Uhrzeigersinn bei y nach unten.
        let rx = x * cos - y * sin + px;
        let ry = x * sin + y * cos + py;
        let local = (2.0 * hw * (u - cu), 2.0 * hh * (v - cv));
        // Spiegeln = Bild in Anzeigerichtung umkehren (kein Shader nötig, gleich in Vorschau und Export).
        let u = if flip_x { 1.0 - u } else { u };
        let v = if flip_y { 1.0 - v } else { v };
        // Anzeige-UV auf die Quell-UV zurückdrehen (Quelle wurde für die Anzeige gedreht).
        let (su, sv) = match rotation {
            90 => (v, 1.0 - u),
            180 => (1.0 - u, 1.0 - v),
            270 => (1.0 - v, u),
            _ => (u, v),
        };
        out[i] = [
            (rx / (seq_width / 2.0)) as f32,
            (-ry / (seq_height / 2.0)) as f32,
            su as f32,
            sv as f32,
            local.0 as f32,
            local.1 as f32,
        ];
    }
    out
}

/// Geometrie für das Zusammensetzen (`shaders/compose.wgsl`), EINMAL für Vorschau und Export:
/// 4 Ecken × `[x, y, u, v, lx, ly, 0, 0]` (32 Byte je Ecke) und die Werte des Uniforms `Layer`
/// (16 × f32: Deckkraft, Radius, Rand, Weichheit | halbe Größe, Versatz | Randfarbe | Schattenfarbe).
/// Mit Stil wird das Viereck um den Schatten erweitert; ohne Stil ist die halbe Größe 0 (der
/// Shader setzt dann wie bisher ohne Kantenrechnung zusammen).
pub struct ComposeGeometry {
    pub vertices: [f32; 32],
    pub uniform: [f32; 16],
}

pub fn compose_geometry(
    layer: &VideoLayer,
    source_width: f64,
    source_height: f64,
    seq_width: f64,
    seq_height: f64,
    pre_rotated: bool,
) -> ComposeGeometry {
    let extend = layer.style.as_ref().map_or(0.0, |s| {
        if s.shadow_color[3] > 0.0 {
            // Weicher Rand reicht `blur` über die Kante, dazu der Versatz und 1 px Kantenglättung.
            s.shadow_blur + s.shadow_offset[0].abs().max(s.shadow_offset[1].abs()) + 1.0
        } else {
            0.0
        }
    });
    let corners = quad_corners(
        layer,
        source_width,
        source_height,
        seq_width,
        seq_height,
        pre_rotated,
        extend,
    );
    let mut vertices = [0f32; 32];
    for (i, c) in corners.iter().enumerate() {
        vertices[i * 8..i * 8 + 6].copy_from_slice(c);
    }
    let mut uniform = [0f32; 16];
    uniform[0] = layer.opacity as f32;
    if let Some(s) = &layer.style {
        // Halbe Größe des sichtbaren Kastens = |lokale Lage| der Ecke minus Erweiterung.
        let half = [
            (corners[3][4].abs() - extend as f32).max(0.5),
            (corners[3][5].abs() - extend as f32).max(0.5),
        ];
        uniform[1] = s.radius as f32;
        uniform[2] = s.border_width as f32;
        uniform[3] = s.shadow_blur as f32;
        uniform[4] = half[0];
        uniform[5] = half[1];
        // Versatz auf dem Bildschirm → in die Achsen der Ebene (der Schatten fällt immer gleich).
        let a = layer.transform.rotation.to_radians();
        let (sin, cos) = a.sin_cos();
        let [ox, oy] = s.shadow_offset;
        uniform[6] = (ox * cos + oy * sin) as f32;
        uniform[7] = (-ox * sin + oy * cos) as f32;
        for k in 0..4 {
            uniform[8 + k] = s.border_color[k] as f32;
            uniform[12 + k] = s.shadow_color[k] as f32;
        }
    }
    ComposeGeometry { vertices, uniform }
}

/// Fertiges Viereck (`[x, y, u, v]` × 4, z. B. aus `layer_quad_region` oder ein Vollbild) im
/// Eckformat von `compose_geometry`, ohne Stil.
pub fn compose_vertices(quad: &[f32; 16]) -> [f32; 32] {
    let mut out = [0f32; 32];
    for i in 0..4 {
        out[i * 8..i * 8 + 4].copy_from_slice(&quad[i * 4..i * 4 + 4]);
    }
    out
}

/// Wie `layer_quad` für eine Fläche in Sequenzgröße (Motion Graphics), von der nur der Ausschnitt
/// `region` = (u0, v0, u1, v1) als Textur vorliegt – die Vorschau lädt so nur den bedeckten Teil
/// hoch. Ergebnis gleich der vollen Fläche: Ausschnitt als Zuschnitt, Texturkoordinaten auf den
/// Ausschnitt umgerechnet.
pub fn layer_quad_region(
    layer: &VideoLayer,
    seq_width: f64,
    seq_height: f64,
    region: [f64; 4],
) -> [f32; 16] {
    let [u0, v0, u1, v1] = region;
    let (du, dv) = ((u1 - u0).max(1e-9), (v1 - v0).max(1e-9));
    let mut l = layer.clone();
    let [cl, ct, cr, cb] = l.transform.crop;
    l.transform.crop = [cl.max(u0), ct.max(v0), cr.max(1.0 - u1), cb.max(1.0 - v1)];
    let mut q = layer_quad(&l, seq_width, seq_height, seq_width, seq_height, true);
    for i in 0..4 {
        q[i * 4 + 2] = ((f64::from(q[i * 4 + 2]) - u0) / du) as f32;
        q[i * 4 + 3] = ((f64::from(q[i * 4 + 3]) - v0) / dv) as f32;
    }
    q
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::MediaKind;
    use crate::resolve::Transform;
    use crate::time::Flicks;

    fn layer(rotation: u16, position: [f64; 2], scale: f64, rot: f64) -> VideoLayer {
        VideoLayer {
            clip_id: "c".into(),
            media_id: "m".into(),
            kind: MediaKind::Video,
            source_time: Flicks::ZERO,
            source_rotation: rotation,
            transform: Transform {
                position,
                scale: [scale, scale],
                rotation: rot,
                flip: [false, false],
                crop: [0.0; 4],
            },
            opacity: 1.0,
            effects: Vec::new(),
            blend: None,
            text: None,
            sticker: None,
            motion: None,
            style: None,
        }
    }

    fn round(q: [f32; 16]) -> Vec<f32> {
        q.iter().map(|v| (v * 1000.0).round() / 1000.0).collect()
    }

    #[test]
    fn region_quad_equals_the_full_motion_canvas() {
        // Motion-Ebene 1000×2000, gedreht/skaliert/verschoben; Ausschnitt x 200..600, y 500..900.
        let mut l = layer(0, [30.0, -40.0], 0.8, 15.0);
        l.kind = MediaKind::Motion;
        let full = layer_quad(&l, 1000.0, 2000.0, 1000.0, 2000.0, true);
        let region = [0.2, 0.25, 0.6, 0.45];
        let part = layer_quad_region(&l, 1000.0, 2000.0, region);
        // Ecke des Ausschnitts in NDC = Punkt der vollen Fläche bei derselben Bildstelle.
        let at = |q: &[f32; 16], u: f64, v: f64| {
            // bilinear zwischen den Ecken (oben links, unten links, oben rechts, unten rechts)
            let p = |i: usize| [f64::from(q[i * 4]), f64::from(q[i * 4 + 1])];
            let (tl, bl, tr, br) = (p(0), p(1), p(2), p(3));
            let top = [tl[0] + (tr[0] - tl[0]) * u, tl[1] + (tr[1] - tl[1]) * u];
            let bottom = [bl[0] + (br[0] - bl[0]) * u, bl[1] + (br[1] - bl[1]) * u];
            [
                top[0] + (bottom[0] - top[0]) * v,
                top[1] + (bottom[1] - top[1]) * v,
            ]
        };
        let expected = at(&full, 0.2, 0.25);
        assert!((f64::from(part[0]) - expected[0]).abs() < 1e-5);
        assert!((f64::from(part[1]) - expected[1]).abs() < 1e-5);
        // Texturkoordinaten laufen über den ganzen Ausschnitt.
        let uvs: Vec<[f32; 2]> = (0..4).map(|i| [part[i * 4 + 2], part[i * 4 + 3]]).collect();
        assert_eq!(
            round_uv(&uvs),
            vec![[0.0, 0.0], [0.0, 1.0], [1.0, 0.0], [1.0, 1.0]]
        );
    }

    fn round_uv(v: &[[f32; 2]]) -> Vec<[f32; 2]> {
        v.iter()
            .map(|p| p.map(|x| (x * 1000.0).round() / 1000.0))
            .collect()
    }

    #[test]
    fn letterboxes_landscape_into_portrait() {
        let q = round(layer_quad(
            &layer(0, [0.0, 0.0], 1.0, 0.0),
            1920.0,
            1080.0,
            1080.0,
            1920.0,
            false,
        ));
        assert_eq!(&q[0..4], &[-1.0, 0.316, 0.0, 0.0]);
        assert_eq!(&q[12..16], &[1.0, -0.316, 1.0, 1.0]);
    }

    #[test]
    fn rotated_phone_video_fills_portrait() {
        let q = round(layer_quad(
            &layer(90, [0.0, 0.0], 1.0, 0.0),
            1920.0,
            1080.0,
            1080.0,
            1920.0,
            false,
        ));
        assert_eq!(&q[0..4], &[-1.0, 1.0, 0.0, 1.0]);
        assert_eq!(&q[8..12], &[1.0, 1.0, 0.0, 0.0]);
        // Bereits gedrehte Quelle (1080x1920): keine UV-Drehung mehr.
        let pre = round(layer_quad(
            &layer(90, [0.0, 0.0], 1.0, 0.0),
            1080.0,
            1920.0,
            1080.0,
            1920.0,
            true,
        ));
        assert_eq!(&pre[0..4], &[-1.0, 1.0, 0.0, 0.0]);
    }

    #[test]
    fn scale_position_and_clockwise_rotation() {
        let q = round(layer_quad(
            &layer(0, [540.0, 0.0], 0.5, 0.0),
            1080.0,
            1920.0,
            1080.0,
            1920.0,
            false,
        ));
        assert_eq!(&q[0..2], &[0.5, 0.5]);
        assert_eq!(&q[12..14], &[1.5, -0.5]);
        let r = round(layer_quad(
            &layer(0, [0.0, 0.0], 1.0, 90.0),
            1000.0,
            1000.0,
            1000.0,
            1000.0,
            false,
        ));
        assert_eq!(&r[0..2], &[1.0, 1.0]);
    }

    #[test]
    fn scales_x_and_y_separately_and_flips_in_display_direction() {
        let mut l = layer(0, [0.0, 0.0], 1.0, 0.0);
        l.transform.scale = [0.5, 1.0];
        let q = round(layer_quad(&l, 1000.0, 1000.0, 1000.0, 1000.0, false));
        assert_eq!(&q[0..4], &[-0.5, 1.0, 0.0, 0.0]); // halb so breit, volle Höhe
        l.transform.flip = [true, false];
        let f = round(layer_quad(&l, 1000.0, 1000.0, 1000.0, 1000.0, false));
        assert_eq!(&f[0..4], &[-0.5, 1.0, 1.0, 0.0]); // links oben zeigt jetzt rechts oben
        // Handyvideo (90°): Spiegeln wirkt auf das angezeigte Bild, nicht auf die Datei.
        let mut p = layer(90, [0.0, 0.0], 1.0, 0.0);
        p.transform.flip = [true, false];
        let r = round(layer_quad(&p, 1920.0, 1080.0, 1080.0, 1920.0, false));
        let plain = round(layer_quad(
            &layer(90, [0.0, 0.0], 1.0, 0.0),
            1920.0,
            1080.0,
            1080.0,
            1920.0,
            false,
        ));
        assert_eq!(&r[2..4], &plain[10..12]); // links oben = vorher rechts oben
    }

    #[test]
    fn crop_keeps_the_rest_of_the_picture_in_place() {
        let mut l = layer(0, [0.0, 0.0], 1.0, 0.0);
        l.transform.crop = [0.25, 0.0, 0.0, 0.5];
        let q = round(layer_quad(&l, 1000.0, 1000.0, 1000.0, 1000.0, false));
        // links ein Viertel weg: Ecke bei x = -0.5 (NDC), u = 0.25; unten die Hälfte weg: y = 0, v = 0.5
        assert_eq!(&q[0..4], &[-0.5, 1.0, 0.25, 0.0]);
        assert_eq!(&q[4..8], &[-0.5, 0.0, 0.25, 0.5]);
        assert_eq!(&q[12..16], &[1.0, 0.0, 1.0, 0.5]);
        // gespiegelt: der Ausschnitt gilt für das angezeigte Bild
        l.transform.flip = [true, false];
        let f = round(layer_quad(&l, 1000.0, 1000.0, 1000.0, 1000.0, false));
        assert_eq!(&f[0..4], &[-0.5, 1.0, 0.75, 0.0]);
        // Unsinn (links + rechts > 100 %) bleibt ein schmaler Streifen statt umzuklappen
        l.transform.crop = [0.9, 0.0, 0.9, 0.0];
        let z = layer_quad(&l, 1000.0, 1000.0, 1000.0, 1000.0, false);
        assert!(z[8] > z[0]);
    }

    #[test]
    fn styled_geometry_extends_by_the_shadow_and_keeps_the_texture_mapping() {
        // 16:9-Quelle in 1920×1080, halbe Größe, gedreht 90°, Zuschnitt rechts 20 %.
        let mut l = layer(0, [100.0, 50.0], 0.5, 90.0);
        l.transform.crop = [0.0, 0.0, 0.2, 0.0];
        let plain = compose_geometry(&l, 1920.0, 1080.0, 1920.0, 1080.0, true);
        assert_eq!(plain.uniform[4], 0.0, "ohne Stil keine Kantenrechnung");
        // Ohne Stil = `layer_quad` (nur im neuen Eckformat).
        let quad = layer_quad(&l, 1920.0, 1080.0, 1920.0, 1080.0, true);
        for i in 0..4 {
            assert_eq!(plain.vertices[i * 8..i * 8 + 4], quad[i * 4..i * 4 + 4]);
        }

        l.style = Some(crate::resolve::LayerStyle {
            radius: 20.0,
            border_width: 0.0,
            border_color: [1.0; 4],
            shadow_color: [0.0, 0.0, 0.0, 0.5],
            shadow_blur: 10.0,
            shadow_offset: [0.0, 15.0],
        });
        let g = compose_geometry(&l, 1920.0, 1080.0, 1920.0, 1080.0, true);
        // Sichtbarer Kasten: 960 × 0,8 breit, 540 hoch → halbe Größe 384 × 270.
        assert!((g.uniform[4] - 384.0).abs() < 1e-3 && (g.uniform[5] - 270.0).abs() < 1e-3);
        // Erweiterung = Weichheit + Versatz + 1 px = 26 px je Seite.
        assert!(
            (g.vertices[4] + 384.0 + 26.0).abs() < 1e-3,
            "{}",
            g.vertices[4]
        );
        // Schatten fällt auf dem Bildschirm nach unten: Ebene 90° im Uhrzeigersinn gedreht →
        // „unten“ ist ihre +x-Achse.
        assert!((g.uniform[6] - 15.0).abs() < 1e-6, "{}", g.uniform[6]);
        assert!(g.uniform[7].abs() < 1e-6);
        // Texturkoordinaten laufen linear weiter: Mitte des Vierecks = Mitte des Ausschnitts.
        let mid_u = (g.vertices[2] + g.vertices[26]) / 2.0;
        assert!((mid_u - 0.4).abs() < 1e-5, "{mid_u}");
        // Positionen: Mitte des erweiterten Vierecks = Mitte des Ausschnitts wie ohne Stil.
        let mid = |v: &[f32; 32]| ((v[0] + v[24]) / 2.0, (v[1] + v[25]) / 2.0);
        let (a, b) = (mid(&g.vertices), mid(&plain.vertices));
        assert!((a.0 - b.0).abs() < 1e-5 && (a.1 - b.1).abs() < 1e-5);
    }
}
