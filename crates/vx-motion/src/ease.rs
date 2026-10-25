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

/// GSAP-Familien (`power3.out`, `back.inOut(2)` …), siehe `gsap`.
pub const GSAP_FAMILIES: &[&str] = &[
    "none", "power0", "power1", "power2", "power3", "power4", "quad", "cubic", "quart", "quint",
    "strong", "sine", "expo", "circ", "back", "elastic", "bounce", "steps",
];

/// Kurve `name` bei `x` (wird auf 0…1 begrenzt): Namen aus `NAMES` oder GSAP-Schreibweise
/// (`gsap`). Unbekannter Name → `None`.
pub fn ease(name: &str, x: f64) -> Option<f64> {
    penner(name, x).or_else(|| gsap(name, x))
}

/// GSAP-Schreibweise wie in GreenSock 3: `familie.richtung(parameter)`, Richtung `in`/`out`/`inOut`
/// (fehlt = `out`, wie GSAP), z. B. `expo.out`, `power3.inOut`, `back.out(1.7)`,
/// `elastic.out(1, 0.3)`, `steps(5)`, `none`.
///
/// Gerechnet wie GSAP: jede Familie hat eine Aus-Kurve, `in(x) = 1 − out(1 − x)`,
/// `inOut` setzt beide Hälften zusammen. powerN = Potenz N + 1 (power1 = quad … power4 = quint).
pub fn gsap(name: &str, x: f64) -> Option<f64> {
    let x = x.clamp(0.0, 1.0);
    let name = name.trim();
    let (head, args) = match name.split_once('(') {
        Some((h, rest)) => (h.trim(), rest.strip_suffix(')')?),
        None => (name, ""),
    };
    let args: Vec<f64> = if args.trim().is_empty() {
        Vec::new()
    } else {
        args.split(',')
            .map(|a| a.trim().parse::<f64>().ok())
            .collect::<Option<_>>()?
    };
    let (family, dir) = head.split_once('.').unwrap_or((head, "out"));
    let family = family.to_ascii_lowercase();
    let arg = |i: usize, default: f64| args.get(i).copied().unwrap_or(default);
    let power = |n: i32| move |p: f64| 1.0 - (1.0 - p).powi(n);
    let out: Box<dyn Fn(f64) -> f64> = match family.as_str() {
        "none" | "linear" | "power0" => return Some(x),
        "steps" => {
            let n = arg(0, 1.0).max(1.0).round();
            // Wie GSAP `steps(n)`: n + 1 gleich breite Stücke, das letzte steht schon auf 1.
            return Some(((x.min(0.999_999_99) * (n + 1.0)).floor() / n).min(1.0));
        }
        "power1" | "quad" => Box::new(power(2)),
        "power2" | "cubic" => Box::new(power(3)),
        "power3" | "quart" => Box::new(power(4)),
        "power4" | "quint" | "strong" => Box::new(power(5)),
        "sine" => Box::new(|p: f64| (p * PI / 2.0).sin()),
        "expo" => Box::new(|p: f64| {
            if p >= 1.0 {
                1.0
            } else {
                1.0 - 2f64.powf(-10.0 * p)
            }
        }),
        "circ" => Box::new(|p: f64| (1.0 - (p - 1.0).powi(2)).max(0.0).sqrt()),
        "back" => {
            let s = arg(0, 1.70158);
            Box::new(move |p: f64| {
                let q = p - 1.0;
                q * q * ((s + 1.0) * q + s) + 1.0
            })
        }
        "elastic" => {
            // GSAP `_configElastic`: Amplitude ≥ 1, Periode Standard 0,3 (inOut 0,45).
            let amp = arg(0, 1.0);
            let period = arg(1, if dir == "inOut" { 0.45 } else { 0.3 });
            let p1 = amp.max(1.0);
            let p2 = period / amp.clamp(f64::EPSILON, 1.0);
            let p3 = p2 / (2.0 * PI) * (1.0 / p1).asin();
            let w = 2.0 * PI / p2;
            Box::new(move |p: f64| {
                if p >= 1.0 {
                    1.0
                } else {
                    p1 * 2f64.powf(-10.0 * p) * ((p - p3) * w).sin() + 1.0
                }
            })
        }
        "bounce" => Box::new(out_bounce),
        _ => return None,
    };
    Some(match dir {
        "out" => out(x),
        "in" => 1.0 - out(1.0 - x),
        "inOut" => {
            if x < 0.5 {
                (1.0 - out(1.0 - 2.0 * x)) / 2.0
            } else {
                0.5 + out(2.0 * x - 1.0) / 2.0
            }
        }
        _ => return None,
    })
}

fn penner(name: &str, x: f64) -> Option<f64> {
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

    /// Referenzwerte aus GSAP 3.12.5 (`gsap.parseEase(name)(x)`, auf 9 Stellen gerundet).
    #[test]
    fn gsap_names_match_gsap() {
        let xs = [0.1, 0.33, 0.5, 0.77, 0.95];
        let reference: &[(&str, [f64; 5])] = &[
            ("power1.in", [0.01, 0.1089, 0.25, 0.5929, 0.9025]),
            ("power2.out", [0.271, 0.699237, 0.875, 0.987833, 0.999875]),
            (
                "power3.inOut",
                [0.0008, 0.09487368, 0.5, 0.97761272, 0.99995],
            ),
            (
                "power4.out",
                [0.40951, 0.864987489, 0.96875, 0.999356366, 0.999999688],
            ),
            (
                "sine.inOut",
                [0.024471742, 0.245479292, 0.5, 0.875055535, 0.99384417],
            ),
            (
                "expo.out",
                [0.5, 0.89846845, 0.96875, 0.995190842, 0.998618932],
            ),
            (
                "expo.inOut",
                [0.001953125, 0.047366143, 0.5, 0.988158464, 0.999023438],
            ),
            (
                "circ.in",
                [
                    0.005012563,
                    0.056019068,
                    0.133974596,
                    0.361956114,
                    0.6877501,
                ],
            ),
            (
                "back.out(1.7)",
                [0.4087, 0.9510699, 1.0875, 1.0570791, 1.0039125],
            ),
            (
                "back.inOut",
                [-0.02322528, 0.017742598, 0.5, 1.048546669, 1.00715711],
            ),
            (
                "elastic.out(1, 0.3)",
                [1.25, 0.917859251, 1.015625, 1.004393384, 0.999309466],
            ),
            (
                "elastic.inOut",
                [0.000339157, 0.001653055, 0.5, 0.996340764, 0.999023438],
            ),
            (
                "elastic.out(1.5, 0.5)",
                [1.377148258, 0.95855883, 0.96875, 1.003320913, 0.997975105],
            ),
            (
                "bounce.out",
                [0.075625, 0.82355625, 0.765625, 0.95505625, 0.98453125],
            ),
            ("bounce.inOut", [0.03, 0.0628875, 0.5, 0.8751125, 0.9940625]),
            ("steps(4)", [0.0, 0.25, 0.5, 0.75, 1.0]),
            ("power2", [0.271, 0.699237, 0.875, 0.987833, 0.999875]),
            ("none", [0.1, 0.33, 0.5, 0.77, 0.95]),
        ];
        for (name, want) in reference {
            for (x, w) in xs.iter().zip(want) {
                let got = ease(name, *x).unwrap_or(f64::NAN);
                assert!((got - w).abs() < 1e-6, "{name}({x}) = {got}, GSAP {w}");
            }
        }
        assert_eq!(ease("power3.sideways", 0.5), None);
        assert_eq!(ease("back.out(x)", 0.5), None);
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
