//! Pfade: Grundformen als Pfad, Umwandlung für tiny-skia, Länge und Teilstück („Strich wächst“).

use crate::scene::PathOp;

/// Kreisbogen-Näherung mit Bezierkurven: Abstand der Kontrollpunkte für eine Viertel-Ellipse.
const KAPPA: f32 = 0.552_284_8;

pub fn rect(x: f32, y: f32, w: f32, h: f32, radius: f32) -> Vec<PathOp> {
    let r = radius.clamp(0.0, w.abs().min(h.abs()) / 2.0);
    if r <= 0.0 {
        return vec![
            PathOp::Move { x, y },
            PathOp::Line { x: x + w, y },
            PathOp::Line { x: x + w, y: y + h },
            PathOp::Line { x, y: y + h },
            PathOp::Close,
        ];
    }
    let k = r * (1.0 - KAPPA);
    let (x2, y2) = (x + w, y + h);
    vec![
        PathOp::Move { x: x + r, y },
        PathOp::Line { x: x2 - r, y },
        PathOp::Cubic {
            x1: x2 - k,
            y1: y,
            x2,
            y2: y + k,
            x: x2,
            y: y + r,
        },
        PathOp::Line { x: x2, y: y2 - r },
        PathOp::Cubic {
            x1: x2,
            y1: y2 - k,
            x2: x2 - k,
            y2,
            x: x2 - r,
            y: y2,
        },
        PathOp::Line { x: x + r, y: y2 },
        PathOp::Cubic {
            x1: x + k,
            y1: y2,
            x2: x,
            y2: y2 - k,
            x,
            y: y2 - r,
        },
        PathOp::Line { x, y: y + r },
        PathOp::Cubic {
            x1: x,
            y1: y + k,
            x2: x + k,
            y2: y,
            x: x + r,
            y,
        },
        PathOp::Close,
    ]
}

/// Ellipse, beginnt oben und läuft im Uhrzeigersinn (wichtig fürs Teilstück: Kreis „füllt sich“ ab 12 Uhr).
pub fn ellipse(cx: f32, cy: f32, rx: f32, ry: f32) -> Vec<PathOp> {
    let (kx, ky) = (rx * KAPPA, ry * KAPPA);
    vec![
        PathOp::Move { x: cx, y: cy - ry },
        PathOp::Cubic {
            x1: cx + kx,
            y1: cy - ry,
            x2: cx + rx,
            y2: cy - ky,
            x: cx + rx,
            y: cy,
        },
        PathOp::Cubic {
            x1: cx + rx,
            y1: cy + ky,
            x2: cx + kx,
            y2: cy + ry,
            x: cx,
            y: cy + ry,
        },
        PathOp::Cubic {
            x1: cx - kx,
            y1: cy + ry,
            x2: cx - rx,
            y2: cy + ky,
            x: cx - rx,
            y: cy,
        },
        PathOp::Cubic {
            x1: cx - rx,
            y1: cy - ky,
            x2: cx - kx,
            y2: cy - ry,
            x: cx,
            y: cy - ry,
        },
        PathOp::Close,
    ]
}

pub fn line(x1: f32, y1: f32, x2: f32, y2: f32) -> Vec<PathOp> {
    vec![PathOp::Move { x: x1, y: y1 }, PathOp::Line { x: x2, y: y2 }]
}

/// Regelmäßiges Vieleck bzw. Stern (`inner` > 0: Zacken abwechselnd außen/innen), Spitze oben.
pub fn polygon(cx: f32, cy: f32, points: u32, outer: f32, inner: Option<f32>) -> Vec<PathOp> {
    let n = points.max(3);
    let steps = if inner.is_some() { n * 2 } else { n };
    let mut ops = Vec::with_capacity(steps as usize + 1);
    for i in 0..steps {
        let a = -std::f32::consts::FRAC_PI_2 + i as f32 * std::f32::consts::TAU / steps as f32;
        let r = match inner {
            Some(ri) if i % 2 == 1 => ri,
            _ => outer,
        };
        let (x, y) = (cx + r * a.cos(), cy + r * a.sin());
        ops.push(if i == 0 {
            PathOp::Move { x, y }
        } else {
            PathOp::Line { x, y }
        });
    }
    ops.push(PathOp::Close);
    ops
}

