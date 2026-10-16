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
