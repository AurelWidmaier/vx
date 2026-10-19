//! Zeitabbildung eines Clips: Ausgabezeit (Clip-lokal, ab Clipanfang) ↔ Quellzeit – EINE Rechnung für
//! Vorschau, Export und (als TS-Port mit denselben Testwerten) das Bearbeiten.
//!
//! - `Constant { speed }`: Quelle = `source_in + local × speed`.
//! - `Freeze`: Standbild – Quelle bleibt `source_in` (Tempo 0, Quellstrecke 0).
//! - Umgekehrte Clips (`MediaClip::reversed`): dieselbe Abbildung in Abspielrichtung, gespiegelt im
//!   Quellbereich – Quelle = Ende − Vorwärtsweg − 1 Flick (das letzte Bild des Bereichs kommt zuerst,
//!   das Bild am Ende selbst gehört nicht mehr zum Clip). `clip_source_at`/`clip_speed_at`.
//! - `Curve` (Speed Ramp): Punkte über x ∈ [0, 1] = Anteil der **Quellstrecke** des Clips, Tempo im
//!   Log-Raum interpoliert – `smooth` = monotone kubische Interpolation (PCHIP, Fritsch–Carlson; kein
//!   Überschwingen über die Punkte hinaus), `linear` = linear in log10, `hold` = Stufe (Modus gilt ab
//!   dem Punkt). Ausgabedauer = Quellstrecke · ∫₀¹ dx / v(x), numerisch über eine kumulative Tabelle;
//!   Ausgabe → Quelle per Binärsuche (monoton, invertierbar). Weil x relativ ist, skaliert die Kurve
//!   beim Trimmen mit: Quellstrecke = Cliplänge / ∫₀¹ dx / v(x).

use crate::model::{CurveMode, MediaClip, SpeedPoint, TimeMap};
use crate::time::{FLICKS_PER_SECOND, Flicks};

/// Geschwindigkeitsbereich der Kurven (Y-Achse 0,1× … 10×, logarithmisch).
pub const MIN_CURVE_SPEED: f64 = 0.1;
pub const MAX_CURVE_SPEED: f64 = 10.0;
/// Stützstellen der kumulativen Tabelle (gleich im TS-Port).
pub const TABLE_STEPS: usize = 2048;

fn secs(f: Flicks) -> f64 {
    f.0 as f64 / FLICKS_PER_SECOND as f64
}

fn flicks(s: f64) -> Flicks {
    Flicks((s * FLICKS_PER_SECOND as f64).round() as i64)
}

/// Tempo-Funktion einer Kurve: x ∈ [0, 1] → Geschwindigkeit (im Bereich 0,1 … 10).
pub struct SpeedFn {
    xs: Vec<f64>,
    ys: Vec<f64>,
    ds: Vec<f64>,
    modes: Vec<CurveMode>,
}

impl SpeedFn {
    pub fn new(points: &[SpeedPoint]) -> SpeedFn {
        let mut pts: Vec<&SpeedPoint> = points.iter().collect();
        pts.sort_by(|a, b| a.x.total_cmp(&b.x));
        let xs: Vec<f64> = pts.iter().map(|p| p.x.clamp(0.0, 1.0)).collect();
        let ys: Vec<f64> = pts
            .iter()
            .map(|p| p.speed.clamp(MIN_CURVE_SPEED, MAX_CURVE_SPEED).log10())
            .collect();
        let modes = pts.iter().map(|p| p.mode).collect();
        let ds = pchip_slopes(&xs, &ys);
        SpeedFn { xs, ys, ds, modes }
    }

