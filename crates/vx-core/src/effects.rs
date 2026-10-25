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
    /// Video-Effekte: WGSL-Datei im Effekt-Ordner (siehe `shaders/README.md`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub shader: Option<String>,
    /// Fragment-Einstiegspunkte der Pässe in Reihenfolge (Standard: `["fs_effect"]`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub passes: Option<Vec<String>>,
    /// Feste Stelle in der Effekt-Kette (kleiner = früher), unabhängig davon, wann der Effekt am
    /// Clip angelegt wurde: Grundkorrektur 10, Farbräder 20, Kurven 30, HSL 40, LUT 50.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub order: Option<u32>,
    /// Text-Parameter, der eine Datei aus der App-Bibliothek benennt (LUT); der Renderer bindet sie
    /// als Textur (`lut`). Ohne Wert wirkt der Effekt nicht.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub resource: Option<String>,
    /// Übergänge (gl-transitions): Lage der Werte im Uniform-Puffer des fertigen Shaders.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub uniform_layout: Option<UniformLayout>,
    /// Herkunft (Autor, Lizenz) übernommener Inhalte.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub source: Option<ContentSource>,
    /// Gruppe im Effekt-Browser (Schlüssel, z. B. „retro“; Text über i18n).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub category: Option<String>,
    /// Wirkt schon mit Standardwerten (Bildeffekte); sonst gilt „alles Standard = neutral“.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[ts(as = "Option<bool>", optional)]
    pub defaults_active: bool,
}

/// Uniform-Puffer eines fertigen Shaders: Felder mit Typ (GLSL-Name) und Byte-Offset.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct UniformLayout {
    pub fields: Vec<UniformField>,
    /// Puffergröße in Bytes.
    pub size: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct UniformField {
    pub name: String,
    /// `float`, `int`, `bool`, `vec2`, `vec3`, `vec4`, `ivec2`
    #[serde(rename = "type")]
    #[ts(rename = "type")]
    pub kind: String,
    pub offset: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ContentSource {
    pub name: String,
    pub author: String,
    pub license: String,
    pub url: String,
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
    /// Bewegungsvorlagen (Ein/Aus/Kombi): wirken auf Transform und Deckkraft, kein Shader.
    Animation,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Localized {
    pub de: String,
    pub en: String,
}

/// Ein Eintrag einer Auswahl (`ParamSpec::options`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ParamOption {
    pub value: String,
    pub label: Localized,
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
    /// Punktliste (Tonkurve), nicht keyframefähig.
    Points,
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
    /// Abschnitt im Inspector (z. B. „Helligkeit“); aufeinanderfolgende Parameter gleicher Gruppe.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub group: Option<Localized>,
    /// Auswahl (nur `text`): erlaubte Werte; im Shader steht der Index der Auswahl.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub options: Option<Vec<ParamOption>>,
    /// Schieber-Spur mit Farbverlauf (Name eines Design-Tokens-Satzes, z. B. „temperature“).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub track: Option<String>,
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
            | (ParamType::Points, ParamValue::Points(_))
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
        if let Some(options) = &p.options {
            let ok =
                matches!(&p.default, ParamValue::Text(t) if options.iter().any(|o| &o.value == t));
            if p.kind != ParamType::Text || !ok {
                return Err(format!(
                    "Auswahl \"{}\": Standard fehlt in den Optionen",
                    p.name
                ));
            }
        }
    }
    Ok(())
}

/// Alle eingebauten Manifeste, einmal geladen (Rendern fragt bei jedem Bild).
pub fn manifests() -> &'static [EffectManifest] {
    static CACHE: std::sync::OnceLock<Vec<EffectManifest>> = std::sync::OnceLock::new();
    CACHE.get_or_init(|| builtin_manifests().unwrap_or_default())
}

pub fn manifest(id: &str) -> Option<&'static EffectManifest> {
    manifests().iter().find(|m| m.id == id)
}

/// WGSL eines Video-Effekts (Datei laut Manifest).
pub fn shader_source(id: &str) -> Option<&'static str> {
    let file = manifest(id)?.shader.as_deref()?;
    BUILTIN_SHADERS
        .iter()
        .find(|(dir, name, _)| *dir == id && *name == file)
        .map(|(_, _, code)| *code)
}

