//! Easing-Kurven für Skripte (Namen wie in CSS/After-Effects-Bibliotheken, z. B. „outCubic“) und
//! deterministischer Zufall/Rauschen (gleiche Werte in Vorschau und Export).

use std::f64::consts::PI;

/// Alle Namen, die `ease` kennt (für die Doku an Claude und Fehlermeldungen).
pub const NAMES: &[&str] = &[
    "linear",
    "inQuad",
    "outQuad",
    "inOutQuad",
    "inCubic",
    "outCubic",
    "inOutCubic",
    "inQuart",
    "outQuart",
    "inOutQuart",
    "inQuint",
    "outQuint",
    "inOutQuint",
    "inSine",
    "outSine",
    "inOutSine",
    "inExpo",
    "outExpo",
    "inOutExpo",
    "inCirc",
    "outCirc",
    "inOutCirc",
    "inBack",
    "outBack",
    "inOutBack",
    "inElastic",
    "outElastic",
    "inOutElastic",
    "inBounce",
    "outBounce",
    "inOutBounce",
];

fn out_bounce(x: f64) -> f64 {
    let (n, d) = (7.5625, 2.75);
    if x < 1.0 / d {
        n * x * x
    } else if x < 2.0 / d {
        let x = x - 1.5 / d;
        n * x * x + 0.75
    } else if x < 2.5 / d {
        let x = x - 2.25 / d;
        n * x * x + 0.9375
    } else {
        let x = x - 2.625 / d;
        n * x * x + 0.984375
    }
}

/// Kurve `name` bei `x` (wird auf 0…1 begrenzt). Unbekannter Name → `None`.
pub fn ease(name: &str, x: f64) -> Option<f64> {
    let x = x.clamp(0.0, 1.0);
    let c1 = 1.70158;
    let c2 = c1 * 1.525;
    let c3 = c1 + 1.0;
    let c4 = 2.0 * PI / 3.0;
    let c5 = 2.0 * PI / 4.5;
    let in_out = |a: f64, b: f64| if x < 0.5 { a } else { b };
    Some(match name {
        "linear" => x,
        "inQuad" => x * x,
        "outQuad" => 1.0 - (1.0 - x).powi(2),
        "inOutQuad" => in_out(2.0 * x * x, 1.0 - (-2.0 * x + 2.0).powi(2) / 2.0),
        "inCubic" => x.powi(3),
        "outCubic" => 1.0 - (1.0 - x).powi(3),
        "inOutCubic" => in_out(4.0 * x.powi(3), 1.0 - (-2.0 * x + 2.0).powi(3) / 2.0),
        "inQuart" => x.powi(4),
        "outQuart" => 1.0 - (1.0 - x).powi(4),
        "inOutQuart" => in_out(8.0 * x.powi(4), 1.0 - (-2.0 * x + 2.0).powi(4) / 2.0),
        "inQuint" => x.powi(5),
        "outQuint" => 1.0 - (1.0 - x).powi(5),
        "inOutQuint" => in_out(16.0 * x.powi(5), 1.0 - (-2.0 * x + 2.0).powi(5) / 2.0),
        "inSine" => 1.0 - (x * PI / 2.0).cos(),
        "outSine" => (x * PI / 2.0).sin(),
        "inOutSine" => -((PI * x).cos() - 1.0) / 2.0,
        "inExpo" => {
            if x == 0.0 {
                0.0
            } else {
                2f64.powf(10.0 * x - 10.0)
            }
        }
        "outExpo" => {
            if x == 1.0 {
                1.0
            } else {
                1.0 - 2f64.powf(-10.0 * x)
            }
        }
        "inOutExpo" => {
            if x == 0.0 || x == 1.0 {
                x
            } else {
                in_out(
                    2f64.powf(20.0 * x - 10.0) / 2.0,
                    (2.0 - 2f64.powf(-20.0 * x + 10.0)) / 2.0,
                )
            }
        }
        "inCirc" => 1.0 - (1.0 - x * x).sqrt(),
        "outCirc" => (1.0 - (x - 1.0).powi(2)).sqrt(),
        "inOutCirc" => in_out(
            (1.0 - (1.0 - (2.0 * x).powi(2)).sqrt()) / 2.0,
            ((1.0 - (-2.0 * x + 2.0).powi(2)).sqrt() + 1.0) / 2.0,
        ),
        "inBack" => c3 * x.powi(3) - c1 * x * x,
        "outBack" => 1.0 + c3 * (x - 1.0).powi(3) + c1 * (x - 1.0).powi(2),
        "inOutBack" => in_out(
            ((2.0 * x).powi(2) * ((c2 + 1.0) * 2.0 * x - c2)) / 2.0,
            ((2.0 * x - 2.0).powi(2) * ((c2 + 1.0) * (x * 2.0 - 2.0) + c2) + 2.0) / 2.0,
        ),
        "inElastic" => {
            if x == 0.0 || x == 1.0 {
                x
            } else {
                -(2f64.powf(10.0 * x - 10.0)) * ((x * 10.0 - 10.75) * c4).sin()
            }
        }
        "outElastic" => {
            if x == 0.0 || x == 1.0 {
                x
            } else {
                2f64.powf(-10.0 * x) * ((x * 10.0 - 0.75) * c4).sin() + 1.0
            }
        }
        "inOutElastic" => {
            if x == 0.0 || x == 1.0 {
                x
            } else if x < 0.5 {
                -(2f64.powf(20.0 * x - 10.0) * ((20.0 * x - 11.125) * c5).sin()) / 2.0
            } else {
                2f64.powf(-20.0 * x + 10.0) * ((20.0 * x - 11.125) * c5).sin() / 2.0 + 1.0
            }
        }
        "inBounce" => 1.0 - out_bounce(1.0 - x),
        "outBounce" => out_bounce(x),
        "inOutBounce" => in_out(
            (1.0 - out_bounce(1.0 - 2.0 * x)) / 2.0,
            (1.0 + out_bounce(2.0 * x - 1.0)) / 2.0,
        ),
        _ => return None,
    })
}