    /// log10 der Geschwindigkeit an der Stelle x.
    fn log_at(&self, x: f64) -> f64 {
        let n = self.xs.len();
        if n == 0 {
            return 0.0;
        }
        if n == 1 || x <= self.xs[0] {
            return self.ys[0];
        }
        if x >= self.xs[n - 1] {
            return self.ys[n - 1];
        }
        let i = self.xs.partition_point(|&p| p <= x) - 1;
        let (x0, x1) = (self.xs[i], self.xs[i + 1]);
        let h = x1 - x0;
        if h <= 0.0 {
            return self.ys[i + 1];
        }
        let t = (x - x0) / h;
        match self.modes[i] {
            CurveMode::Hold => self.ys[i],
            CurveMode::Linear => self.ys[i] + (self.ys[i + 1] - self.ys[i]) * t,
            CurveMode::Smooth => {
                // kubisches Hermite-Polynom mit den PCHIP-Steigungen
                let (t2, t3) = (t * t, t * t * t);
                let h00 = 2.0 * t3 - 3.0 * t2 + 1.0;
                let h10 = t3 - 2.0 * t2 + t;
                let h01 = -2.0 * t3 + 3.0 * t2;
                let h11 = t3 - t2;
                h00 * self.ys[i]
                    + h10 * h * self.ds[i]
                    + h01 * self.ys[i + 1]
                    + h11 * h * self.ds[i + 1]
            }
        }
    }

    pub fn speed(&self, x: f64) -> f64 {
        10f64
            .powf(self.log_at(x))
            .clamp(MIN_CURVE_SPEED, MAX_CURVE_SPEED)
    }
}

/// Steigungen der monotonen kubischen Interpolation (Fritsch–Carlson, wie scipy `PchipInterpolator`).
pub(crate) fn pchip_slopes(xs: &[f64], ys: &[f64]) -> Vec<f64> {
    let n = xs.len();
    if n < 2 {
        return vec![0.0; n];
    }
    let h: Vec<f64> = (0..n - 1).map(|k| (xs[k + 1] - xs[k]).max(1e-12)).collect();
    let delta: Vec<f64> = (0..n - 1).map(|k| (ys[k + 1] - ys[k]) / h[k]).collect();
    if n == 2 {
        return vec![delta[0], delta[0]];
    }
    let mut d = vec![0.0; n];
    for k in 1..n - 1 {
        if delta[k - 1] * delta[k] <= 0.0 {
            d[k] = 0.0;
        } else {
            let w1 = 2.0 * h[k] + h[k - 1];
            let w2 = h[k] + 2.0 * h[k - 1];
            d[k] = (w1 + w2) / (w1 / delta[k - 1] + w2 / delta[k]);
        }
    }
    let end = |h0: f64, h1: f64, d0: f64, d1: f64| {
        let mut v = ((2.0 * h0 + h1) * d0 - h0 * d1) / (h0 + h1);
        if v.signum() != d0.signum() || d0 == 0.0 {
            v = 0.0;
        } else if d0.signum() != d1.signum() && v.abs() > 3.0 * d0.abs() {
            v = 3.0 * d0;
        }
        v
    };
    d[0] = end(h[0], h[1], delta[0], delta[1]);
    d[n - 1] = end(h[n - 2], h[n - 3], delta[n - 2], delta[n - 3]);
    d
}

/// Kumulative Ausgabezeit je Quell-Anteil: `t[i]` = ∫₀^{i/N} dx / v(x) (Einheit: Quellstrecken).
pub struct CurveTable {
    pub t: Vec<f64>,
    f: SpeedFn,
}

impl CurveTable {
    pub fn new(points: &[SpeedPoint]) -> CurveTable {
        let f = SpeedFn::new(points);
        let n = TABLE_STEPS;
        let mut t = Vec::with_capacity(n + 1);
        t.push(0.0);
        let mut acc = 0.0;
        let mut prev = 1.0 / f.speed(0.0);
        for i in 1..=n {
            let cur = 1.0 / f.speed(i as f64 / n as f64);
            acc += (prev + cur) / 2.0 / n as f64;
            t.push(acc);
            prev = cur;
        }
        CurveTable { t, f }
    }

    /// ∫₀¹ dx / v(x): Ausgabedauer je Quellsekunde.
    pub fn total(&self) -> f64 {
        self.t[TABLE_STEPS]
    }

