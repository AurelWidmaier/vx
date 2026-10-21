//! Animationen (Ein / Aus / Kombi) – EINE Rechnung für Vorschau (WASM) und Export (nativ).
//!
//! Vorlagen: `presets/animations/animate.json` (aus Animate.css, MIT, umgerechnet mit
//! `scripts/convert-animate-css.mjs`). Eine Vorlage hat Keyframes über den Fortschritt 0 … 1 mit
//! Deckkraft und Transform (Verschiebung in Anteilen der Ebene bzw. in Referenz-Pixeln einer
//! 1080 px hohen Fläche, Größe X/Y, Drehung im Uhrzeigersinn) und einen Drehpunkt. Deckkraft und
//! Transform sind getrennte Spuren wie in CSS: eine Spur interpoliert nur zwischen Keyframes, die
//! sie angeben; fehlt 0 % bzw. 100 %, gilt der Ruhewert.
//!
//! Am Clip: Effekt `core.animation` (Vorlage + Dauer je Ein/Aus/Kombi). Ein läuft ab Clipanfang,
//! Aus endet am Clipende, Kombi wiederholt sich über den ganzen Clip. Die Werte wirken auf den
//! Clip-Transform obendrauf (`resolve`), die eigenen Keyframes des Clips bleiben unberührt.

use crate::model::{EffectInstance, ParamValue};
use serde::{Deserialize, Serialize};
use std::sync::OnceLock;
use ts_rs::TS;

pub const ANIMATION_EFFECT: &str = "core.animation";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum AnimationKind {
    In,
    Out,
    Combo,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct AnimTransform {
    /// Verschiebung in Anteilen der Ebenengröße (CSS-Prozent).
    #[serde(rename = "move")]
    #[ts(rename = "move")]
    pub offset: [f64; 2],
    /// Verschiebung in Referenz-Pixeln (`pixelReference` hohe Fläche).
    pub move_px: [f64; 2],
    pub scale: [f64; 2],
    /// Grad im Uhrzeigersinn.
    pub rotate: f64,
}

impl AnimTransform {
    pub const IDENTITY: AnimTransform = AnimTransform {
        offset: [0.0, 0.0],
        move_px: [0.0, 0.0],
        scale: [1.0, 1.0],
        rotate: 0.0,
    };
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct AnimKeyframe {
    /// Fortschritt 0 … 1.
    pub t: f64,
    /// Kurve ab diesem Keyframe (CSS cubic-bezier).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub ease: Option<[f64; 4]>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub opacity: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub transform: Option<AnimTransform>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct AnimationPreset {
    pub id: String,
    pub kind: AnimationKind,
    /// Vorgeschlagene Dauer (Sekunden).
    pub duration: f64,
    /// Drehpunkt in Anteilen der Ebene (0,0 = oben links).
    pub origin: [f64; 2],
    /// Standard-Kurve der Vorlage (sonst CSS `ease`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub ease: Option<[f64; 4]>,
    pub keyframes: Vec<AnimKeyframe>,
    pub group: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PresetFile {
    pixel_reference: f64,
    presets: Vec<AnimationPreset>,
}

/// CSS `ease`.
const CSS_EASE: [f64; 4] = [0.25, 0.1, 0.25, 1.0];

fn file() -> &'static PresetFile {
    static FILE: OnceLock<PresetFile> = OnceLock::new();
    FILE.get_or_init(|| {
        serde_json::from_str(include_str!("../../../presets/animations/animate.json")).unwrap_or(
            PresetFile {
                pixel_reference: 1080.0,
                presets: Vec::new(),
            },
        )
    })
}

pub fn presets() -> &'static [AnimationPreset] {
    &file().presets
}

pub fn preset(id: &str) -> Option<&'static AnimationPreset> {
    presets().iter().find(|p| p.id == id)
}

/// Höhe der Referenzfläche für `move_px` (Pixel).
pub fn pixel_reference() -> f64 {
    file().pixel_reference
}

/// Zustand einer Animation zu einem Zeitpunkt.
#[derive(Debug, Clone, PartialEq)]
pub struct Pose {
    pub transform: AnimTransform,
    pub opacity: f64,
    pub origin: [f64; 2],
}

impl Pose {
    pub const REST: Pose = Pose {
        transform: AnimTransform::IDENTITY,
        opacity: 1.0,
        origin: [0.5, 0.5],
    };
}

fn lerp(a: f64, b: f64, u: f64) -> f64 {
    a + (b - a) * u
}

