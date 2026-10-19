//! Zeitabbildung eines Clips: Ausgabezeit (Clip-lokal, ab Clipanfang) ↔ Quellzeit – EINE Rechnung für
//! Vorschau, Export und Bearbeiten.
//!
//! - `Constant { speed }`: Quelle = `source_in + local × speed`.
//! - `Curve { keyframes }` (Speed Ramp): Keyframe-Zeit = **Quellzeit** (wie alle Keyframes – die Kurve
//!   hängt am Inhalt und bleibt beim Trimmen/Teilen gültig), Wert = Geschwindigkeit. Zwischen den
//!   Punkten verläuft das Tempo linear über die Quellzeit (`Hold` = Stufe), davor/danach konstant.
//!   Ausgabezeit eines Abschnitts: ∫ ds / v(s) – bei linearem v geschlossen lösbar
//!   (ln(v₁/v₀)/k), ebenso die Umkehrung (v₀/k · (e^{k·t} − 1)). Exakt und ohne Schrittweite.

use crate::model::{Interpolation, Keyframe, TimeMap};
use crate::time::{FLICKS_PER_SECOND, Flicks};

/// Geschwindigkeiten außerhalb dieses Bereichs werden begrenzt (wie im Reiter „Geschw.“).
pub const MIN_SPEED: f64 = 0.1;
pub const MAX_SPEED: f64 = 100.0;

fn secs(f: Flicks) -> f64 {
    f.0 as f64 / FLICKS_PER_SECOND as f64
}

fn flicks(s: f64) -> Flicks {
    Flicks((s * FLICKS_PER_SECOND as f64).round() as i64)
}

/// Ein Abschnitt mit linearem Tempo: ab Quellzeit `s0` (Sekunden) bis `s1`, Tempo `v0` am Anfang,
/// Steigung `k` (Tempo je Quellsekunde).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Segment {
    pub s0: f64,
    pub s1: f64,
    pub v0: f64,
    pub k: f64,
}

impl Segment {
    fn v_at(&self, s: f64) -> f64 {
        (self.v0 + self.k * (s - self.s0)).clamp(MIN_SPEED, MAX_SPEED)
    }

    /// Ausgabezeit für die Quellstrecke s0 → s (Sekunden).
    pub fn time_to(&self, s: f64) -> f64 {
        let ds = s - self.s0;
        if self.k.abs() < 1e-12 {
            ds / self.v0
        } else {
            (self.v_at(s) / self.v0).ln() / self.k
        }
    }

    /// Quellzeit nach Ausgabezeit `t` ab s0 (Umkehrung von `time_to`).
    pub fn source_after(&self, t: f64) -> f64 {
        if self.k.abs() < 1e-12 {
            self.s0 + self.v0 * t
        } else {
            self.s0 + self.v0 / self.k * ((self.k * t).exp() - 1.0)
        }
    }
}

/// Abschnitte ab Quellzeit `from` (Sekunden); der letzte reicht bis +∞ (konstantes Tempo).
pub fn segments(keyframes: &[Keyframe<f64>], from: f64) -> Vec<Segment> {
    let clamp = |v: f64| v.clamp(MIN_SPEED, MAX_SPEED);
    let points: Vec<(f64, f64, &Interpolation)> = keyframes
        .iter()
        .map(|k| (secs(k.t), clamp(k.v), &k.interp))
        .collect();
    let Some(first) = points.first() else {
        return vec![Segment {
            s0: from,
            s1: f64::INFINITY,
            v0: 1.0,
            k: 0.0,
        }];
    };
    let mut out = Vec::new();
    // vor dem ersten Punkt: konstant mit dessen Tempo
    if from < first.0 {
        out.push(Segment {
            s0: from,
            s1: first.0,
            v0: first.1,
            k: 0.0,
        });
    }
    for w in points.windows(2) {
        let ((a, va, interp), (b, vb, _)) = (w[0], w[1]);
        if b <= from {
            continue;
        }
        let k = match interp {
            Interpolation::Hold => 0.0,
            _ if b > a => (vb - va) / (b - a),
            _ => 0.0,
        };
        let start = a.max(from);
        let v_start = clamp(va + k * (start - a));
        out.push(Segment {
            s0: start,
            s1: b,
            v0: v_start,
            k,
        });
    }
    let last = points[points.len() - 1];
    out.push(Segment {
        s0: last.0.max(from),
        s1: f64::INFINITY,
        v0: last.1,
        k: 0.0,
    });
    out
}