    /// Ausgabe-Anteil (0 … total) zur Stelle x (linear zwischen den Stützstellen).
    pub fn time_at(&self, x: f64) -> f64 {
        let p = x.clamp(0.0, 1.0) * TABLE_STEPS as f64;
        let i = (p.floor() as usize).min(TABLE_STEPS - 1);
        self.t[i] + (self.t[i + 1] - self.t[i]) * (p - i as f64)
    }

    /// Stelle x zum Ausgabe-Anteil `time` (Umkehrung von `time_at`).
    pub fn x_at(&self, time: f64) -> f64 {
        let time = time.clamp(0.0, self.total());
        let i = self.t.partition_point(|&v| v <= time).clamp(1, TABLE_STEPS) - 1;
        let (a, b) = (self.t[i], self.t[i + 1]);
        let frac = if b > a { (time - a) / (b - a) } else { 0.0 };
        (i as f64 + frac) / TABLE_STEPS as f64
    }

    pub fn speed(&self, x: f64) -> f64 {
        self.f.speed(x)
    }
}

/// Kurve eines Clips mit Länge `duration`: Tabelle, Quellstrecke (s) und Ausgabedauer (s).
/// Ist `sourceSpan` gespeichert, gilt sie exakt; die Ausgabe wird dann gleichmäßig auf die
/// (auf ganze Bilder gerundete) Cliplänge gestaucht – weniger als ein Bild Unterschied. Ohne
/// gespeicherte Strecke folgt sie aus Länge / ∫ dx / v(x).
struct CurveClip {
    table: CurveTable,
    span: f64,
    duration: f64,
}

impl CurveClip {
    fn new(points: &[SpeedPoint], stored: Option<Flicks>, duration: Flicks) -> CurveClip {
        let table = CurveTable::new(points);
        let duration = secs(duration);
        let span = stored.map_or(duration / table.total(), secs);
        CurveClip {
            table,
            span,
            duration,
        }
    }

    /// Ausgabezeit (s ab Clipanfang) → Quell-Anteil x.
    fn x_at(&self, local: f64) -> f64 {
        if self.duration <= 0.0 {
            return 0.0;
        }
        self.table.x_at(local / self.duration * self.table.total())
    }

    /// Quell-Anteil x → Ausgabezeit (s).
    fn local_at(&self, x: f64) -> f64 {
        self.table.time_at(x) / self.table.total() * self.duration
    }

    /// Tatsächliches Tempo bei x (Kurvenwert × Stauchung durch die Rundung der Länge).
    fn speed(&self, x: f64) -> f64 {
        let natural = self.span * self.table.total();
        let k = if self.duration > 0.0 {
            natural / self.duration
        } else {
            1.0
        };
        self.table.speed(x) * k
    }
}

/// Vorbereitete Abbildung eines Clips (Tabelle einmal gebaut) – für Schleifen über viele Zeitpunkte
/// (Pegelkurve, Export). Ergebnisse identisch zu `source_at`.
pub struct Mapper {
    kind: MapperKind,
    source_in: Flicks,
    /// Umgekehrt: Quellstrecke, in der gespiegelt wird.
    reversed: Option<Flicks>,
}

enum MapperKind {
    Constant(f64),
    Curve(CurveClip),
}

impl Mapper {
    pub fn new(map: &TimeMap, source_in: Flicks, duration: Flicks) -> Mapper {
        let kind = match map {
            TimeMap::Constant { speed } => MapperKind::Constant(*speed),
            TimeMap::Freeze => MapperKind::Constant(0.0),
            TimeMap::Curve {
                points,
                source_span,
                ..
            } => MapperKind::Curve(CurveClip::new(points, *source_span, duration)),
        };
        Mapper {
            kind,
            source_in,
            reversed: None,
        }
    }

    /// Abbildung eines Clips inkl. Umkehren.
    pub fn for_clip(clip: &MediaClip) -> Mapper {
        let mut m = Mapper::new(&clip.time_map, clip.source_in, clip.base.duration);
        if clip.reversed {
            m.reversed = Some(source_span(&clip.time_map, clip.base.duration));
        }
        m
    }