/// Fragment-Einstiegspunkte der Pässe eines Effekts.
pub fn shader_passes(id: &str) -> Vec<String> {
    manifest(id)
        .and_then(|m| m.passes.clone())
        .unwrap_or_else(|| vec!["fs_effect".into()])
}

/// Höchstens so viele Werte (f32) hat ein Effekt im Shader (`array<vec4f, 256>`, 4 KB).
pub const MAX_UNIFORMS: usize = 1024;

/// Parameterwerte in Manifest-Reihenfolge für den Shader: Zahl/Schalter = 1 Wert, vec2 = 2,
/// Farbe = 4, Punktliste = `curves::CURVE_SAMPLES` abgetastete Werte, Text entfällt. `values`
/// liefert den (ausgewerteten) Wert je Name.
/// Grade-Ebenen (`core.grade`) bekommen dahinter abgeleitete Werte (`grade::pack`).
pub fn pack_uniforms(
    m: &EffectManifest,
    value: impl Fn(&str) -> Option<ParamValue> + Copy,
) -> Vec<f32> {
    if m.id == crate::grade::GRADE_EFFECT {
        crate::grade::pack(m, value)
    } else {
        pack_params(m, value)
    }
}

/// Nur die Parameter in Manifest-Reihenfolge (ohne abgeleitete Werte).
pub fn pack_params(m: &EffectManifest, value: impl Fn(&str) -> Option<ParamValue>) -> Vec<f32> {
    let mut out = Vec::new();
    for p in &m.params {
        pack_value(
            p,
            value(&p.name).unwrap_or_else(|| p.default.clone()),
            &mut out,
        );
    }
    out.truncate(MAX_UNIFORMS);
    out
}

fn pack_value(p: &ParamSpec, v: ParamValue, out: &mut Vec<f32>) {
    match v {
        ParamValue::Number(n) => out.push(n as f32),
        ParamValue::Bool(b) => out.push(if b { 1.0 } else { 0.0 }),
        ParamValue::Vec2(v) => out.extend(v.map(|x| x as f32)),
        ParamValue::Color(c) => out.extend(c.map(|x| x as f32)),
        ParamValue::Points(p) => out.extend(crate::curves::sample(&p)),
        // Auswahl: Index des Werts (unbekannt → erster Eintrag); freier Text entfällt.
        ParamValue::Text(t) => {
            if let Some(options) = &p.options {
                let i = options.iter().position(|o| o.value == t).unwrap_or(0);
                out.push(i as f32);
            }
        }
    }
}

/// Effekt einer Maske. Jede Maske ist eine eigene Instanz (keyframefähig wie jeder Effekt); alle
/// Masken eines Clips rechnet EIN Pass (`pack_masks`), sonst ließe sich „Hinzufügen“ nicht bilden.
pub const MASK_EFFECT: &str = "core.mask";
/// Höchstens so viele Masken je Clip wirken (`effects/core.mask/mask.wgsl`).
pub const MAX_MASKS: usize = 8;
/// Werte je Maske im Shader: Manifest-Werte ohne Pfad (11), dann die Stelle ihres Polygons.
pub const MASK_STRIDE: usize = 12;
/// Wert der Maske, der auf ihr Polygon zeigt (Index im Effektspeicher; 0 = keins).
const MASK_POLYGON: usize = 11;
/// Kopf vor der ersten Maske: Anzahl, Art (`MaskKind`), 2 frei.
const MASK_FIRST: usize = 4;
// Alle Masken passen in den Effektspeicher des Shaders.
const _: () = assert!(MASK_FIRST + MAX_MASKS * MASK_STRIDE <= MAX_UNIFORMS);

/// Worauf eine Maske wirkt (Parameter `target`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MaskKind {
    /// Schneidet den Clip aus (Alpha).
    Clip = 0,
    /// Begrenzt die Farbkorrektur: außerhalb bleibt das Bild vor der Korrektur.
    Color = 1,
}

fn kind_of(target: Option<&ParamValue>) -> MaskKind {
    match target {
        Some(ParamValue::Text(t)) if t == "color" => MaskKind::Color,
        _ => MaskKind::Clip,
    }
}

pub fn mask_kind(e: &crate::model::EffectInstance) -> MaskKind {
    kind_of(e.params.get("target").map(|p| &p.value))
}