pub fn to_tiny(ops: &[PathOp]) -> Option<tiny_skia::Path> {
    let mut pb = tiny_skia::PathBuilder::new();
    for op in ops {
        match *op {
            PathOp::Move { x, y } => pb.move_to(x, y),
            PathOp::Line { x, y } => pb.line_to(x, y),
            PathOp::Quad { x1, y1, x, y } => pb.quad_to(x1, y1, x, y),
            PathOp::Cubic {
                x1,
                y1,
                x2,
                y2,
                x,
                y,
            } => pb.cubic_to(x1, y1, x2, y2, x, y),
            PathOp::Close => pb.close(),
        }
    }
    pb.finish()
}

/// Pfad als Polylinien (je Teilpfad), Kurven fein genug für Längenmessung und Teilstück.
fn flatten(ops: &[PathOp]) -> Vec<(Vec<[f32; 2]>, bool)> {
    let mut out: Vec<(Vec<[f32; 2]>, bool)> = Vec::new();
    let mut cur: Vec<[f32; 2]> = Vec::new();
    let mut last = [0.0f32, 0.0];
    let mut start = last;
    let push_sub = |out: &mut Vec<(Vec<[f32; 2]>, bool)>, cur: &mut Vec<[f32; 2]>, closed| {
        if cur.len() > 1 {
            out.push((std::mem::take(cur), closed));
        } else {
            cur.clear();
        }
    };
    let dist = |a: [f32; 2], b: [f32; 2]| ((a[0] - b[0]).powi(2) + (a[1] - b[1]).powi(2)).sqrt();
    for op in ops {
        match *op {
            PathOp::Move { x, y } => {
                push_sub(&mut out, &mut cur, false);
                last = [x, y];
                start = last;
                cur.push(last);
            }
            PathOp::Line { x, y } => {
                if cur.is_empty() {
                    cur.push(last);
                }
                last = [x, y];
                cur.push(last);
            }
            PathOp::Quad { x1, y1, x, y } => {
                if cur.is_empty() {
                    cur.push(last);
                }
                let (p0, p1, p2) = (last, [x1, y1], [x, y]);
                // Unterteilung nach Länge des Kontrollpolygons: etwa alle 2 px ein Punkt.
                let n = ((dist(p0, p1) + dist(p1, p2)) / 2.0)
                    .ceil()
                    .clamp(1.0, 256.0) as usize;
                for i in 1..=n {
                    let t = i as f32 / n as f32;
                    let u = 1.0 - t;
                    cur.push([
                        u * u * p0[0] + 2.0 * u * t * p1[0] + t * t * p2[0],
                        u * u * p0[1] + 2.0 * u * t * p1[1] + t * t * p2[1],
                    ]);
                }
                last = p2;
            }
            PathOp::Cubic {
                x1,
                y1,
                x2,
                y2,
                x,
                y,
            } => {
                if cur.is_empty() {
                    cur.push(last);
                }
                let (p0, p1, p2, p3) = (last, [x1, y1], [x2, y2], [x, y]);
                let len = dist(p0, p1) + dist(p1, p2) + dist(p2, p3);
                let n = (len / 2.0).ceil().clamp(1.0, 256.0) as usize;
                for i in 1..=n {
                    let t = i as f32 / n as f32;
                    let u = 1.0 - t;
                    let (a, b, c, d) = (u * u * u, 3.0 * u * u * t, 3.0 * u * t * t, t * t * t);
                    cur.push([
                        a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0],
                        a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1],
                    ]);
                }
                last = p3;
            }
            PathOp::Close => {
                if !cur.is_empty() && cur.last() != Some(&start) {
                    cur.push(start);
                }
                push_sub(&mut out, &mut cur, true);
                last = start;
            }
        }
    }
    push_sub(&mut out, &mut cur, false);
    out
}