    pub fn source_at(&self, local: Flicks) -> Flicks {
        let forward = self.forward_at(local);
        match self.reversed {
            Some(span) => {
                let back = self.source_in + span - (forward - self.source_in) - Flicks(1);
                back.max(self.source_in)
            }
            None => forward,
        }
    }

    fn forward_at(&self, local: Flicks) -> Flicks {
        match &self.kind {
            MapperKind::Constant(speed) => {
                self.source_in + Flicks((local.0 as f64 * speed).round() as i64)
            }
            MapperKind::Curve(c) => self.source_in + flicks(c.x_at(secs(local)) * c.span),
        }
    }
}

/// Quellzeit eines Clips zur Ausgabezeit `local` – inkl. Umkehren (für `resolve()` und Ton).
pub fn clip_source_at(clip: &MediaClip, local: Flicks) -> Flicks {
    Mapper::for_clip(clip).source_at(local)
}

/// Tatsächliches Tempo (Betrag) eines Clips an der Quellzeit `source` – inkl. Umkehren.
pub fn clip_speed_at(clip: &MediaClip, source: Flicks) -> f64 {
    let d = clip.base.duration;
    let source = if clip.reversed {
        // in Vorwärts-Koordinaten der Abbildung umrechnen
        let span = source_span(&clip.time_map, d);
        clip.source_in + span - (source - clip.source_in)
    } else {
        source
    };
    speed_at(&clip.time_map, clip.source_in, d, source)
}

/// Quellstrecke eines Clips der Länge `duration`.
pub fn source_span(map: &TimeMap, duration: Flicks) -> Flicks {
    match map {
        TimeMap::Constant { speed } => Flicks((duration.0 as f64 * speed).round() as i64),
        TimeMap::Freeze => Flicks::ZERO,
        TimeMap::Curve {
            points,
            source_span,
            ..
        } => {
            source_span.unwrap_or_else(|| flicks(secs(duration) / CurveTable::new(points).total()))
        }
    }
}

/// Natürliche Cliplänge, die eine Quellstrecke `span` mit dieser Kurve abspielt.
pub fn duration_for(map: &TimeMap, span: Flicks) -> Flicks {
    match map {
        TimeMap::Constant { speed } => Flicks((span.0 as f64 / speed).round() as i64),
        // Standbild: keine natürliche Länge (beliebig lang)
        TimeMap::Freeze => Flicks::ZERO,
        TimeMap::Curve { points, .. } => flicks(secs(span) * CurveTable::new(points).total()),
    }
}

/// Quellzeit zur Ausgabezeit `local` (ab Clipanfang) eines Clips der Länge `duration`.
pub fn source_at(map: &TimeMap, source_in: Flicks, duration: Flicks, local: Flicks) -> Flicks {
    Mapper::new(map, source_in, duration).source_at(local)
}

/// Ausgabezeit zur Quellzeit `source` (Umkehrung von `source_at`).
pub fn local_at(map: &TimeMap, source_in: Flicks, duration: Flicks, source: Flicks) -> Flicks {
    match map {
        TimeMap::Constant { speed } => {
            Flicks(((source - source_in).0 as f64 / speed).round() as i64)
        }
        TimeMap::Freeze => Flicks::ZERO,
        TimeMap::Curve {
            points,
            source_span,
            ..
        } => {
            let c = CurveClip::new(points, *source_span, duration);
            if c.span <= 0.0 {
                return Flicks::ZERO;
            }
            flicks(c.local_at(secs(source - source_in) / c.span))
        }
    }
}

/// Tatsächliche Geschwindigkeit an der Quellzeit `source` (Anzeige, Ton).
pub fn speed_at(map: &TimeMap, source_in: Flicks, duration: Flicks, source: Flicks) -> f64 {
    match map {
        TimeMap::Constant { speed } => *speed,
        TimeMap::Freeze => 0.0,
        TimeMap::Curve {
            points,
            source_span,
            ..
        } => {
            let c = CurveClip::new(points, *source_span, duration);
            let x = if c.span > 0.0 {
                secs(source - source_in) / c.span
            } else {
                0.0
            };
            c.speed(x)
        }
    }
}

