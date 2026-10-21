//! Dünne wasm-bindgen-Hülle um vx-core für die Vorschau im Frontend.
//!
//! Hier liegt keine eigene Logik: jede Funktion reicht nur an vx-core weiter, damit
//! Vorschau (WASM) und Export (nativ) garantiert dasselbe rechnen.
//! Zeiten kommen aus JS als `number` (f64) und werden verlustfrei in Flicks (i64) gewandelt.

use vx_core::time::{Flicks, FrameRate, Rounding};
use wasm_bindgen::prelude::*;

/// Größte Ganzzahl, die eine JS-`number` exakt darstellt (2^53 - 1).
const MAX_SAFE_INTEGER: f64 = 9_007_199_254_740_991.0;

fn to_flicks(t: f64) -> Result<Flicks, JsError> {
    if t.fract() != 0.0 || t.abs() > MAX_SAFE_INTEGER {
        return Err(JsError::new(&format!(
            "{t} ist keine ganze Flick-Zahl im sicheren Bereich"
        )));
    }
    Ok(Flicks(t as i64))
}

fn rate(num: f64, den: f64) -> Result<FrameRate, JsError> {
    FrameRate::new(num as i64, den as i64).map_err(|e| JsError::new(&e.to_string()))
}

#[wasm_bindgen(js_name = schemaVersion)]
pub fn schema_version() -> u32 {
    vx_core::PROJECT_SCHEMA_VERSION
}

#[wasm_bindgen(js_name = flicksPerSecond)]
pub fn flicks_per_second() -> f64 {
    vx_core::time::FLICKS_PER_SECOND as f64
}

/// Frame, in dem der Zeitpunkt `t` liegt.
#[wasm_bindgen(js_name = frameAt)]
pub fn frame_at(t: f64, rate_num: f64, rate_den: f64) -> Result<f64, JsError> {
    Ok(rate(rate_num, rate_den)?.flicks_to_frame(to_flicks(t)?, Rounding::Floor) as f64)
}

/// Startzeit von Frame `frame` in Flicks.
#[wasm_bindgen(js_name = frameStart)]
pub fn frame_start(frame: f64, rate_num: f64, rate_den: f64) -> Result<f64, JsError> {
    Ok(rate(rate_num, rate_den)?.frame_to_flicks(frame as i64).0 as f64)
}

/// Rastet `t` auf die nächste Frame-Grenze ein.
#[wasm_bindgen(js_name = snapToFrame)]
pub fn snap_to_frame(t: f64, rate_num: f64, rate_den: f64) -> Result<f64, JsError> {
    Ok(rate(rate_num, rate_den)?.snap(to_flicks(t)?).0 as f64)
}

/// SMPTE-Timecode des Frames, in dem `t` liegt.
#[wasm_bindgen(js_name = timecodeAt)]
pub fn timecode_at(
    t: f64,
    rate_num: f64,
    rate_den: f64,
    drop_frame: bool,
) -> Result<String, JsError> {
    let rate = rate(rate_num, rate_den)?;
    let frame = rate.flicks_to_frame(to_flicks(t)?, Rounding::Floor);
    Ok(rate.format_timecode(frame, drop_frame))
}

/// Lädt, migriert und validiert eine Projektdatei; gibt das aktuelle JSON zurück
/// oder wirft mit einer lesbaren Fehlerliste.
#[wasm_bindgen(js_name = loadProject)]
pub fn load_project(json: &str) -> Result<String, JsError> {
    let project = vx_core::migrate::load_project(json).map_err(|e| match e {
        vx_core::migrate::LoadError::Invalid(issues) => JsError::new(
            &issues
                .iter()
                .map(ToString::to_string)
                .collect::<Vec<_>>()
                .join("\n"),
        ),
        other => JsError::new(&other.to_string()),
    })?;
    vx_core::migrate::save_project(&project).map_err(|e| JsError::new(&e.to_string()))
}

/// Prüft ein Projekt (aktuelles Schema) und liefert alle Verstöße als Text; leer = gültig.
/// Läuft im Dev-Modus nach jedem Bearbeitungsbefehl.
#[wasm_bindgen(js_name = validateProject)]
pub fn validate_project(json: &str) -> Result<Vec<String>, JsError> {
    let project: vx_core::model::ProjectFile =
        serde_json::from_str(json).map_err(|e| JsError::new(&e.to_string()))?;
    Ok(match vx_core::validate::validate(&project) {
        Ok(()) => Vec::new(),
        Err(issues) => issues.iter().map(ToString::to_string).collect(),
    })
}

/// Hält ein geparstes Projekt, damit pro Bild nur `resolve` läuft (kein erneutes JSON-Parsen).
/// Pegelkurve eines Tonclips (JSON `MediaClip`) ab `from` (Flicks ab Clipanfang) in `count` Schritten
/// von `step` – dieselbe Regel wie der Export (`audio::clip_gain`); für `setValueCurveAtTime`.
#[wasm_bindgen(js_name = clipGainCurve)]
pub fn clip_gain_curve(
    clip_json: &str,
    from: f64,
    step: f64,
    count: usize,
) -> Result<Vec<f32>, JsError> {
    let clip: vx_core::model::MediaClip =
        serde_json::from_str(clip_json).map_err(|e| JsError::new(&e.to_string()))?;
    Ok(vx_core::audio::clip_gain_curve(
        &clip,
        to_flicks(from)?,
        to_flicks(step)?,
        count,
    ))
}

