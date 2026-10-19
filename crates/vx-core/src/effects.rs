//! Effekt-Manifeste (`effects/<id>/manifest.json`): Parameter-Schema für UI, Validierung und
//! Standardwerte. Vorschau und Export lesen dieselben Dateien (Regel 6/7).

use crate::model::{Param, ParamValue, ProjectFile};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use ts_rs::TS;

include!(concat!(env!("OUT_DIR"), "/effects.rs"));

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct EffectManifest {
    pub id: String,
    pub version: u32,
    pub kind: EffectKind,
    pub label: Localized,
    pub params: Vec<ParamSpec>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "kebab-case")]
#[ts(export)]
pub enum EffectKind {
    /// Fester Bestandteil jedes Clips (Transform, Deckkraft, Lautstärke).
    Base,
    VideoEffect,
    AudioEffect,
    Transition,
    Generator,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Localized {
    pub de: String,
    pub en: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum ParamType {
    Number,
    Vec2,
    Bool,
    Color,
    Text,
}

/// Steuerelement im Inspector.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum ParamControl {
    /// Schieber + Zahlenfeld
    Slider,
    /// nur Zahlenfeld
    Field,
    /// Zahlenfeld + Drehrad (Winkel)
    Dial,
    /// zwei Zahlenfelder X/Y
    Vec2,
}

/// Ein Parameter. Grenzen und Schritt in Modell-Einheiten; die Anzeige multipliziert mit
/// `display_scale` (z. B. Deckkraft 0–1 → 0–100 %).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ParamSpec {
    pub name: String,
    pub label: Localized,
    #[serde(rename = "type")]
    pub kind: ParamType,
    pub default: ParamValue,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub min: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub max: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub step: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub display_scale: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub unit: Option<String>,
    /// Slider: Füllung beginnt hier (z. B. 0 dB) statt am linken Ende.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub origin: Option<f64>,
    /// Slider: Rastpunkte (Modell-Einheiten).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub detents: Option<Vec<f64>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub control: Option<ParamControl>,
    pub keyframable: bool,
}

#[derive(Debug, thiserror::Error)]
pub enum ManifestError {
    #[error("Manifest {0}: kein gültiges JSON: {1}")]
    Json(String, serde_json::Error),
    #[error("Manifest {0}: {1}")]
    Invalid(String, String),
}

/// Alle eingebauten Manifeste, geprüft.
pub fn builtin_manifests() -> Result<Vec<EffectManifest>, ManifestError> {
    BUILTIN_MANIFESTS
        .iter()
        .map(|(dir, json)| {
            let m: EffectManifest =
                serde_json::from_str(json).map_err(|e| ManifestError::Json((*dir).into(), e))?;
            if m.id != *dir {
                return Err(ManifestError::Invalid(
                    (*dir).into(),
                    format!("id \"{}\" passt nicht zum Ordnernamen", m.id),
                ));
            }
            check_manifest(&m).map_err(|e| ManifestError::Invalid((*dir).into(), e))?;
            Ok(m)
        })
        .collect()
}

fn type_matches(kind: ParamType, v: &ParamValue) -> bool {
    matches!(
        (kind, v),
        (ParamType::Number, ParamValue::Number(_))
            | (ParamType::Vec2, ParamValue::Vec2(_))
            | (ParamType::Bool, ParamValue::Bool(_))
            | (ParamType::Color, ParamValue::Color(_))
            | (ParamType::Text, ParamValue::Text(_))
    )
}

/// Innere Stimmigkeit: eindeutige Namen, Standard passt zu Typ und Grenzen.
pub fn check_manifest(m: &EffectManifest) -> Result<(), String> {
    let mut names = BTreeSet::new();
    for p in &m.params {
        if !names.insert(&p.name) {
            return Err(format!("Parameter \"{}\" doppelt", p.name));
        }
        if !type_matches(p.kind, &p.default) {
            return Err(format!("Standard von \"{}\" passt nicht zum Typ", p.name));
        }
        let within = |x: f64| p.min.is_none_or(|lo| x >= lo) && p.max.is_none_or(|hi| x <= hi);
        let in_range = match &p.default {
            ParamValue::Number(x) => within(*x),
            ParamValue::Vec2(v) => v.iter().all(|x| within(*x)),
            _ => true,
        };
        if !in_range {
            return Err(format!(
                "Standard von \"{}\" liegt außerhalb der Grenzen",
                p.name
            ));
        }
    }
    Ok(())
}

