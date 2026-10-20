//! Stift-Maske: Bezier-Pfad → Polygon. EINMAL hier gerechnet; Vorschau und Export bekommen dasselbe
//! Polygon über die Shader-Werte (`effects::pack_masks`), der Shader rechnet nur noch Abstand und
//! Innen/Außen.
//!
//! Pfad-Format (Parameter `path`, Punktliste): je Knoten drei Punkte – Anker, Griff davor, Griff
//! danach – im Maskenrahmen: (-1, -1) = oben links, (1, 1) = unten rechts der Maskenbox
//! (Position/Größe/Drehung der Maske). Der Pfad ist immer geschlossen. Griff = Anker heißt Ecke.

/// Höchstens so viele Eckpunkte hat das Polygon einer Maske.
pub const MAX_PATH_VERTICES: usize = 128;
/// Höchstens so viele Zwischenpunkte je gebogenem Abschnitt.
const MAX_STEPS: usize = 16;

/// Anzahl der Knoten im Punktformat (vollständige Dreiergruppen).
pub fn node_count(points: &[[f64; 2]]) -> usize {
    points.len() / 3
}

fn cubic(a: [f64; 2], b: [f64; 2], c: [f64; 2], d: [f64; 2], t: f64) -> [f64; 2] {
    let u = 1.0 - t;
    let w = [u * u * u, 3.0 * u * u * t, 3.0 * u * t * t, t * t * t];
    [
        w[0] * a[0] + w[1] * b[0] + w[2] * c[0] + w[3] * d[0],
        w[0] * a[1] + w[1] * b[1] + w[2] * c[1] + w[3] * d[1],
    ]
}

/// Geschlossener Pfad → Polygon (höchstens `MAX_PATH_VERTICES` Ecken). Gerade Abschnitte bleiben
/// eine Kante; gebogene werden gleichmäßig unterteilt, so fein, wie das Budget es erlaubt.
/// Weniger als 2 Knoten ergeben kein Polygon (Maske wirkt dann nicht).
pub fn flatten(points: &[[f64; 2]]) -> Vec<[f32; 2]> {
    let n = node_count(points);
    if n < 2 {
        return Vec::new();
    }
    let node = |i: usize| {
        let k = (i % n) * 3;
        (points[k], points[k + 1], points[k + 2])
    };
    let curved: Vec<bool> = (0..n)
        .map(|i| {
            let (a, _, out) = node(i);
            let (b, inn, _) = node(i + 1);
            out != a || inn != b
        })
        .collect();
    let bent = curved.iter().filter(|c| **c).count();
    // Budget gleichmäßig auf die gebogenen Abschnitte verteilen (ohne Bögen: nur die Ecken).
    let steps = MAX_PATH_VERTICES
        .saturating_sub(n)
        .checked_div(bent)
        .map_or(1, |k| (k + 1).clamp(1, MAX_STEPS));
    let mut out = Vec::with_capacity(MAX_PATH_VERTICES);
    for (i, bend) in curved.iter().enumerate() {
        let (a, _, c1) = node(i);
        let (b, c2, _) = node(i + 1);
        out.push([a[0] as f32, a[1] as f32]);
        if *bend {
            for k in 1..steps {
                let p = cubic(a, c1, c2, b, k as f64 / steps as f64);
                out.push([p[0] as f32, p[1] as f32]);
            }
        }
    }
    out.truncate(MAX_PATH_VERTICES);
    if out.len() < 3 {
        out.clear();
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn corner(x: f64, y: f64) -> [[f64; 2]; 3] {
        [[x, y], [x, y], [x, y]]
    }

    #[test]
    fn straight_paths_keep_their_corners() {
        let square: Vec<[f64; 2]> = [
            corner(-1.0, -1.0),
            corner(1.0, -1.0),
            corner(1.0, 1.0),
            corner(-1.0, 1.0),
        ]
        .concat();
        assert_eq!(
            flatten(&square),
            vec![[-1.0, -1.0], [1.0, -1.0], [1.0, 1.0], [-1.0, 1.0]]
        );
        assert!(flatten(&square[..3]).is_empty());
    }

    #[test]
    fn curves_are_subdivided_within_the_budget() {
        // Zwei Knoten mit Griffen: ein „Auge“ aus zwei Bögen
        let eye = vec![
            [-1.0, 0.0],
            [-1.0, 0.6],
            [-1.0, -0.6],
            [1.0, 0.0],
            [1.0, -0.6],
            [1.0, 0.6],
        ];
        let poly = flatten(&eye);
        assert_eq!(poly.len(), 2 * MAX_STEPS);
        // Bogen oben (y < 0) und unten (y > 0), Mitte des oberen Bogens bei x = 0
        let top = poly[MAX_STEPS / 2];
        assert!(top[0].abs() < 1e-6 && top[1] < -0.4, "{top:?}");
        // Viele gebogene Abschnitte: nie mehr als das Budget
        let many: Vec<[f64; 2]> = (0..100)
            .flat_map(|i| {
                let a = i as f64 / 100.0 * std::f64::consts::TAU;
                let p = [a.cos(), a.sin()];
                [p, [p[0] + 0.1, p[1]], [p[0] - 0.1, p[1]]]
            })
            .collect();
        assert!(flatten(&many).len() <= MAX_PATH_VERTICES);
    }
}