/// Gesamtlänge aller Teilpfade in Pixeln (lokal, ohne Transform).
pub fn length(ops: &[PathOp]) -> f32 {
    flatten(ops)
        .iter()
        .flat_map(|(pts, _)| pts.windows(2))
        .map(|w| ((w[1][0] - w[0][0]).powi(2) + (w[1][1] - w[0][1]).powi(2)).sqrt())
        .sum()
}

/// Nur das Stück zwischen `from` und `to` (Anteile der Gesamtlänge 0…1) als offene Linien.
/// Für Konturen gedacht; eine Füllung eines Teilstücks schließt die Linie gerade.
pub fn trim(ops: &[PathOp], from: f32, to: f32) -> Vec<PathOp> {
    let (from, to) = (from.clamp(0.0, 1.0), to.clamp(0.0, 1.0));
    if to <= from {
        return Vec::new();
    }
    let subs = flatten(ops);
    let total = length(ops);
    if total <= 0.0 {
        return Vec::new();
    }
    let (a, b) = (from * total, to * total);
    let mut out = Vec::new();
    let mut walked = 0.0f32;
    for (pts, _) in &subs {
        let mut open = false;
        for w in pts.windows(2) {
            let seg = ((w[1][0] - w[0][0]).powi(2) + (w[1][1] - w[0][1]).powi(2)).sqrt();
            let (s0, s1) = (walked, walked + seg);
            walked = s1;
            if seg <= 0.0 || s1 < a || s0 > b {
                continue;
            }
            let at = |d: f32| {
                let t = ((d - s0) / seg).clamp(0.0, 1.0);
                [
                    w[0][0] + (w[1][0] - w[0][0]) * t,
                    w[0][1] + (w[1][1] - w[0][1]) * t,
                ]
            };
            let p0 = at(a.max(s0));
            let p1 = at(b.min(s1));
            if !open {
                out.push(PathOp::Move { x: p0[0], y: p0[1] });
                open = true;
            }
            out.push(PathOp::Line { x: p1[0], y: p1[1] });
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lengths_of_basic_shapes() {
        assert!((length(&rect(0.0, 0.0, 100.0, 50.0, 0.0)) - 300.0).abs() < 0.01);
        assert!((length(&line(0.0, 0.0, 30.0, 40.0)) - 50.0).abs() < 0.01);
        // Kreis mit Radius 100: 2πr ≈ 628,3 (Bezier-Näherung weicht < 0,1 % ab).
        let c = length(&ellipse(0.0, 0.0, 100.0, 100.0));
        assert!((c - 628.32).abs() < 1.0, "{c}");
    }

    #[test]
    fn trims_by_length_fraction() {
        let half = trim(&line(0.0, 0.0, 100.0, 0.0), 0.25, 0.75);
        assert_eq!(
            half,
            vec![
                PathOp::Move { x: 25.0, y: 0.0 },
                PathOp::Line { x: 75.0, y: 0.0 }
            ]
        );
        assert!(trim(&line(0.0, 0.0, 100.0, 0.0), 0.5, 0.5).is_empty());
        // Ein Viertel des Kreises beginnt oben und endet rechts (Uhrzeigersinn).
        let q = trim(&ellipse(0.0, 0.0, 100.0, 100.0), 0.0, 0.25);
        let PathOp::Move { x, y } = q[0] else {
            panic!()
        };
        assert!(x.abs() < 0.01 && (y + 100.0).abs() < 0.01);
        let Some(PathOp::Line { x, y }) = q.last().copied() else {
            panic!()
        };
        assert!((x - 100.0).abs() < 1.0 && y.abs() < 1.0, "{x} {y}");
    }

    #[test]
    fn star_alternates_radii() {
        let s = polygon(0.0, 0.0, 5, 10.0, Some(4.0));
        assert_eq!(s.len(), 11); // 10 Punkte + Schließen
        let PathOp::Move { x, y } = s[0] else {
            panic!()
        };
        assert!(x.abs() < 1e-5 && (y + 10.0).abs() < 1e-5);
    }
}
