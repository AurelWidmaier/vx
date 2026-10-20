//! Pegel eines Tonclips – EINE Regel für Wiedergabe (WASM) und Export: Lautstärke (dB, keyframefähig,
//! in Quellzeit ausgewertet) mal Ein-/Ausblenden (Sekunden ab Clipanfang bzw. bis Clipende).

use crate::model::{MediaClip, ParamValue};
use crate::resolve::evaluate;
use crate::time::{FLICKS_PER_SECOND, Flicks};
use crate::timemap::Mapper;
use std::f64::consts::FRAC_PI_2;

/// Blendenkurve (gleichmäßige Leistung: Sinus): klingt natürlicher als eine lineare Rampe, die am
/// Anfang zu lange leise bleibt. `local`/`duration`/Blenden in Sekunden.
pub fn fade_gain(local: f64, duration: f64, fade_in: f64, fade_out: f64) -> f64 {
    let mut g = 1.0;
    if fade_in > 0.0 && local < fade_in {
        g *= (FRAC_PI_2 * (local / fade_in).clamp(0.0, 1.0)).sin();
    }
    if fade_out > 0.0 && local > duration - fade_out {
        g *= (FRAC_PI_2 * ((duration - local) / fade_out).clamp(0.0, 1.0)).sin();
    }
    g
}

fn static_number(clip: &MediaClip, name: &str) -> f64 {
    clip.base
        .effects
        .iter()
        .find(|e| e.effect_id == "core.volume" && e.enabled)
        .and_then(|e| e.params.get(name))
        .map(|p| match p.value {
            ParamValue::Number(n) => n,
            _ => 0.0,
        })
        .unwrap_or(0.0)
}

/// Unter diesem Messwert gilt ein Clip als (noch) nicht gemessen (`measuredLufs` Standard −99).
pub const UNMEASURED_LUFS: f64 = -90.0;
/// Höchstens so viel verstärkt bzw. abgesenkt das Angleichen.
pub const MAX_NORMALIZE_DB: f64 = 24.0;
/// Obergrenze für den True Peak nach dem Angleichen (wie gängige Plattform-Vorgaben).
pub const TRUE_PEAK_CEILING_DB: f64 = -1.0;

/// Lautheit angleichen (EBU R128): Verstärkung in dB, mit der der gemessene Bereich `target` LUFS
/// erreicht – höchstens ±24 dB und nie so viel, dass der True Peak über −1 dBTP steigt (wir
/// begrenzen nicht, wir übersteuern nur nicht). Ungemessen: 0 dB.
pub fn normalize_gain_db(measured_lufs: f64, measured_peak: f64, target: f64) -> f64 {
    if measured_lufs <= UNMEASURED_LUFS {
        return 0.0;
    }
    let gain = (target - measured_lufs).clamp(-MAX_NORMALIZE_DB, MAX_NORMALIZE_DB);
    gain.min(TRUE_PEAK_CEILING_DB - measured_peak)
}

/// Angleichung des Clips in dB (0, wenn aus oder ungemessen).
pub fn clip_normalize_db(clip: &MediaClip) -> f64 {
    let Some(vol) = clip
        .base
        .effects
        .iter()
        .find(|e| e.effect_id == "core.volume" && e.enabled)
    else {
        return 0.0;
    };
    if vol.params.get("normalize").map(|p| &p.value) != Some(&ParamValue::Bool(true)) {
        return 0.0;
    }
    let target = match vol.params.get("targetLufs").map(|p| &p.value) {
        Some(ParamValue::Number(n)) => *n,
        _ => -14.0,
    };
    normalize_gain_db(
        static_number(clip, "measuredLufs"),
        static_number(clip, "measuredPeak"),
        target,
    )
}

/// „Tonhöhe beibehalten“ bei geändertem Tempo (Standard an, wie in Profi-Programmen).
pub fn keep_pitch(clip: &MediaClip) -> bool {
    clip.base
        .effects
        .iter()
        .find(|e| e.effect_id == "core.volume")
        .and_then(|e| e.params.get("keepPitch"))
        .is_none_or(|p| p.value != ParamValue::Bool(false))
}

/// Linearer Pegel (Faktor) zur Clip-lokalen Zeit `local` (Flicks ab Clipanfang, Sequenzzeit).
pub fn clip_gain(clip: &MediaClip, local: Flicks) -> f64 {
    let mapper = Mapper::for_clip(clip);
    clip_gain_with(clip, &mapper, local)
}

/// Wie `clip_gain`, mit vorbereiteter Zeitabbildung (Schleifen über viele Zeitpunkte).
pub fn clip_gain_with(clip: &MediaClip, mapper: &Mapper, local: Flicks) -> f64 {
    let source_time = mapper.source_at(local);
    let db = clip
        .base
        .effects
        .iter()
        .find(|e| e.effect_id == "core.volume" && e.enabled)
        .and_then(|e| e.params.get("gainDb"))
        .map(|p| evaluate(p, source_time))
        .and_then(|v| match v {
            ParamValue::Number(n) => Some(n),
            _ => None,
        })
        .unwrap_or(0.0);
    let secs = |f: Flicks| f.0 as f64 / FLICKS_PER_SECOND as f64;
    10f64.powf((db + clip_normalize_db(clip)) / 20.0)
        * fade_gain(
            secs(local),
            secs(clip.base.duration),
            static_number(clip, "fadeIn"),
            static_number(clip, "fadeOut"),
        )
}

