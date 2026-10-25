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

fn grade_values(params_json: &str) -> Result<vx_core::grade::GradeValues, JsError> {
    let params: std::collections::BTreeMap<String, vx_core::model::ParamValue> =
        serde_json::from_str(params_json).map_err(|e| JsError::new(&e.to_string()))?;
    Ok(vx_core::grade::GradeValues::from_fn(|n| {
        params.get(n).cloned()
    }))
}

/// Pipette „Weißabgleich“: Temperatur/Tönung, die den linearen Bildpunkt neutral machen
/// (vorher Schwarz-/Weißpunkt der Ebene, Parameter als Name → ParamValue-JSON). Leer = nicht möglich.
#[wasm_bindgen(js_name = gradeWhiteBalance)]
pub fn grade_white_balance(params_json: &str, r: f32, g: f32, b: f32) -> Result<Vec<f32>, JsError> {
    let v = grade_values(params_json)?;
    let c = vx_core::grade::levels([r, g, b], v.black_point, v.white_point);
    Ok(vx_core::grade::white_balance_for(c)
        .map(|(t, n)| vec![t, n])
        .unwrap_or_default())
}

/// „Auto“: Vorschlag [Temperatur, Tönung, Belichtung, Weiß, Schwarz] aus linearen RGB-Bildpunkten
/// (je 3 Werte) vor der Ebene. Leer = kein Vorschlag.
#[wasm_bindgen(js_name = gradeAuto)]
pub fn grade_auto(params_json: &str, rgb: Vec<f32>) -> Result<Vec<f32>, JsError> {
    let v = grade_values(params_json)?;
    let samples: Vec<[f32; 3]> = rgb.as_chunks::<3>().0.to_vec();
    Ok(vx_core::grade::auto_suggest(&samples, &v)
        .map(|s| vec![s.temperature, s.tint, s.exposure, s.whites, s.blacks])
        .unwrap_or_default())
}