/// Spur (Werte an Keyframes, die sie angeben) bei Fortschritt `p` auswerten.
fn track<T: Clone>(
    preset: &AnimationPreset,
    p: f64,
    rest: T,
    get: impl Fn(&AnimKeyframe) -> Option<T>,
    mix: impl Fn(&T, &T, f64) -> T,
) -> T {
    let default_ease = preset.ease.unwrap_or(CSS_EASE);
    let mut points: Vec<(f64, T, [f64; 4])> = preset
        .keyframes
        .iter()
        .filter_map(|k| get(k).map(|v| (k.t, v, k.ease.unwrap_or(default_ease))))
        .collect();
    if points.first().is_none_or(|(t, _, _)| *t > 0.0) {
        // Kurve des 0-%-Blocks gilt auch, wenn er die Eigenschaft selbst nicht angibt.
        let ease = preset
            .keyframes
            .iter()
            .find(|k| k.t == 0.0)
            .and_then(|k| k.ease)
            .unwrap_or(default_ease);
        points.insert(0, (0.0, rest.clone(), ease));
    }
    if points.last().is_none_or(|(t, _, _)| *t < 1.0) {
        points.push((1.0, rest, default_ease));
    }
    let p = p.clamp(0.0, 1.0);
    let i = points
        .iter()
        .rposition(|(t, _, _)| *t <= p)
        .unwrap_or(0)
        .min(points.len() - 2);
    let (t0, v0, e) = &points[i];
    let (t1, v1, _) = &points[i + 1];
    let u = if t1 > t0 { (p - t0) / (t1 - t0) } else { 1.0 };
    mix(
        v0,
        v1,
        crate::resolve::cubic_bezier(e[0], e[1], e[2], e[3], u.clamp(0.0, 1.0)),
    )
}

/// Pose einer Vorlage bei Fortschritt `p` (0 … 1).
pub fn pose(preset: &AnimationPreset, p: f64) -> Pose {
    let opacity = track(preset, p, 1.0, |k| k.opacity, |a, b, u| lerp(*a, *b, u));
    let transform = track(
        preset,
        p,
        AnimTransform::IDENTITY,
        |k| k.transform.clone(),
        |a, b, u| AnimTransform {
            offset: [
                lerp(a.offset[0], b.offset[0], u),
                lerp(a.offset[1], b.offset[1], u),
            ],
            move_px: [
                lerp(a.move_px[0], b.move_px[0], u),
                lerp(a.move_px[1], b.move_px[1], u),
            ],
            scale: [
                lerp(a.scale[0], b.scale[0], u),
                lerp(a.scale[1], b.scale[1], u),
            ],
            rotate: lerp(a.rotate, b.rotate, u),
        },
    );
    Pose {
        transform,
        opacity,
        origin: preset.origin,
    }
}

/// Was die Animationen eines Clips zur Zeit `local` (Sekunden ab Clipanfang) bewirken – je aktiver
/// Animation eine Pose (Ein, Aus, Kombi).
pub fn clip_poses(effects: &[EffectInstance], local: f64, clip_seconds: f64) -> Vec<Pose> {
    let Some(e) = effects
        .iter()
        .find(|e| e.effect_id == ANIMATION_EFFECT && e.enabled)
    else {
        return Vec::new();
    };
    let text = |name: &str| match e.params.get(name).map(|p| &p.value) {
        Some(ParamValue::Text(t)) if !t.is_empty() => preset(t),
        _ => None,
    };
    let secs = |name: &str| match e.params.get(name).map(|p| &p.value) {
        Some(ParamValue::Number(n)) if *n > 0.0 => n.min(clip_seconds.max(0.0)),
        _ => 0.0,
    };
    let mut out = Vec::new();
    if let Some(p) = text("in") {
        let d = secs("inDuration");
        if d > 0.0 && local < d {
            out.push(pose(p, local / d));
        }
    }
    if let Some(p) = text("out") {
        let d = secs("outDuration");
        let start = clip_seconds - d;
        if d > 0.0 && local >= start {
            out.push(pose(p, (local - start) / d));
        }
    }
    if let Some(p) = text("combo") {
        let d = secs("comboDuration");
        if d > 0.0 {
            out.push(pose(p, (local / d).fract()));
        }
    }
    out
}