/// Pegelkurve ab `from` in Schritten von `step` (für die Wiedergabe: `setValueCurveAtTime`).
pub fn clip_gain_curve(clip: &MediaClip, from: Flicks, step: Flicks, count: usize) -> Vec<f32> {
    let mapper = Mapper::for_clip(clip);
    (0..count)
        .map(|i| clip_gain_with(clip, &mapper, from + Flicks(step.0 * i as i64)) as f32)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vol_off(clip: &mut MediaClip) {
        let vol = clip
            .base
            .effects
            .iter_mut()
            .find(|e| e.effect_id == "core.volume")
            .unwrap();
        vol.params.insert(
            "normalize".into(),
            crate::model::Param {
                value: ParamValue::Bool(false),
                keyframes: None,
            },
        );
    }

    #[test]
    fn fades_follow_an_equal_power_curve() {
        assert_eq!(fade_gain(0.0, 10.0, 2.0, 0.0), 0.0);
        assert!((fade_gain(1.0, 10.0, 2.0, 0.0) - (FRAC_PI_2 / 2.0).sin()).abs() < 1e-12);
        assert_eq!(fade_gain(5.0, 10.0, 2.0, 2.0), 1.0);
        assert_eq!(fade_gain(10.0, 10.0, 0.0, 2.0), 0.0);
        // Blenden länger als der Clip überlagern sich (beide wirken), nie > 1
        assert!(fade_gain(1.0, 2.0, 5.0, 5.0) < 0.5);
    }

    #[test]
    fn normalizing_reaches_the_target_without_clipping() {
        // −23 LUFS, Spitze −10 dBTP → +9 dB auf −14 LUFS
        assert_eq!(normalize_gain_db(-23.0, -10.0, -14.0), 9.0);
        // Spitze −3 dBTP: höchstens +2 dB (sonst über −1 dBTP)
        assert_eq!(normalize_gain_db(-23.0, -3.0, -14.0), 2.0);
        // zu laut: absenken, Spitze egal
        assert_eq!(normalize_gain_db(-8.0, 0.5, -14.0), -6.0);
        // fast Stille: höchstens +24 dB; ungemessen: nichts
        assert_eq!(normalize_gain_db(-60.0, -50.0, -14.0), 24.0);
        assert_eq!(normalize_gain_db(-99.0, -99.0, -14.0), 0.0);
    }

    #[test]
    fn clip_gain_combines_keyframed_volume_and_fades() {
        let project: crate::model::ProjectFile =
            serde_json::from_str(include_str!("../fixtures/example-project.json")).unwrap();
        let seq = project.sequences.values().next().unwrap();
        let mut clip = seq
            .tracks
            .iter()
            .flat_map(|t| &t.clips)
            .find_map(|c| match c {
                crate::model::Clip::Media(m) if m.stream == crate::model::StreamKind::Audio => {
                    Some(m.clone())
                }
                _ => None,
            })
            .unwrap();
        assert!((clip_gain(&clip, Flicks::from_seconds(1)) - 1.0).abs() < 1e-9);
        let vol = clip
            .base
            .effects
            .iter_mut()
            .find(|e| e.effect_id == "core.volume")
            .unwrap();
        vol.params.get_mut("gainDb").unwrap().value = ParamValue::Number(-6.0);
        vol.params.get_mut("fadeIn").unwrap().value = ParamValue::Number(2.0);
        let half = 10f64.powf(-6.0 / 20.0);
        assert!((clip_gain(&clip, Flicks::from_seconds(3)) - half).abs() < 1e-9);
        // Angleichen addiert sich in dB zur Lautstärke
        let vol = clip
            .base
            .effects
            .iter_mut()
            .find(|e| e.effect_id == "core.volume")
            .unwrap();
        for (name, value) in [
            ("normalize", ParamValue::Bool(true)),
            ("targetLufs", ParamValue::Number(-14.0)),
            ("measuredLufs", ParamValue::Number(-20.0)),
            ("measuredPeak", ParamValue::Number(-12.0)),
        ] {
            vol.params.insert(
                name.into(),
                crate::model::Param {
                    value,
                    keyframes: None,
                },
            );
        }
        let plus = 10f64.powf((-6.0 + 6.0) / 20.0);
        assert!((clip_gain(&clip, Flicks::from_seconds(3)) - plus).abs() < 1e-9);
        vol_off(&mut clip);
        assert_eq!(clip_gain(&clip, Flicks::ZERO), 0.0);
        let curve = clip_gain_curve(&clip, Flicks::ZERO, Flicks::from_seconds(1), 3);
        assert_eq!(curve.len(), 3);
        assert!(curve[0] < curve[1] && curve[1] < curve[2]);
    }
}