/// Tempo-Befehle für `asendcmd` + `rubberband` (Quellsekunden seit `source_in` → Tempo), `max`
/// gleichmäßig verteilt (die Kommandozeile unter Windows ist auf 32 KB begrenzt).
pub fn tempo_commands(map: &TimeMap, duration: Flicks, max: usize) -> Vec<(f64, f64)> {
    let TimeMap::Curve {
        points,
        source_span,
        ..
    } = map
    else {
        return Vec::new();
    };
    let c = CurveClip::new(points, *source_span, duration);
    let n = max.max(2);
    (0..n)
        .map(|i| {
            let x = i as f64 / (n - 1) as f64;
            (x * c.span, c.speed(x))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pt(x: f64, speed: f64) -> SpeedPoint {
        SpeedPoint {
            id: format!("p{x}"),
            x,
            speed,
            mode: CurveMode::Smooth,
        }
    }

    fn curve(points: Vec<SpeedPoint>) -> TimeMap {
        TimeMap::Curve {
            points,
            base_preset_id: None,
            frame_blend: Default::default(),
            source_span: None,
        }
    }

    #[test]
    fn constant_speed_halves_and_doubles_the_duration() {
        let two = TimeMap::Constant { speed: 2.0 };
        assert_eq!(
            duration_for(&two, Flicks::from_seconds(4)),
            Flicks::from_seconds(2)
        );
        let flat_half = curve(vec![pt(0.0, 0.5), pt(1.0, 0.5)]);
        let d = duration_for(&flat_half, Flicks::from_seconds(4));
        assert!((secs(d) - 8.0).abs() < 1e-6, "{d:?}");
        let flat_two = curve(vec![pt(0.0, 2.0), pt(1.0, 2.0)]);
        let d = duration_for(&flat_two, Flicks::from_seconds(4));
        assert!((secs(d) - 2.0).abs() < 1e-6, "{d:?}");
    }

    #[test]
    fn pchip_stays_within_the_points_and_the_range() {
        let f = SpeedFn::new(&[
            pt(0.0, 1.0),
            pt(0.3, 8.0),
            pt(0.5, 0.2),
            pt(0.7, 8.0),
            pt(1.0, 1.0),
        ]);
        for i in 0..=1000 {
            let v = f.speed(i as f64 / 1000.0);
            assert!(
                (0.2 - 1e-9..=8.0 + 1e-9).contains(&v),
                "Überschwinger {v} bei {i}"
            );
        }
        // Werte außerhalb des Bereichs werden begrenzt
        let g = SpeedFn::new(&[pt(0.0, 50.0), pt(1.0, 0.001)]);
        assert_eq!((g.speed(0.0), g.speed(1.0)), (10.0, 0.1));
    }

    #[test]
    fn output_and_source_round_trip() {
        let map = curve(vec![
            pt(0.0, 1.0),
            pt(0.44, 4.1),
            pt(0.69, 0.25),
            pt(1.0, 1.0),
        ]);
        let duration = Flicks::from_seconds(5);
        for i in 1..50 {
            let local = Flicks(duration.0 * i / 50);
            let s = source_at(&map, Flicks::from_seconds(2), duration, local);
            let back = local_at(&map, Flicks::from_seconds(2), duration, s);
            assert!(
                (secs(back) - secs(local)).abs() < 1e-6,
                "{i}: {back:?} vs {local:?}"
            );
        }
    }

    #[test]
    fn hold_and_linear_modes() {
        let mut a = pt(0.0, 1.0);
        a.mode = CurveMode::Hold;
        let f = SpeedFn::new(&[a, pt(0.5, 4.0), pt(1.0, 4.0)]);
        assert!((f.speed(0.49) - 1.0).abs() < 1e-12);
        let mut l = pt(0.0, 1.0);
        l.mode = CurveMode::Linear;
        let g = SpeedFn::new(&[l, pt(1.0, 100.0)]);
        // 100 wird auf 10 begrenzt; Mitte in log10 zwischen 1 und 10
        assert!((g.speed(0.5) - 10f64.sqrt()).abs() < 1e-9);
    }

    /// Referenzwert für `src/editor/timemap.test.ts` (TS-Port muss dasselbe liefern).
    #[test]
    fn same_numbers_as_typescript() {
        let map = curve(vec![
            pt(0.0, 1.0),
            pt(0.44, 4.1),
            pt(0.69, 0.25),
            pt(1.0, 1.0),
        ]);
        let d = secs(duration_for(&map, Flicks::from_seconds(5)));
        println!("RUST_WAVE_DURATION = {d:.9}");
        assert!((d - WAVE_DURATION).abs() < 1e-6, "{d}");
    }

    const WAVE_DURATION: f64 = 7.387876698;

    #[test]
    fn stored_span_is_exact_and_rounding_only_stretches() {
        let points = vec![pt(0.0, 1.0), pt(0.5, 4.0), pt(1.0, 1.0)];
        let span = Flicks::from_seconds(4);
        let natural = duration_for(&curve(points.clone()), span);
        // auf ganze Bilder (30 fps) gerundet → kürzer; die Quellstrecke bleibt trotzdem exakt
        let frame = 705_600_000 / 30;
        let duration = Flicks(natural.0 / frame * frame);
        let map = TimeMap::Curve {
            points,
            base_preset_id: None,
            frame_blend: Default::default(),
            source_span: Some(span),
        };
        assert_eq!(source_span(&map, duration), span);
        let end = source_at(&map, Flicks::ZERO, duration, duration);
        assert!((end.0 - span.0).abs() <= 1, "{end:?}");
        // Tempo weicht um weniger als ein Bild / Länge ab
        let v = speed_at(&map, Flicks::ZERO, duration, Flicks::ZERO);
        assert!(
            (v - 1.0).abs() < (frame as f64 / duration.0 as f64) * 1.01,
            "{v}"
        );
    }

    #[test]
    fn reversed_clips_mirror_the_source_range() {
        let json = r#"{ "id": "c", "start": 0, "duration": 2822400000, "enabled": true,
            "effects": [], "markers": [], "mediaId": "m", "stream": "video",
            "sourceIn": 705600000, "timeMap": { "kind": "constant", "speed": 2 }, "reversed": true }"#;
        let clip: MediaClip = serde_json::from_str(json).unwrap();
        // 4 s Clip bei 2× = 8 s Quelle ab 1 s: rückwärts von 9 s (exklusiv) nach 1 s
        assert_eq!(
            clip_source_at(&clip, Flicks::ZERO),
            Flicks::from_seconds(9) - Flicks(1)
        );
        assert_eq!(
            clip_source_at(&clip, Flicks::from_seconds(1)),
            Flicks::from_seconds(7) - Flicks(1)
        );
        assert_eq!(
            clip_source_at(&clip, Flicks::from_seconds(4)),
            Flicks::from_seconds(1)
        );
        assert_eq!(clip_speed_at(&clip, Flicks::from_seconds(5)), 2.0);
    }

    #[test]
    fn freeze_holds_the_source_frame() {
        let map = TimeMap::Freeze;
        let at = Flicks::from_seconds(2);
        let d = Flicks::from_seconds(3);
        assert_eq!(source_at(&map, at, d, Flicks::from_seconds(1)), at);
        assert_eq!(source_span(&map, d), Flicks::ZERO);
        assert_eq!(speed_at(&map, at, d, at), 0.0);
        assert!(tempo_commands(&map, d, 10).is_empty());
    }

    #[test]
    fn tempo_commands_cover_the_source_span() {
        let map = curve(vec![pt(0.0, 1.0), pt(1.0, 1.0)]);
        let cmds = tempo_commands(&map, Flicks::from_seconds(3), 4);
        assert_eq!(cmds.len(), 4);
        assert!((cmds[3].0 - 3.0).abs() < 1e-6 && (cmds[3].1 - 1.0).abs() < 1e-9);
    }
}