/// Pose auf einen Clip-Transform anwenden. `box_size` = Größe der Ebene (Sequenz-Pixel, nach der
/// Skalierung), `seq_height` für die Referenz-Pixel. Der Drehpunkt wird über eine Verschiebung
/// nachgebildet: um o drehen/skalieren = um die Mitte und dann um o − M·o verschieben.
pub fn apply(
    pose: &Pose,
    position: &mut [f64; 2],
    scale: &mut [f64; 2],
    rotation: &mut f64,
    opacity: &mut f64,
    box_size: [f64; 2],
    seq_height: f64,
) {
    let t = &pose.transform;
    let k = seq_height / pixel_reference();
    let base = rotation.to_radians();
    let (bs, bc) = base.sin_cos();
    // Verschiebung der Animation gilt in Ebenen-Richtung (wie CSS am gedrehten Element).
    let local = [
        t.offset[0] * box_size[0] + t.move_px[0] * k,
        t.offset[1] * box_size[1] + t.move_px[1] * k,
    ];
    // Drehpunkt relativ zur Mitte (Ebenen-Pixel), Matrix der Animation M = R · S
    let o = [
        (pose.origin[0] - 0.5) * box_size[0],
        (pose.origin[1] - 0.5) * box_size[1],
    ];
    let r = t.rotate.to_radians();
    let (rs, rc) = r.sin_cos();
    let mo = [
        rc * t.scale[0] * o[0] - rs * t.scale[1] * o[1],
        rs * t.scale[0] * o[0] + rc * t.scale[1] * o[1],
    ];
    let d = [local[0] + o[0] - mo[0], local[1] + o[1] - mo[1]];
    position[0] += bc * d[0] - bs * d[1];
    position[1] += bs * d[0] + bc * d[1];
    scale[0] *= t.scale[0];
    scale[1] *= t.scale[1];
    *rotation += t.rotate;
    *opacity *= pose.opacity.clamp(0.0, 1.0);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn effect(params: serde_json::Value) -> Vec<EffectInstance> {
        serde_json::from_value(serde_json::json!([{
            "id": "a", "effectId": ANIMATION_EFFECT, "effectVersion": 1, "enabled": true,
            "params": params
        }]))
        .unwrap()
    }

    #[test]
    fn presets_load_and_cover_all_kinds() {
        assert!(presets().len() > 80);
        for kind in [AnimationKind::In, AnimationKind::Out, AnimationKind::Combo] {
            assert!(presets().iter().any(|p| p.kind == kind));
        }
        // Eingänge enden in Ruhe, Ausgänge beginnen in Ruhe
        for p in presets() {
            let end = if p.kind == AnimationKind::In {
                1.0
            } else {
                0.0
            };
            let rest = pose(p, end);
            assert!((rest.opacity - 1.0).abs() < 1e-6, "{}", p.id);
            assert!(rest.transform.scale[0] > 0.99, "{}", p.id);
        }
    }

    #[test]
    fn fade_in_left_moves_one_layer_width_and_fades() {
        let p = preset("fadeInLeft").unwrap();
        let start = pose(p, 0.0);
        assert_eq!(start.opacity, 0.0);
        assert_eq!(start.transform.offset, [-1.0, 0.0]);
        let mid = pose(p, 0.5);
        assert!(mid.opacity > 0.5, "ease: nach der Hälfte schon über 50 %");
        let mut pos = [100.0, 0.0];
        let mut scale = [1.0, 1.0];
        let (mut rot, mut op) = (0.0, 1.0);
        apply(
            &start,
            &mut pos,
            &mut scale,
            &mut rot,
            &mut op,
            [400.0, 300.0],
            1080.0,
        );
        assert_eq!((pos, op), ([-300.0, 0.0], 0.0));
    }

    #[test]
    fn rotation_about_a_corner_keeps_that_corner_in_place() {
        // rotateInDownLeft: −45° um unten links
        let p = preset("rotateInDownLeft").unwrap();
        let start = pose(p, 0.0);
        assert_eq!(start.origin, [0.0, 1.0]);
        let mut pos = [0.0, 0.0];
        let mut scale = [1.0, 1.0];
        let (mut rot, mut op) = (0.0, 1.0);
        apply(
            &start,
            &mut pos,
            &mut scale,
            &mut rot,
            &mut op,
            [200.0, 100.0],
            1080.0,
        );
        // Ecke unten links (-100, 50) nach Drehung um die neue Mitte wieder bei (-100, 50)
        let a = rot.to_radians();
        let corner = [
            pos[0] + a.cos() * -100.0 - a.sin() * 50.0,
            pos[1] + a.sin() * -100.0 + a.cos() * 50.0,
        ];
        assert!(
            (corner[0] + 100.0).abs() < 1e-9 && (corner[1] - 50.0).abs() < 1e-9,
            "{corner:?}"
        );
    }

    #[test]
    fn clip_poses_follow_in_out_and_loop() {
        let fx = effect(serde_json::json!({
            "in": { "value": "fadeIn" }, "inDuration": { "value": 0.5 },
            "out": { "value": "fadeOut" }, "outDuration": { "value": 1.0 },
            "combo": { "value": "pulse" }, "comboDuration": { "value": 2.0 }
        }));
        // Anfang: Ein + Kombi
        assert_eq!(clip_poses(&fx, 0.0, 10.0).len(), 2);
        assert_eq!(clip_poses(&fx, 0.0, 10.0)[0].opacity, 0.0);
        // Mitte: nur Kombi
        assert_eq!(clip_poses(&fx, 5.0, 10.0).len(), 1);
        // Ende: Aus bei 100 % → unsichtbar
        let end = clip_poses(&fx, 9.999, 10.0);
        assert!(end[0].opacity < 0.01);
        // Kombi wiederholt sich: 1 s und 3 s gleich
        assert_eq!(
            clip_poses(&fx, 3.0, 10.0)[0],
            clip_poses(&fx, 1.0, 10.0).last().unwrap().clone()
        );
    }
}