/// Standardwerte eines Effekts als Parameter (statisch, ohne Keyframes).
pub fn default_params(m: &EffectManifest) -> BTreeMap<String, Param> {
    m.params
        .iter()
        .map(|p| {
            (
                p.name.clone(),
                Param {
                    value: p.default.clone(),
                    keyframes: None,
                },
            )
        })
        .collect()
}

/// Effekt-Migration beim Laden: Instanzen mit älterer `effect_version` bekommen die Parameter, die
/// neuere Manifest-Versionen hinzugefügt haben (mit ihrem Standardwert). Unbekannte Effekte bleiben
/// unangetastet. So braucht ein neuer Parameter kein neues Projektschema.
pub fn upgrade_effects(project: &mut ProjectFile) {
    let Ok(manifests) = builtin_manifests() else {
        return;
    };
    for seq in project.sequences.values_mut() {
        for track in &mut seq.tracks {
            for clip in &mut track.clips {
                for effect in &mut clip.base_mut().effects {
                    let Some(m) = manifests.iter().find(|m| m.id == effect.effect_id) else {
                        continue;
                    };
                    if effect.effect_version >= m.version {
                        continue;
                    }
                    for (name, param) in default_params(m) {
                        effect.params.entry(name).or_insert(param);
                    }
                    effect.effect_version = m.version;
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn all_builtin_manifests_are_valid() {
        let all = builtin_manifests().unwrap();
        let ids: Vec<&str> = all.iter().map(|m| m.id.as_str()).collect();
        assert_eq!(ids, ["core.opacity", "core.transform", "core.volume"]);
    }

    #[test]
    fn upgrade_adds_new_parameters_with_defaults() {
        // Ältere Datei (Transform noch Version 1 ohne scaleY/uniformScale/flip): Laden hebt sie an.
        let project =
            crate::migrate::load_project(include_str!("../fixtures/example-project-v2.json"))
                .unwrap();
        let seq = project.sequences.values().next().unwrap();
        let tf = seq.tracks[0].clips[0]
            .base()
            .effects
            .iter()
            .find(|e| e.effect_id == "core.transform")
            .unwrap();
        assert_eq!(tf.effect_version, 3);
        assert_eq!(tf.params["cropLeft"].value, ParamValue::Number(0.0));
        let vol = seq
            .tracks
            .iter()
            .flat_map(|t| &t.clips)
            .flat_map(|c| &c.base().effects)
            .find(|e| e.effect_id == "core.volume")
            .unwrap();
        assert_eq!(
            (vol.effect_version, vol.params["fadeIn"].value.clone()),
            (3, ParamValue::Number(0.0))
        );
        assert_eq!(vol.params["keepPitch"].value, ParamValue::Bool(true));
        assert_eq!(tf.params["uniformScale"].value, ParamValue::Bool(true));
        assert_eq!(tf.params["flipX"].value, ParamValue::Bool(false));
        assert_eq!(tf.params["scaleY"].value, ParamValue::Number(1.0));
    }

    #[test]
    fn rejects_inconsistent_manifests() {
        let base = builtin_manifests().unwrap().remove(0); // core.opacity
        let mut m = base.clone();
        m.params[0].default = ParamValue::Bool(true);
        assert!(check_manifest(&m).is_err());
        let mut m = base.clone();
        m.params[0].default = ParamValue::Number(7.0); // Deckkraft höchstens 1
        assert!(check_manifest(&m).is_err());
        let mut m = base;
        m.params.push(m.params[0].clone());
        assert!(check_manifest(&m).is_err());
    }

    #[test]
    fn example_project_uses_the_manifest_parameters_and_versions() {
        let project: crate::model::ProjectFile =
            serde_json::from_str(include_str!("../fixtures/example-project.json")).unwrap();
        let manifests = builtin_manifests().unwrap();
        for seq in project.sequences.values() {
            for clip in seq.tracks.iter().flat_map(|t| &t.clips) {
                for e in &clip.base().effects {
                    let m = manifests.iter().find(|m| m.id == e.effect_id).unwrap();
                    assert_eq!(e.effect_version, m.version);
                    let names: Vec<&String> = e.params.keys().collect();
                    let defaults = default_params(m);
                    let expected: Vec<&String> = defaults.keys().collect();
                    assert_eq!(names, expected, "{}", e.effect_id);
                }
            }
        }
    }
}
