//! Tonkurven (Anpassen → Kurven): Punkte (x, y) in Rec.709-Werten 0..1, dazwischen monotone kubische
//! Interpolation (Fritsch–Carlson wie bei den Tempo-Kurven – kein Überschwingen). Für den Shader
//! wird jede Kurve EINMAL hier in `CURVE_SAMPLES` Stützstellen abgetastet; Vorschau und Export
//! interpolieren nur noch linear dazwischen. Der TS-Port (`src/editor/tone-curve.ts`) dient nur dem
//! Zeichnen und hat dieselben Testwerte.

/// Stützstellen je Kurve im Shader.
pub const CURVE_SAMPLES: usize = 64;

/// Kurvenfunktion zu Punkten (unsortiert erlaubt). Weniger als 2 Punkte = unverändert (y = x);
/// links vom ersten bzw. rechts vom letzten Punkt bleibt y konstant.
pub fn tone_curve(points: &[[f64; 2]]) -> impl Fn(f64) -> f64 + use<> {
    let mut pts: Vec<[f64; 2]> = points
        .iter()
        .map(|p| [p[0].clamp(0.0, 1.0), p[1].clamp(0.0, 1.0)])
        .collect();
    pts.sort_by(|a, b| a[0].total_cmp(&b[0]));
    pts.dedup_by(|b, a| (b[0] - a[0]).abs() < 1e-9);
    let xs: Vec<f64> = pts.iter().map(|p| p[0]).collect();
    let ys: Vec<f64> = pts.iter().map(|p| p[1]).collect();
    let ds = crate::timemap::pchip_slopes(&xs, &ys);
    move |x: f64| {
        let n = xs.len();
        if n < 2 {
            return x;
        }
        if x <= xs[0] {
            return ys[0];
        }
        if x >= xs[n - 1] {
            return ys[n - 1];
        }
        let i = xs.partition_point(|&p| p <= x) - 1;
        let h = xs[i + 1] - xs[i];
        let t = (x - xs[i]) / h;
        let (t2, t3) = (t * t, t * t * t);
        let y = (2.0 * t3 - 3.0 * t2 + 1.0) * ys[i]
            + (t3 - 2.0 * t2 + t) * h * ds[i]
            + (-2.0 * t3 + 3.0 * t2) * ys[i + 1]
            + (t3 - t2) * h * ds[i + 1];
        y.clamp(0.0, 1.0)
    }
}

/// Abtastung für den Shader: `CURVE_SAMPLES` Werte bei x = i / (N − 1).
pub fn sample(points: &[[f64; 2]]) -> Vec<f32> {
    let f = tone_curve(points);
    (0..CURVE_SAMPLES)
        .map(|i| f(i as f64 / (CURVE_SAMPLES - 1) as f64) as f32)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn identity_and_monotone_without_overshoot() {
        let id = tone_curve(&[[0.0, 0.0], [1.0, 1.0]]);
        for i in 0..=10 {
            let x = i as f64 / 10.0;
            assert!((id(x) - x).abs() < 1e-12);
        }
        // S-Kurve: bleibt zwischen den Punktwerten, steigt überall
        let s = tone_curve(&[[0.0, 0.0], [0.25, 0.15], [0.75, 0.85], [1.0, 1.0]]);
        let mut last = -1.0;
        for i in 0..=100 {
            let v = s(i as f64 / 100.0);
            assert!((0.0..=1.0).contains(&v) && v >= last, "{i}: {v}");
            last = v;
        }
        // Schwarzpunkt angehoben: links davon konstant
        let lifted = tone_curve(&[[0.1, 0.2], [1.0, 1.0]]);
        assert_eq!(lifted(0.0), 0.2);
    }

    /// Referenz für `src/editor/tone-curve.test.ts`.
    #[test]
    fn same_numbers_as_typescript() {
        let s = tone_curve(&[[0.0, 0.05], [0.3, 0.2], [0.6, 0.75], [1.0, 0.95]]);
        let v = [s(0.15), s(0.45), s(0.8)];
        println!("TONE = {v:?}");
        let want = TONE;
        for (a, b) in v.iter().zip(want) {
            assert!((a - b).abs() < 1e-9, "{v:?}");
        }
        assert_eq!(sample(&[[0.0, 0.0], [1.0, 1.0]]).len(), CURVE_SAMPLES);
    }

    const TONE: [f64; 3] = [0.09553571428571428, 0.47417582417582427, 0.8903846153846154];
}