/// Geschwindigkeit an der Quellstelle `source` (für Anzeige und Ton-Vorschau).
pub fn speed_at(map: &TimeMap, source: Flicks) -> f64 {
    match map {
        TimeMap::Constant { speed } => *speed,
        TimeMap::Curve { keyframes } => segments(keyframes, f64::MIN)
            .into_iter()
            .find(|seg| secs(source) < seg.s1)
            .map_or(1.0, |seg| seg.v_at(secs(source).max(seg.s0))),
    }
}

/// Quellzeit zur Clip-lokalen Ausgabezeit `local` (ab Clipanfang).
pub fn source_at(map: &TimeMap, source_in: Flicks, local: Flicks) -> Flicks {
    match map {
        TimeMap::Constant { speed } => source_in + Flicks((local.0 as f64 * speed).round() as i64),
        TimeMap::Curve { keyframes } => {
            let mut remaining = secs(local).max(0.0);
            for seg in segments(keyframes, secs(source_in)) {
                let span = if seg.s1.is_finite() {
                    seg.time_to(seg.s1)
                } else {
                    f64::INFINITY
                };
                if remaining <= span {
                    return flicks(seg.source_after(remaining));
                }
                remaining -= span;
            }
            source_in
        }
    }
}

/// Clip-lokale Ausgabezeit zur Quellzeit `source` (Umkehrung von `source_at`).
pub fn local_at(map: &TimeMap, source_in: Flicks, source: Flicks) -> Flicks {
    match map {
        TimeMap::Constant { speed } => {
            Flicks(((source - source_in).0 as f64 / speed).round() as i64)
        }
        TimeMap::Curve { keyframes } => {
            let target = secs(source);
            let mut t = 0.0;
            for seg in segments(keyframes, secs(source_in)) {
                if target <= seg.s1 {
                    return flicks(t + seg.time_to(target));
                }
                t += seg.time_to(seg.s1);
            }
            flicks(t)
        }
    }
}

/// Quellbereich, den ein Clip der Länge `duration` abdeckt.
pub fn source_span(map: &TimeMap, source_in: Flicks, duration: Flicks) -> Flicks {
    source_at(map, source_in, duration) - source_in
}

/// Cliplänge, die einen Quellbereich `span` abspielt (neue Kurve, gleicher Inhalt).
pub fn duration_for(map: &TimeMap, source_in: Flicks, span: Flicks) -> Flicks {
    local_at(map, source_in, source_in + span)
}

/// ffmpeg-`setpts`-Ausdruck (Ausgabesekunden aus Quellsekunden seit `source_in`, Variable `X`):
/// stückweise je Abschnitt, damit Export und Vorschau dieselbe Kurve fahren. `None` bei konstantem Tempo.
pub fn setpts_seconds_expr(map: &TimeMap, source_in: Flicks, var: &str) -> Option<String> {
    let TimeMap::Curve { keyframes } = map else {
        return None;
    };
    let base = secs(source_in);
    let segs = segments(keyframes, base);
    // Von hinten verschachteln: if(lt(X, Ende), Abschnitt, Rest)
    let mut expr = String::new();
    let mut offsets = Vec::with_capacity(segs.len());
    let mut t = 0.0;
    for seg in &segs {
        offsets.push(t);
        if seg.s1.is_finite() {
            t += seg.time_to(seg.s1);
        }
    }
    for (i, seg) in segs.iter().enumerate().rev() {
        let x = format!("({var}-{:.9})", seg.s0 - base);
        let piece = if seg.k.abs() < 1e-12 {
            format!("{:.9}+{x}/{:.9}", offsets[i], seg.v0)
        } else {
            format!(
                "{:.9}+log(({v0:.9}+{k:.9}*{x})/{v0:.9})/{k:.9}",
                offsets[i],
                v0 = seg.v0,
                k = seg.k
            )
        };
        expr = if expr.is_empty() {
            piece
        } else {
            format!("if(lt({var},{:.9}),{piece},{expr})", seg.s1 - base)
        };
    }
    Some(expr)
}