/// Wert eines Effekt-Parameters (JSON `Param`) zur Clip-Inhaltszeit `t` (Flicks) – dieselbe
/// Keyframe-Auswertung wie Vorschau und Export (`resolve::evaluate`); Ergebnis als JSON `ParamValue`.
#[wasm_bindgen(js_name = evaluateParam)]
pub fn evaluate_param(param_json: &str, t: f64) -> Result<String, JsError> {
    let param: vx_core::model::Param =
        serde_json::from_str(param_json).map_err(|e| JsError::new(&e.to_string()))?;
    serde_json::to_string(&vx_core::resolve::evaluate(&param, to_flicks(t)?))
        .map_err(|e| JsError::new(&e.to_string()))
}

/// Shader-Werte eines Effekts aus festen Parametern (Name → ParamValue-JSON), wie `resolve()`.
#[wasm_bindgen(js_name = packEffectUniforms)]
pub fn pack_effect_uniforms(effect_id: &str, params_json: &str) -> Result<Vec<f32>, JsError> {
    let params: std::collections::BTreeMap<String, vx_core::model::ParamValue> =
        serde_json::from_str(params_json).map_err(|e| JsError::new(&e.to_string()))?;
    let m = vx_core::effects::manifest(effect_id)
        .ok_or_else(|| JsError::new(&format!("unbekannter Effekt {effect_id}")))?;
    Ok(vx_core::effects::pack_effect(m, |n| params.get(n).cloned()))
}

/// Effekt-Kette eines Clips (EffectInstance[]-JSON) zur Zeit 0 wie `resolve()` → LayerEffect[]-JSON.
#[wasm_bindgen(js_name = layerEffects)]
pub fn layer_effects(effects_json: &str, managed: bool) -> Result<String, JsError> {
    let effects: Vec<vx_core::model::EffectInstance> =
        serde_json::from_str(effects_json).map_err(|e| JsError::new(&e.to_string()))?;
    let out = vx_core::resolve::layer_effects(&effects, vx_core::time::Flicks::ZERO, managed);
    serde_json::to_string(&out).map_err(|e| JsError::new(&e.to_string()))
}

/// Angleichung in dB (Anzeige im Inspector) – dieselbe Regel wie Export und Wiedergabe.
#[wasm_bindgen(js_name = normalizeGainDb)]
pub fn normalize_gain_db(lufs: f64, peak: f64, target: f64) -> f64 {
    vx_core::audio::normalize_gain_db(lufs, peak, target)
}

/// Uniform-Wörter eines Übergangs (wie `resolve()`), Parameter als Name → ParamValue-JSON.
#[wasm_bindgen(js_name = packTransition)]
pub fn pack_transition(
    effect_id: &str,
    params_json: &str,
    progress: f64,
    ratio: f64,
) -> Result<Vec<u32>, JsError> {
    let params: std::collections::BTreeMap<String, vx_core::model::ParamValue> =
        serde_json::from_str(params_json).map_err(|e| JsError::new(&e.to_string()))?;
    let m = vx_core::effects::manifest(effect_id)
        .ok_or_else(|| JsError::new(&format!("unbekannter Übergang {effect_id}")))?;
    let layout = m
        .uniform_layout
        .as_ref()
        .ok_or_else(|| JsError::new("kein Uniform-Layout"))?;
    Ok(vx_core::effects::pack_transition(
        m,
        layout,
        progress,
        ratio,
        |n| params.get(n).cloned(),
    ))
}

/// `.cube`-LUT lesen (gleicher Parser wie der Export); Aufbau siehe `Lut::to_floats`.
#[wasm_bindgen(js_name = parseCubeLut)]
pub fn parse_cube_lut(text: &str) -> Result<Vec<f32>, JsError> {
    vx_core::lut::parse_cube(text)
        .map(|l| l.to_floats())
        .map_err(|e| JsError::new(&e.to_string()))
}

#[wasm_bindgen]
pub struct Timeline {
    project: Option<vx_core::model::ProjectFile>,
}

#[wasm_bindgen]
impl Timeline {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Timeline {
        Timeline { project: None }
    }

    /// Projekt (aktuelles Schema) übernehmen; nach jeder Änderung aufrufen.
    #[wasm_bindgen(js_name = setProject)]
    pub fn set_project(&mut self, json: &str) -> Result<(), JsError> {
        self.project = Some(serde_json::from_str(json).map_err(|e| JsError::new(&e.to_string()))?);
        Ok(())
    }

    /// RenderGraph (JSON) für Sequenz und Zeitpunkt in Flicks; `undefined`, wenn unbekannt.
    pub fn resolve(&self, sequence_id: &str, t: f64) -> Result<Option<String>, JsError> {
        let Some(project) = &self.project else {
            return Ok(None);
        };
        let graph = vx_core::resolve::resolve(project, sequence_id, to_flicks(t)?);
        graph
            .map(|g| serde_json::to_string(&g).map_err(|e| JsError::new(&e.to_string())))
            .transpose()
    }
}

impl Default for Timeline {
    fn default() -> Self {
        Self::new()
    }
}

/// Eckpunkte + Texturkoordinaten einer Video-Ebene (gleiche Rechnung wie der Export).
/// `layer_json`: `VideoLayer` aus dem RenderGraph.
#[wasm_bindgen(js_name = layerQuad)]
pub fn layer_quad(
    layer_json: &str,
    source_width: f64,
    source_height: f64,
    seq_width: f64,
    seq_height: f64,
    pre_rotated: bool,
) -> Result<Vec<f32>, JsError> {
    let layer: vx_core::resolve::VideoLayer =
        serde_json::from_str(layer_json).map_err(|e| JsError::new(&e.to_string()))?;
    Ok(vx_core::geometry::layer_quad(
        &layer,
        source_width,
        source_height,
        seq_width,
        seq_height,
        pre_rotated,
    )
    .to_vec())
}
