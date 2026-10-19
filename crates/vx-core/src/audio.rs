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
    let mapper = Mapper::new(&clip.time_map, clip.source_in, clip.base.duration);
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
    10f64.powf(db / 20.0)
        * fade_gain(
            secs(local),
            secs(clip.base.duration),
            static_number(clip, "fadeIn"),
            static_number(clip, "fadeOut"),
        )
}

/// Pegelkurve ab `from` in Schritten von `step` (für die Wiedergabe: `setValueCurveAtTime`).
pub fn clip_gain_curve(clip: &MediaClip, from: Flicks, step: Flicks, count: usize) -> Vec<f32> {
    let mapper = Mapper::new(&clip.time_map, clip.source_in, clip.base.duration);
    (0..count)
        .map(|i| clip_gain_with(clip, &mapper, from + Flicks(step.0 * i as i64)) as f32)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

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
        assert_eq!(clip_gain(&clip, Flicks::ZERO), 0.0);
        let curve = clip_gain_curve(&clip, Flicks::ZERO, Flicks::from_seconds(1), 3);
        assert_eq!(curve.len(), 3);
        assert!(curve[0] < curve[1] && curve[1] < curve[2]);
    }
}