/// Farbteil einer Grade-Ebene für lineare RGB-Bildpunkte (je 3 Werte) – CPU-Referenz.
#[wasm_bindgen(js_name = gradeApply)]
pub fn grade_apply(params_json: &str, rgb: Vec<f32>) -> Result<Vec<f32>, JsError> {
    let v = grade_values(params_json)?;
    Ok(rgb
        .as_chunks::<3>()
        .0
        .iter()
        .flat_map(|c| vx_core::grade::apply(&v, *c))
        .collect())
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

thread_local! {
    /// Ein Text-Rasterer für die Vorschau (gleicher Code wie der Export); Schriften kommen per
    /// `textAddFont` dazu.
    static TEXT: std::cell::RefCell<vx_text::TextRenderer> =
        std::cell::RefCell::new(vx_text::TextRenderer::new());
}

/// Gerasterter Text für die Vorschau.
#[wasm_bindgen]
pub struct TextImage {
    width: u32,
    height: u32,
    rgba: Vec<u8>,
}

#[wasm_bindgen]
impl TextImage {
    #[wasm_bindgen(getter)]
    pub fn width(&self) -> u32 {
        self.width
    }
    #[wasm_bindgen(getter)]
    pub fn height(&self) -> u32 {
        self.height
    }
    /// RGBA 8 bit, gerades Alpha.
    #[wasm_bindgen(getter)]
    pub fn rgba(&self) -> Vec<u8> {
        self.rgba.clone()
    }
}

/// Werte eines Text-Clips (Clip-JSON) zur Clip-Zeit `t` als `TextSpec`-JSON – wie `resolve()`.
#[wasm_bindgen(js_name = textSpec)]
pub fn text_spec(clip_json: &str, t: f64, seq_height: f64) -> Result<String, JsError> {
    let clip: vx_core::model::GeneratorClip =
        serde_json::from_str(clip_json).map_err(|e| JsError::new(&e.to_string()))?;
    let spec = vx_core::text::text_spec(&clip, vx_core::time::Flicks(t as i64), seq_height);
    serde_json::to_string(&spec).map_err(|e| JsError::new(&e.to_string()))
}

/// Text rastern (`TextSpec`-JSON aus `resolve()`), wie der Export.
#[wasm_bindgen(js_name = textRasterize)]
pub fn text_rasterize(spec_json: &str) -> Result<TextImage, JsError> {
    let spec: vx_core::text::TextSpec =
        serde_json::from_str(spec_json).map_err(|e| JsError::new(&e.to_string()))?;
    let img = TEXT.with(|t| t.borrow_mut().rasterize(&spec));
    Ok(TextImage {
        width: img.width,
        height: img.height,
        rgba: img.rgba,
    })
}

/// Text aus Parametern (Name → ParamValue-JSON, fehlend = Standard) rastern – Vorschaubilder der
/// Text-Vorlagen; `seq_height` wie die Sequenz (Größen relativ zu 1080 px).
#[wasm_bindgen(js_name = textRasterizeParams)]
pub fn text_rasterize_params(params_json: &str, seq_height: f64) -> Result<TextImage, JsError> {
    let values: std::collections::BTreeMap<String, vx_core::model::ParamValue> =
        serde_json::from_str(params_json).map_err(|e| JsError::new(&e.to_string()))?;
    let spec = vx_core::text::text_spec_from_values(&values, seq_height);
    let img = TEXT.with(|t| t.borrow_mut().rasterize(&spec));
    Ok(TextImage {
        width: img.width,
        height: img.height,
        rgba: img.rgba,
    })
}

/// Schriftdatei (TTF/OTF) für die Kennung `id` registrieren.
#[wasm_bindgen(js_name = textAddFont)]
pub fn text_add_font(id: &str, data: Vec<u8>) {
    // Motion Graphics setzen Text mit eigenem Renderer – dieselben Schriften.
    MOTION.with(|m| m.borrow_mut().renderer.add_font(id, data.clone()));
    TEXT.with(|t| t.borrow_mut().add_font(id, data));
}

/// Ist die Schrift schon registriert?
#[wasm_bindgen(js_name = textHasFont)]
pub fn text_has_font(id: &str) -> bool {
    TEXT.with(|t| t.borrow().has_font(id))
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

/// Geometrie fürs Zusammensetzen (`geometry::compose_geometry`, gleich wie der Export):
/// 32 Werte Ecken (`[x, y, u, v, lx, ly, 0, 0]` × 4), danach 16 Werte Uniform `Layer`.
#[wasm_bindgen(js_name = composeGeometry)]
pub fn compose_geometry(
    layer_json: &str,
    source_width: f64,
    source_height: f64,
    seq_width: f64,
    seq_height: f64,
    pre_rotated: bool,
) -> Result<Vec<f32>, JsError> {
    let layer: vx_core::resolve::VideoLayer =
        serde_json::from_str(layer_json).map_err(|e| JsError::new(&e.to_string()))?;
    let g = vx_core::geometry::compose_geometry(
        &layer,
        source_width,
        source_height,
        seq_width,
        seq_height,
        pre_rotated,
    );
    Ok([g.vertices.as_slice(), g.uniform.as_slice()].concat())
}

/// Wie `composeGeometry` für eine Motion-Ebene, von der nur der Ausschnitt vorliegt (ohne Stil).
#[wasm_bindgen(js_name = composeGeometryRegion)]
pub fn compose_geometry_region(
    layer_json: &str,
    seq_width: f64,
    seq_height: f64,
    u0: f64,
    v0: f64,
    u1: f64,
    v1: f64,
) -> Result<Vec<f32>, JsError> {
    let layer: vx_core::resolve::VideoLayer =
        serde_json::from_str(layer_json).map_err(|e| JsError::new(&e.to_string()))?;
    let quad =
        vx_core::geometry::layer_quad_region(&layer, seq_width, seq_height, [u0, v0, u1, v1]);
    let mut uniform = [0f32; 16];
    uniform[0] = layer.opacity as f32;
    Ok([
        vx_core::geometry::compose_vertices(&quad).as_slice(),
        uniform.as_slice(),
    ]
    .concat())
}

thread_local! {
    /// SVG-Dateien der Sticker (Kennung → Inhalt), per `stickerAdd` aus Rust/Tauri geliefert.
    static STICKERS: std::cell::RefCell<std::collections::HashMap<String, Vec<u8>>> =
        std::cell::RefCell::new(std::collections::HashMap::new());
}

/// SVG-Datei eines Stickers registrieren.
#[wasm_bindgen(js_name = stickerAdd)]
pub fn sticker_add(id: &str, data: Vec<u8>) {
    STICKERS.with(|s| s.borrow_mut().insert(id.to_owned(), data));
}

/// Werte eines Sticker-Clips (Clip-JSON) zur Clip-Zeit `t` als `StickerSpec`-JSON – wie `resolve()`.
#[wasm_bindgen(js_name = stickerSpec)]
pub fn sticker_spec(clip_json: &str, t: f64, seq_height: f64) -> Result<String, JsError> {
    let clip: vx_core::model::GeneratorClip =
        serde_json::from_str(clip_json).map_err(|e| JsError::new(&e.to_string()))?;
    let spec = vx_core::sticker::sticker_spec(&clip, vx_core::time::Flicks(t as i64), seq_height);
    serde_json::to_string(&spec).map_err(|e| JsError::new(&e.to_string()))
}

/// Ist der Sticker schon registriert?
#[wasm_bindgen(js_name = stickerHas)]
pub fn sticker_has(id: &str) -> bool {
    STICKERS.with(|s| s.borrow().contains_key(id))
}

/// Sticker rastern (wie der Export, `vx_text::svg`); `undefined`, wenn er fehlt oder kaputt ist.
#[wasm_bindgen(js_name = stickerRasterize)]
pub fn sticker_rasterize(id: &str, size: f64) -> Option<TextImage> {
    STICKERS.with(|s| {
        let s = s.borrow();
        let img = vx_text::svg::rasterize_svg(s.get(id)?, size)?;
        Some(TextImage {
            width: img.width,
            height: img.height,
            rgba: img.rgba,
        })
    })
}

// ---- Motion Graphics (vx-motion, gleicher Code wie der Export) ------------------------------

struct MotionState {
    renderer: vx_motion::Renderer,
    /// Skript-Text → übersetztes Skript (Fehler als Text).
    scripts:
        std::collections::HashMap<String, Result<vx_motion::MotionScript, vx_motion::ScriptError>>,
}

thread_local! {
    static MOTION: std::cell::RefCell<MotionState> = std::cell::RefCell::new(MotionState {
        renderer: vx_motion::Renderer::new(),
        scripts: std::collections::HashMap::new(),
    });
}

/// Höchstzahl gemerkter Skripte (beim Tippen im Editor entstehen viele Fassungen).
const MAX_SCRIPTS: usize = 32;

fn with_script<R>(
    state: &mut MotionState,
    script: &str,
    f: impl FnOnce(&vx_motion::MotionScript, &mut vx_motion::Renderer) -> R,
) -> Result<R, vx_motion::ScriptError> {
    if !state.scripts.contains_key(script) {
        if state.scripts.len() >= MAX_SCRIPTS {
            state.scripts.clear();
        }
        state
            .scripts
            .insert(script.to_owned(), vx_motion::MotionScript::compile(script));
    }
    let MotionState { renderer, scripts } = state;
    match scripts.get(script) {
        Some(Ok(s)) => Ok(f(s, renderer)),
        Some(Err(e)) => Err(e.clone()),
        None => Err(vx_motion::ScriptError {
            message: "Skript fehlt".into(),
            line: 0,
            column: 0,
        }),
    }
}

/// Skript prüfen: `{"ok": true, "params": [...]}` oder `{"ok": false, "error": {message, line, column}}`.
#[wasm_bindgen(js_name = motionCompile)]
pub fn motion_compile(script: &str) -> String {
    let result =
        MOTION.with(|m| with_script(&mut m.borrow_mut(), script, |s, _| s.params().to_vec()));
    let json = match result {
        Ok(params) => serde_json::json!({ "ok": true, "params": params }),
        Err(e) => serde_json::json!({ "ok": false, "error": e }),
    };
    json.to_string()
}

/// Töne eines Skripts (`fn sfx(c)`) für einen Clip der Länge `duration` (Sekunden) mit den Werten
/// `values_json` (Map Name → ParamValue): `{"ok": true, "sounds": [{at, sound, gainDb}]}` oder Fehler.
#[wasm_bindgen(js_name = motionSounds)]
pub fn motion_sounds(
    script: &str,
    duration: f64,
    width: u32,
    height: u32,
    values_json: &str,
) -> String {
    let values: std::collections::HashMap<String, vx_core::model::ParamValue> =
        match serde_json::from_str(values_json) {
            Ok(v) => v,
            Err(e) => {
                return serde_json::json!({ "ok": false, "error": { "message": e.to_string(), "line": 0, "column": 0 } })
                    .to_string();
            }
        };
    let result = MOTION.with(|m| {
        with_script(&mut m.borrow_mut(), script, |s, _| {
            s.sounds(duration, width, height, &values)
        })
    });
    let json = match result.and_then(|r| r) {
        Ok(sounds) => serde_json::json!({ "ok": true, "sounds": sounds }),
        Err(e) => serde_json::json!({ "ok": false, "error": e }),
    };
    json.to_string()
}

/// Schriften, die ein Skript per `font("…")` nutzt (vorab laden).
#[wasm_bindgen(js_name = motionFonts)]
pub fn motion_fonts(script: &str) -> Vec<String> {
    vx_core::motion::script_fonts(script)
}

/// Gerenderter Ausschnitt einer Motion-Ebene.
#[wasm_bindgen]
pub struct MotionRaster {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    canvas_width: u32,
    canvas_height: u32,
    rgba: Vec<u8>,
    /// Glas-Flächen (`.backdrop(r)`): Maske im selben Ausschnitt als RGBA (Weiß, Deckung im Alpha).
    backdrop: Vec<u8>,
    backdrop_radius: f32,
}

#[wasm_bindgen]
impl MotionRaster {
    /// Maske der Hintergrund-Unschärfe (leer = keine Glas-Flächen).
    #[wasm_bindgen(getter)]
    pub fn backdrop(&self) -> Vec<u8> {
        self.backdrop.clone()
    }
    /// Radius der Hintergrund-Unschärfe in Pixeln der Sequenz.
    #[wasm_bindgen(getter, js_name = backdropRadius)]
    pub fn backdrop_radius(&self) -> f32 {
        self.backdrop_radius
    }
    #[wasm_bindgen(getter)]
    pub fn x(&self) -> i32 {
        self.x
    }
    #[wasm_bindgen(getter)]
    pub fn y(&self) -> i32 {
        self.y
    }
    #[wasm_bindgen(getter)]
    pub fn width(&self) -> u32 {
        self.width
    }
    #[wasm_bindgen(getter)]
    pub fn height(&self) -> u32 {
        self.height
    }
    #[wasm_bindgen(getter, js_name = canvasWidth)]
    pub fn canvas_width(&self) -> u32 {
        self.canvas_width
    }
    #[wasm_bindgen(getter, js_name = canvasHeight)]
    pub fn canvas_height(&self) -> u32 {
        self.canvas_height
    }
    #[wasm_bindgen(getter)]
    pub fn rgba(&self) -> Vec<u8> {
        self.rgba.clone()
    }
}

/// Motion-Ebene (`MotionSpec`-JSON aus `resolve()`) auf einer Fläche `width` × `height` rendern,
/// im Maßstab `scale` (Vorschau beim Abspielen verkleinert). Skriptfehler → Fehler mit Zeile.
#[wasm_bindgen(js_name = motionRender)]
pub fn motion_render(
    spec_json: &str,
    width: u32,
    height: u32,
    scale: f32,
) -> Result<MotionRaster, JsError> {
    let spec: vx_core::motion::MotionSpec =
        serde_json::from_str(spec_json).map_err(|e| JsError::new(&e.to_string()))?;
    let values: std::collections::HashMap<_, _> = spec.values.into_iter().collect();
    let img = MOTION.with(|m| {
        with_script(&mut m.borrow_mut(), &spec.script, |s, r| {
            s.build_with(spec.time, spec.duration, width, height, &values, r)
                .map(|scene| r.render_scaled(&scene, scale))
        })
    });
    let img = img
        .and_then(|r| r)
        .map_err(|e| JsError::new(&e.to_string()))?;
    Ok(MotionRaster {
        x: img.x,
        y: img.y,
        width: img.width,
        height: img.height,
        canvas_width: img.canvas_width,
        canvas_height: img.canvas_height,
        backdrop: img
            .backdrop
            .map(|m| m.iter().flat_map(|&a| [255, 255, 255, a]).collect())
            .unwrap_or_default(),
        backdrop_radius: img.backdrop_radius,
        rgba: img.rgba,
    })
}

/// Effekt-Kette der Hintergrund-Unschärfe (`vx_core::resolve::backdrop_effects`) als JSON
/// (`LayerEffect[]`): Radius in Pixeln einer Fläche der Höhe `height`.
#[wasm_bindgen(js_name = backdropEffects)]
pub fn backdrop_effects(radius: f64, height: f64) -> String {
    serde_json::to_string(&vx_core::resolve::backdrop_effects(radius, height)).unwrap_or_default()
}

/// Beschreibung der Skript-Bausteine (für Claude: Werkzeug `vx_motion_api`).
#[wasm_bindgen(js_name = motionApiDoc)]
pub fn motion_api_doc() -> String {
    vx_motion::script::API_DOC.to_owned()
}

/// Eigener Soundeffekt (`vx_core::sfx`) als Mono-Samples bei 48 kHz – zum Vorhören ohne Datei,
/// dieselbe Rechnung wie die WAV-Datei. Unbekannt → leer.
#[wasm_bindgen(js_name = sfxSynth)]
pub fn sfx_synth(id: &str) -> Vec<f32> {
    vx_core::sfx::synth(id).unwrap_or_default()
}