/// Gedämpfte Feder von 0 nach 1 (`x` = Sekunden seit Start); `stiffness` ~ 100…400, `damping` ~ 10…30.
/// Überschwingt je nach Dämpfung – wirkt lebendiger als feste Kurven.
pub fn spring(x: f64, stiffness: f64, damping: f64) -> f64 {
    if x <= 0.0 {
        return 0.0;
    }
    let k = stiffness.max(1.0);
    let c = damping.max(0.0);
    let w0 = k.sqrt();
    let zeta = c / (2.0 * w0);
    if zeta < 1.0 {
        let wd = w0 * (1.0 - zeta * zeta).sqrt();
        1.0 - (-zeta * w0 * x).exp() * ((wd * x).cos() + zeta * w0 / wd * (wd * x).sin())
    } else {
        1.0 - (-w0 * x).exp() * (1.0 + w0 * x)
    }
}

/// Zufallszahl 0…1 aus einem Startwert (PCG-Hash – nur Ganzzahlen, damit Vorschau und Export
/// genau gleich sind; Gleitkomma-Hashes wichen zwischen Plattformen ab).
pub fn rand(seed: i64) -> f64 {
    let mut s = (seed as u64 as u32)
        .wrapping_mul(747_796_405)
        .wrapping_add(2_891_336_453);
    s ^= ((seed as u64) >> 32) as u32;
    let word = ((s >> ((s >> 28) + 4)) ^ s).wrapping_mul(277_803_737);
    let v = (word >> 22) ^ word;
    f64::from(v) / f64::from(u32::MAX)
}

/// Glattes Rauschen −1…1 (Werte an ganzen Zahlen zufällig, dazwischen weich verbunden).
pub fn noise(x: f64) -> f64 {
    let i = x.floor();
    let f = x - i;
    let a = rand(i as i64) * 2.0 - 1.0;
    let b = rand(i as i64 + 1) * 2.0 - 1.0;
    let u = f * f * (3.0 - 2.0 * f);
    a + (b - a) * u
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn all_curves_start_at_0_and_end_at_1() {
        for name in NAMES {
            let (a, b) = (ease(name, 0.0).unwrap(), ease(name, 1.0).unwrap());
            assert!(a.abs() < 1e-9 && (b - 1.0).abs() < 1e-9, "{name}: {a} {b}");
        }
        assert_eq!(ease("nope", 0.5), None);
    }

    #[test]
    fn shapes_are_right() {
        assert!((ease("outCubic", 0.5).unwrap() - 0.875).abs() < 1e-12);
        assert!(ease("outBack", 0.8).unwrap() > 1.0, "überschwingt");
        assert!((ease("inOutQuad", 0.5).unwrap() - 0.5).abs() < 1e-12);
    }

    #[test]
    fn spring_settles_at_one() {
        assert_eq!(spring(0.0, 200.0, 15.0), 0.0);
        assert!((spring(3.0, 200.0, 15.0) - 1.0).abs() < 1e-3);
        let peak = (1..100)
            .map(|i| spring(i as f64 / 100.0, 200.0, 10.0))
            .fold(0.0, f64::max);
        assert!(peak > 1.0, "wenig gedämpft → überschwingt");
    }

    #[test]
    fn random_is_deterministic_and_spread() {
        assert_eq!(rand(42), rand(42));
        assert_ne!(rand(1), rand(2));
        let mean = (0..1000).map(rand).sum::<f64>() / 1000.0;
        assert!((mean - 0.5).abs() < 0.05, "{mean}");
        assert!((noise(3.0) - (rand(3) * 2.0 - 1.0)).abs() < 1e-12);
    }
}
