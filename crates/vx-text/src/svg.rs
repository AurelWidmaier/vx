//! Sticker: SVG → RGBA 8 bit mit geradem Alpha (resvg), gleich in Vorschau (WASM) und Export.

use crate::TextImage;
use resvg::{tiny_skia, usvg};

/// Größte Kantenlänge eines gerasterten Stickers (Bildpunkte).
const MAX_SIZE: f64 = 4096.0;

/// SVG rastern, eingepasst in ein Quadrat der Kantenlänge `size` (Seitenverhältnis bleibt).
/// `None` bei kaputter Datei.
pub fn rasterize_svg(data: &[u8], size: f64) -> Option<TextImage> {
    let tree = usvg::Tree::from_data(data, &usvg::Options::default()).ok()?;
    let s = tree.size();
    let longest = f64::from(s.width().max(s.height())).max(1e-3);
    let scale = size.clamp(1.0, MAX_SIZE) / longest;
    let width = (f64::from(s.width()) * scale).round().max(1.0) as u32;
    let height = (f64::from(s.height()) * scale).round().max(1.0) as u32;
    let mut pixmap = tiny_skia::Pixmap::new(width, height)?;
    let k = scale as f32;
    resvg::render(
        &tree,
        tiny_skia::Transform::from_scale(k, k),
        &mut pixmap.as_mut(),
    );
    // tiny-skia rechnet vormultipliziert, die Renderer erwarten gerades Alpha (wie bei Text).
    let mut rgba = pixmap.take();
    for px in rgba.as_chunks_mut::<4>().0 {
        let a = u32::from(px[3]);
        if a > 0 && a < 255 {
            for c in px.iter_mut().take(3) {
                *c = ((u32::from(*c) * 255 + a / 2) / a).min(255) as u8;
            }
        }
    }
    Some(TextImage {
        width,
        height,
        rgba,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const SQUARE: &str = r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50">
        <rect x="0" y="0" width="50" height="50" fill="#ff0000"/>
        <circle cx="75" cy="25" r="20" fill="#0000ff" fill-opacity="0.5"/></svg>"##;

    #[test]
    fn fits_into_the_square_and_keeps_straight_alpha() {
        let img = rasterize_svg(SQUARE.as_bytes(), 200.0).unwrap();
        assert_eq!((img.width, img.height), (200, 100));
        let px = |x: u32, y: u32| {
            let i = ((y * img.width + x) * 4) as usize;
            [
                img.rgba[i],
                img.rgba[i + 1],
                img.rgba[i + 2],
                img.rgba[i + 3],
            ]
        };
        assert_eq!(px(50, 50), [255, 0, 0, 255]);
        // halbtransparentes Blau: Farbe voll, Alpha halb
        let b = px(150, 50);
        assert_eq!(&b[..3], &[0, 0, 255]);
        assert!((b[3] as i32 - 128).abs() <= 1);
        assert_eq!(px(199, 0)[3], 0);
    }

    #[test]
    fn broken_files_give_none() {
        assert!(rasterize_svg(b"kein svg", 100.0).is_none());
    }
}