/// Eine Maske für den Shader: ihre Werte (Manifest-Reihenfolge, ohne Pfad) und – bei der
/// Stift-Form – das Polygon ihres Pfads im Maskenrahmen.
#[derive(Debug, Clone, PartialEq)]
pub struct PackedMask {
    pub values: Vec<f32>,
    pub polygon: Vec<[f32; 2]>,
}

/// Werte einer Maske (Masken-Manifest) packen; der Pfad wird zum Polygon (`mask_path::flatten`).
pub fn pack_mask(m: &EffectManifest, value: impl Fn(&str) -> Option<ParamValue>) -> PackedMask {
    let mut values = Vec::new();
    let mut polygon = Vec::new();
    for p in &m.params {
        let v = value(&p.name).unwrap_or_else(|| p.default.clone());
        match (p.name.as_str(), v) {
            ("path", ParamValue::Points(points)) => polygon = crate::mask_path::flatten(&points),
            ("path", _) => {}
            (_, v) => pack_value(p, v, &mut values),
        }
    }
    PackedMask { values, polygon }
}

/// Masken → Shader-Werte: Kopf (Anzahl, Art), je Maske `MASK_STRIDE` Werte, danach die Polygone
/// der Stift-Masken (je Anzahl der Ecken, dann x, y …). Mehr als `MAX_MASKS` entfallen; ein
/// Polygon, das nicht mehr in den Speicher passt, entfällt (die Maske wirkt dann nicht).
pub fn pack_masks(masks: &[PackedMask], kind: MaskKind) -> Vec<f32> {
    let n = masks.len().min(MAX_MASKS);
    let mut out = vec![0.0; MASK_FIRST + n * MASK_STRIDE];
    out[0] = n as f32;
    out[1] = kind as u8 as f32;
    for (i, mask) in masks.iter().take(n).enumerate() {
        let at = MASK_FIRST + i * MASK_STRIDE;
        for (k, v) in mask.values.iter().take(MASK_POLYGON).enumerate() {
            out[at + k] = *v;
        }
        if !mask.polygon.is_empty() && out.len() + 1 + 2 * mask.polygon.len() <= MAX_UNIFORMS {
            out[at + MASK_POLYGON] = out.len() as f32;
            out.push(mask.polygon.len() as f32);
            out.extend(mask.polygon.iter().flatten());
        }
    }
    out
}

/// Shader-Werte EINER Effekt-Instanz, wie `resolve()` sie liefert (eine Maske allein = Liste mit
/// einer Maske). Für Golden-Szenen und die Vorschau-Prüfung per WASM.
pub fn pack_effect(m: &EffectManifest, value: impl Fn(&str) -> Option<ParamValue>) -> Vec<f32> {
    if m.id == MASK_EFFECT {
        let kind = kind_of(value("target").as_ref());
        pack_masks(&[pack_mask(m, &value)], kind)
    } else {
        pack_uniforms(m, &value)
    }
}

/// Uniform-Puffer eines Übergangs (gl-transitions-Vertrag): `progress`, `ratio`, dann die Parameter
/// laut `layout`. Kommazahlen als f32-Bits, `int`/`bool` als i32 – als 32-bit-Wörter, damit beide
/// Renderer den Puffer unverändert hochladen.
pub fn pack_transition(
    m: &EffectManifest,
    layout: &UniformLayout,
    progress: f64,
    ratio: f64,
    value: impl Fn(&str) -> Option<ParamValue>,
) -> Vec<u32> {
    let mut words = vec![0u32; (layout.size as usize).div_ceil(4)];
    let mut put = |offset: usize, w: u32| {
        if let Some(slot) = words.get_mut(offset) {
            *slot = w;
        }
    };
    let f = |x: f64| (x as f32).to_bits();
    let i = |x: f64| (x.round() as i32) as u32;
    for field in &layout.fields {
        let at = field.offset as usize / 4;
        let v = match field.name.as_str() {
            "progress" => ParamValue::Number(progress),
            "ratio" => ParamValue::Number(ratio),
            name => value(name)
                .or_else(|| {
                    m.params
                        .iter()
                        .find(|p| p.name == name)
                        .map(|p| p.default.clone())
                })
                .unwrap_or(ParamValue::Number(0.0)),
        };
        let nums: Vec<f64> = match v {
            ParamValue::Number(n) => vec![n],
            ParamValue::Bool(b) => vec![if b { 1.0 } else { 0.0 }],
            ParamValue::Vec2(v) => v.to_vec(),
            ParamValue::Color(c) => c.to_vec(),
            _ => vec![0.0],
        };
        let (count, int) = match field.kind.as_str() {
            "int" | "bool" => (1, true),
            "ivec2" => (2, true),
            "vec2" => (2, false),
            "vec3" => (3, false),
            "vec4" => (4, false),
            _ => (1, false),
        };
        for k in 0..count {
            let x = nums.get(k).copied().unwrap_or(0.0);
            put(at + k, if int { i(x) } else { f(x) });
        }
    }
    words
}