/// Tempo-Befehle für `asendcmd` + `rubberband` (Quellsekunden seit `source_in` → Tempo): an jedem
/// Abschnittsanfang, in Rampen dazwischen fein gestuft – insgesamt höchstens etwa `max` Befehle
/// (die Kommandozeile unter Windows ist auf 32 KB begrenzt).
pub fn tempo_commands(
    map: &TimeMap,
    source_in: Flicks,
    span: Flicks,
    max: usize,
) -> Vec<(f64, f64)> {
    let TimeMap::Curve { keyframes } = map else {
        return Vec::new();
    };
    let base = secs(source_in);
    let end = base + secs(span);
    let segs: Vec<Segment> = segments(keyframes, base)
        .into_iter()
        .filter(|s| s.s0 < end)
        .collect();
    let ramp_len: f64 = segs
        .iter()
        .filter(|s| s.k.abs() >= 1e-12)
        .map(|s| s.s1.min(end) - s.s0)
        .sum();
    let step = (ramp_len / max.max(1) as f64).max(0.05);
    let mut out = Vec::new();
    for seg in segs {
        let stop = seg.s1.min(end);
        let mut s = seg.s0;
        loop {
            out.push((s - base, seg.v_at(s)));
            if seg.k.abs() < 1e-12 {
                break;
            }
            s += step;
            if s >= stop {
                break;
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn kf(t: f64, v: f64) -> Keyframe<f64> {
        Keyframe {
            t: flicks(t),
            v,
            interp: Interpolation::Linear,
            ease: None,
        }
    }

    fn near(a: Flicks, b: f64) -> bool {
        (secs(a) - b).abs() < 1e-6
    }

    #[test]
    fn constant_speed_is_a_straight_line() {
        let map = TimeMap::Constant { speed: 2.0 };
        let s = source_at(&map, Flicks::from_seconds(1), Flicks::from_seconds(3));
        assert_eq!(s, Flicks::from_seconds(7));
        assert_eq!(
            local_at(&map, Flicks::from_seconds(1), s),
            Flicks::from_seconds(3)
        );
    }

    #[test]
    fn steps_add_up_like_the_ffmpeg_check() {
        // 0–1 s Quelle bei 1×, 1–2 s bei 2×, ab 2 s bei 4× (Hold-Stufen)
        let hold = |t: f64, v: f64| Keyframe {
            interp: Interpolation::Hold,
            ..kf(t, v)
        };
        let map = TimeMap::Curve {
            keyframes: vec![hold(0.0, 1.0), hold(1.0, 2.0), hold(2.0, 4.0)],
        };
        let d = duration_for(&map, Flicks::ZERO, Flicks::from_seconds(4));
        assert!(near(d, 2.0), "{d:?}"); // 1 + 0,5 + 0,5
        assert!(near(source_at(&map, Flicks::ZERO, flicks(1.25)), 1.5));
    }

    #[test]
    fn linear_ramp_matches_the_closed_form() {
        // Tempo 1 → 3 über 2 s Quelle: Dauer = ln(3) / 1
        let map = TimeMap::Curve {
            keyframes: vec![kf(0.0, 1.0), kf(2.0, 3.0)],
        };
        let d = duration_for(&map, Flicks::ZERO, Flicks::from_seconds(2));
        assert!(near(d, 3f64.ln()), "{d:?}");
        // Hin und zurück landet wieder am selben Bild
        for t in [0.1, 0.5, 1.0, 1.09] {
            let s = source_at(&map, Flicks::ZERO, flicks(t));
            assert!(near(local_at(&map, Flicks::ZERO, s), t));
        }
    }

    #[test]
    fn ffmpeg_expression_and_commands_follow_the_curve() {
        let map = TimeMap::Curve {
            keyframes: vec![kf(0.0, 1.0), kf(2.0, 3.0)],
        };
        let expr = setpts_seconds_expr(&map, Flicks::ZERO, "X").unwrap();
        assert!(
            expr.starts_with("if(lt(X,2.000000000),0.000000000+log("),
            "{expr}"
        );
        assert!(
            setpts_seconds_expr(&TimeMap::Constant { speed: 2.0 }, Flicks::ZERO, "X").is_none()
        );
        let cmds = tempo_commands(&map, Flicks::ZERO, Flicks::from_seconds(3), 10);
        assert_eq!(cmds[0], (0.0, 1.0));
        assert!(cmds.len() <= 12, "{}", cmds.len());
        assert_eq!(cmds.last().map(|c| c.1), Some(3.0)); // nach der Rampe konstant 3×
    }

    #[test]
    fn curve_is_anchored_to_the_content_when_trimmed() {
        let map = TimeMap::Curve {
            keyframes: vec![kf(2.0, 1.0), kf(4.0, 1.0), kf(5.0, 4.0)],
        };
        // Clip beginnt erst bei Quelle 3 s: bis 4 s normal, dann schneller
        let s = source_at(&map, Flicks::from_seconds(3), Flicks::from_seconds(1));
        assert!(near(s, 4.0));
        // Ganz am Ende hält das letzte Tempo
        let after = source_at(&map, Flicks::from_seconds(6), Flicks::from_seconds(1));
        assert!(near(after, 10.0));
    }
}