/// Alle Werte auf Standard? Dann wirkt der Effekt nicht und wird gar nicht gerendert.
pub fn is_neutral(m: &EffectManifest, value: impl Fn(&str) -> Option<ParamValue>) -> bool {
    !m.defaults_active
        && m.params
            .iter()
            // Freier Text (Name einer Ebene) wirkt nicht aufs Bild – außer er benennt die Datei.
            .filter(|p| {
                p.kind != ParamType::Text
                    || p.options.is_some()
                    || m.resource.as_deref() == Some(p.name.as_str())
            })
            .all(|p| value(&p.name).is_none_or(|v| v == p.default))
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
        // Eigene Effekte; übernommene Übergänge (`gl.*`) prüft ein eigener Test.
        let ids: Vec<&str> = all
            .iter()
            .map(|m| m.id.as_str())
            .filter(|id| id.starts_with("core."))
            .collect();
        assert_eq!(
            ids,
            [
                "core.adjustment",
                "core.animation",
                "core.colorspace",
                "core.curves",
                "core.fx",
                "core.grade",
                "core.hsl",
                "core.lut",
                "core.mask",
                "core.motion",
                "core.opacity",
                "core.redact",
                "core.sticker",
                "core.style",
                "core.text",
                "core.transform",
                "core.volume",
                "core.wheels",
                "core.zoom"
            ]
        );
        // Video-Effekte haben ihren Shader samt Pässen
        for m in all.iter().filter(|m| m.kind == EffectKind::VideoEffect) {
            assert!(shader_source(&m.id).is_some(), "{}: Shader fehlt", m.id);
            assert!(m.params.len() <= MAX_UNIFORMS);
        }
    }

    #[test]
    fn image_effects_are_complete_and_active_with_defaults() {
        let all = builtin_manifests().unwrap();
        let fx: Vec<&EffectManifest> = all.iter().filter(|m| m.id.starts_with("fx.")).collect();
        assert!(fx.len() >= 14);
        for m in fx {
            assert_eq!(m.kind, EffectKind::VideoEffect, "{}", m.id);
            assert!(m.defaults_active && m.category.is_some(), "{}", m.id);
            assert!(!is_neutral(m, |_| None), "{}", m.id);
            assert!(shader_source(&m.id).is_some(), "{}", m.id);
        }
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
            (4, ParamValue::Number(0.0))
        );
        assert_eq!(vol.params["keepPitch"].value, ParamValue::Bool(true));
        assert_eq!(vol.params["normalize"].value, ParamValue::Bool(false));
        assert_eq!(tf.params["uniformScale"].value, ParamValue::Bool(true));
        assert_eq!(tf.params["flipX"].value, ParamValue::Bool(false));
        assert_eq!(tf.params["scaleY"].value, ParamValue::Number(1.0));
    }

    #[test]
    fn packs_parameters_in_manifest_order() {
        let m = manifest("core.hsl").unwrap();
        let packed = pack_uniforms(m, |name| {
            (name == "redSat").then_some(ParamValue::Number(0.5))
        });
        assert_eq!(packed.len(), m.params.len());
        let i = m.params.iter().position(|p| p.name == "redSat").unwrap();
        assert_eq!(packed[i], 0.5);
        assert!(is_neutral(m, |_| None));
        assert!(!is_neutral(m, |n| (n == "redSat").then_some(ParamValue::Number(0.5))));
        // Der Name einer Grade-Ebene ändert nichts am Bild.
        let grade = manifest("core.grade").unwrap();
        assert!(is_neutral(grade, |n| (n == "name")
            .then_some(ParamValue::Text("Look".into()))));
    }

    #[test]
    fn masks_are_packed_with_count_and_fixed_stride() {
        let m = manifest(MASK_EFFECT).unwrap();
        let one = pack_mask(m, |name| match name {
            "shape" => Some(ParamValue::Text("circle".into())),
            "mode" => Some(ParamValue::Text("subtract".into())),
            _ => None,
        });
        // Form, Kombination, Umkehren, Position (2), Drehen, Größe (2), Weiche Kante, Ecken, Ziel
        assert_eq!(one.values.len(), 11);
        assert_eq!((one.values[0], one.values[1]), (2.0, 1.0));
        assert!(one.polygon.is_empty());
        let packed = pack_masks(&[one.clone(), one.clone()], MaskKind::Clip);
        assert_eq!(packed.len(), 4 + 2 * MASK_STRIDE);
        assert_eq!(packed[0], 2.0);
        assert_eq!(
            &packed[4 + MASK_STRIDE..4 + MASK_STRIDE + 11],
            &one.values[..]
        );
        // Stift: Polygon hinter den Masken, die Maske zeigt darauf
        let pen = pack_mask(m, |name| match name {
            "shape" => Some(ParamValue::Text("pen".into())),
            "path" => Some(ParamValue::Points(
                [[-1.0, -1.0], [1.0, -1.0], [0.0, 1.0]]
                    .iter()
                    .flat_map(|p| [*p, *p, *p])
                    .collect(),
            )),
            _ => None,
        });
        assert_eq!(pen.values[0], 4.0);
        assert_eq!(pen.polygon.len(), 3);
        let packed = pack_masks(&[one.clone(), pen], MaskKind::Clip);
        let at = packed[4 + MASK_STRIDE + 11] as usize;
        assert_eq!(at, 4 + 2 * MASK_STRIDE);
        assert_eq!(&packed[at..], &[3.0, -1.0, -1.0, 1.0, -1.0, 0.0, 1.0]);
        assert_eq!(packed[4 + 11], 0.0);
        assert_eq!(
            pack_masks(&vec![one; 12], MaskKind::Color)[0],
            MAX_MASKS as f32
        );
        assert_eq!(pack_effect(m, |_| None)[0], 1.0);
    }

    #[test]
    fn transitions_have_shader_layout_and_source() {
        let all = builtin_manifests().unwrap();
        let transitions: Vec<&EffectManifest> = all
            .iter()
            .filter(|m| m.kind == EffectKind::Transition)
            .collect();
        assert!(transitions.len() > 100);
        for m in &transitions {
            assert!(shader_source(&m.id).is_some(), "{}: Shader fehlt", m.id);
            let layout = m.uniform_layout.as_ref().unwrap();
            assert_eq!(&layout.fields[0].name, "progress");
            assert!(m.source.as_ref().is_some_and(|s| !s.license.is_empty()));
            // Jeder Parameter steht im Layout (sonst bliebe er im Shader 0)
            for p in &m.params {
                assert!(
                    layout.fields.iter().any(|f| f.name == p.name),
                    "{} {}",
                    m.id,
                    p.name
                );
            }
        }
    }

    #[test]
    fn transition_uniforms_follow_the_layout() {
        let m = manifest("gl.TilesWave").unwrap();
        let layout = m.uniform_layout.as_ref().unwrap();
        let words = pack_transition(m, layout, 0.25, 0.5, |n| match n {
            "tileCount" => Some(ParamValue::Vec2([3.0, 5.0])),
            "flipY" => Some(ParamValue::Bool(true)),
            _ => None,
        });
        assert_eq!(words.len(), layout.size as usize / 4);
        assert_eq!(f32::from_bits(words[0]), 0.25);
        assert_eq!(f32::from_bits(words[1]), 0.5);
        // tileCount: ivec2 an Byte 8 → Wörter 2, 3 als i32; flipY: bool an Byte 20 → i32 1
        assert_eq!((words[2] as i32, words[3] as i32), (3, 5));
        assert_eq!(words[5], 1);
    }

    #[test]
    fn rejects_inconsistent_manifests() {
        let base = manifest("core.opacity").unwrap().clone();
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
