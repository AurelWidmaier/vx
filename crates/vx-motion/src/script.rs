//! Grafik-Skripte (Rhai): Claude bzw. der Nutzer schreibt `fn frame(c)`, das für jede Zeit eine
//! Szene baut, und optional `fn params()`, das bearbeitbare Einstellungen meldet (Inspector-Regler,
//! keyframefähig). Abgeschottet: kein Datei-/Netzzugriff, kein Modul-Import, Rechenschritte und
//! Größen begrenzt – ein fehlerhaftes Skript kann die App nicht aufhalten.
//!
//! Bausteine (Kurzfassung, ausführlich in `API_DOC`): rect, circle, ellipse, line, polygon, star,
//! path().move_to/line_to/quad_to/cubic_to/close, text, group; Stil fill/stroke/trim/dash; Effekte
//! blur/glow/shadow; Transform at/translate/rotate/scale/pivot; opacity, blend, mask. Hilfen ease,
//! spring, lerp, clamp, progress, rgba/hex/hsl/mix, rand, noise.

use crate::ease;
use crate::path;
use crate::scene::*;
use rhai::{AST, Array, Dynamic, Engine, EvalAltResult, ImmutableString, Map, Scope};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use vx_core::model::ParamValue;

type Res<T> = Result<T, Box<EvalAltResult>>;

/// Beschreibung der Skript-Bausteine für Claude (Werkzeug `vx_motion_api`) und Menschen.
pub const API_DOC: &str = include_str!("../API.md");

/// Grenzen gegen Endlosschleifen und Speicherfresser (je Bild).
const MAX_OPERATIONS: u64 = 3_000_000;
const MAX_NODES: usize = 20_000;

#[derive(Debug, Clone, PartialEq, thiserror::Error, Serialize)]
#[error("{message} (Zeile {line}, Spalte {column})")]
#[serde(rename_all = "camelCase")]
pub struct ScriptError {
    pub message: String,
    /// 0 = keine Zeile bekannt.
    pub line: usize,
    pub column: usize,
}

impl ScriptError {
    fn from_rhai(e: &EvalAltResult) -> Self {
        let pos = e.position();
        ScriptError {
            message: e.to_string(),
            line: pos.line().unwrap_or(0),
            column: pos.position().unwrap_or(0),
        }
    }

    fn plain(message: impl Into<String>) -> Self {
        ScriptError {
            message: message.into(),
            line: 0,
            column: 0,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ParamKind {
    Number,
    Color,
    Text,
    Bool,
    Vec2,
    /// Auswahl aus `options` (Text).
    Choice,
}

/// Eine Einstellung, die das Skript meldet (wird zum Regler im Inspector).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ParamDecl {
    pub name: String,
    pub kind: ParamKind,
    pub default: ParamValue,
    pub label: Option<String>,
    pub min: Option<f64>,
    pub max: Option<f64>,
    pub step: Option<f64>,
    pub options: Vec<String>,
}

/// Ein Ton, den das Skript zu seiner Bewegung meldet (`fn sfx(c)`): Zeitpunkt des Ereignisses in
/// Sekunden ab Clipanfang, Sound-Kennung (`whoosh`, `pop` … oder eine Kennung aus der Sound-Liste),
/// Pegel in dB. Wo genau der Sound liegt (Whoosh mit der Spitze auf dem Ereignis), entscheidet
/// der, der ihn einsetzt.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SoundCue {
    pub at: f64,
    pub sound: String,
    pub gain_db: f64,
}

/// Höchstzahl gemeldeter Töne je Clip.
const MAX_SOUNDS: usize = 200;

/// Übersetztes Skript mit eigener, fertig eingerichteter Rhai-Umgebung.
pub struct MotionScript {
    engine: Engine,
    ast: AST,
    params: Vec<ParamDecl>,
}

impl std::fmt::Debug for MotionScript {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("MotionScript")
            .field("params", &self.params)
            .finish()
    }
}

impl MotionScript {
    /// Übersetzt `source` und liest `params()`. Fehler mit Zeile/Spalte.
    pub fn compile(source: &str) -> Result<Self, ScriptError> {
        let engine = make_engine();
        let ast = engine
            .compile(source)
            .map_err(|e| ScriptError::from_rhai(&EvalAltResult::from(e)))?;
        if !ast
            .iter_functions()
            .any(|f| f.name == "frame" && f.params.len() == 1)
        {
            return Err(ScriptError::plain(
                "Das Skript braucht eine Funktion `fn frame(c)`.",
            ));
        }
        let params = if ast
            .iter_functions()
            .any(|f| f.name == "params" && f.params.is_empty())
        {
            let value: Dynamic = engine
                .call_fn(&mut Scope::new(), &ast, "params", ())
                .map_err(|e| ScriptError::from_rhai(&e))?;
            parse_params(value)?
        } else {
            Vec::new()
        };
        Ok(MotionScript {
            engine,
            ast,
            params,
        })
    }

    pub fn params(&self) -> &[ParamDecl] {
        &self.params
    }

    /// Szene zur Zeit `t` (Sekunden ab Clipanfang) eines Clips der Länge `duration`, Bildgröße
    /// `width` × `height`, mit den aktuellen Werten (fehlende = Standard des Skripts).
    /// `measure()` setzt dabei nur mit Inter – zum Zeichnen `build_with` nehmen.
    pub fn build(
        &self,
        t: f64,
        duration: f64,
        width: u32,
        height: u32,
        values: &HashMap<String, ParamValue>,
    ) -> Result<Scene, ScriptError> {
        self.build_scene(t, duration, width, height, values)
    }

    /// Wie `build`, aber `measure()` misst mit den Schriften von `renderer` (dem, der die Szene
    /// danach zeichnet) – gemessen = gezeichnet.
    pub fn build_with(
        &self,
        t: f64,
        duration: f64,
        width: u32,
        height: u32,
        values: &HashMap<String, ParamValue>,
        renderer: &mut crate::Renderer,
    ) -> Result<Scene, ScriptError> {
        renderer.lend_text(|| self.build_scene(t, duration, width, height, values))
    }

    /// Hat das Skript `fn sfx(c)`?
    pub fn has_sounds(&self) -> bool {
        self.ast
            .iter_functions()
            .any(|f| f.name == "sfx" && f.params.len() == 1)
    }

    /// Töne zur Bewegung aus `fn sfx(c)` (gleicher Kontext wie `frame`, `c.t` = 0), nach Zeit
    /// sortiert; ohne `sfx` leer. Einträge: `#{ at, sound, gain }` (gain in dB, fehlt = 0).
    pub fn sounds(
        &self,
        duration: f64,
        width: u32,
        height: u32,
        values: &HashMap<String, ParamValue>,
    ) -> Result<Vec<SoundCue>, ScriptError> {
        if !self.has_sounds() {
            return Ok(Vec::new());
        }
        let c = self.context(0.0, duration, width, height, values);
        let out: Dynamic = self
            .engine
            .call_fn(&mut Scope::new(), &self.ast, "sfx", (Dynamic::from_map(c),))
            .map_err(|e| ScriptError::from_rhai(&e))?;
        let err = |m: &str| ScriptError::plain(format!("sfx(): {m}"));
        let list = if out.is_unit() {
            Array::new()
        } else {
            out.try_cast::<Array>()
                .ok_or_else(|| err("muss eine Liste von #{ at, sound, gain } liefern"))?
        };
        let mut cues = Vec::new();
        for item in flatten(list) {
            let map = item
                .try_cast::<Map>()
                .ok_or_else(|| err("jeder Eintrag ist eine Map #{ at, sound, gain }"))?;
            let at = map
                .get("at")
                .and_then(|d| as_num(d).ok())
                .filter(|x| x.is_finite())
                .ok_or_else(|| err("`at` (Sekunden) fehlt"))?;
            let sound = map
                .get("sound")
                .and_then(|d| d.clone().into_immutable_string().ok())
                .map(|s| s.to_string())
                .filter(|s| !s.is_empty())
                .ok_or_else(|| err("`sound` fehlt"))?;
            let gain_db = map
                .get("gain")
                .and_then(|d| as_num(d).ok())
                .unwrap_or(0.0)
                .clamp(-60.0, 24.0);
            // Töne außerhalb des Clips gehören nicht zu ihm.
            if at < 0.0 || at > duration {
                continue;
            }
            cues.push(SoundCue { at, sound, gain_db });
            if cues.len() > MAX_SOUNDS {
                return Err(err(&format!("höchstens {MAX_SOUNDS} Töne")));
            }
        }
        cues.sort_by(|a, b| a.at.total_cmp(&b.at));
        Ok(cues)
    }

    /// Kontext `c` für `frame`/`sfx`.
    fn context(
        &self,
        t: f64,
        duration: f64,
        width: u32,
        height: u32,
        values: &HashMap<String, ParamValue>,
    ) -> Map {
        let mut p = Map::new();
        for decl in &self.params {
            let v = values
                .get(&decl.name)
                .filter(|v| fits(decl.kind, v))
                .unwrap_or(&decl.default);
            p.insert(decl.name.as_str().into(), to_dynamic(v));
        }
        let mut c = Map::new();
        c.insert("t".into(), Dynamic::from_float(t));
        c.insert("duration".into(), Dynamic::from_float(duration));
        c.insert("width".into(), Dynamic::from_float(f64::from(width)));
        c.insert("height".into(), Dynamic::from_float(f64::from(height)));
        let progress = if duration > 0.0 {
            (t / duration).clamp(0.0, 1.0)
        } else {
            0.0
        };
        c.insert("progress".into(), Dynamic::from_float(progress));
        c.insert("p".into(), Dynamic::from_map(p));
        c
    }

    fn build_scene(
        &self,
        t: f64,
        duration: f64,
        width: u32,
        height: u32,
        values: &HashMap<String, ParamValue>,
    ) -> Result<Scene, ScriptError> {
        let c = self.context(t, duration, width, height, values);
        let out: Dynamic = self
            .engine
            .call_fn(
                &mut Scope::new(),
                &self.ast,
                "frame",
                (Dynamic::from_map(c),),
            )
            .map_err(|e| ScriptError::from_rhai(&e))?;
        let nodes = result_nodes(out)?;
        let count: usize = nodes.iter().map(count_nodes).sum();
        if count > MAX_NODES {
            return Err(ScriptError::plain(format!(
                "Zu viele Elemente ({count}, höchstens {MAX_NODES})."
            )));
        }
        Ok(Scene {
            width,
            height,
            nodes,
        })
    }
}

/// Verschachtelte Listen auflösen, `()` (aus `if` ohne `else`) auslassen.
fn flatten(list: Array) -> Vec<Dynamic> {
    let mut out = Vec::new();
    for item in list {
        if item.is_unit() {
            continue;
        }
        if item.is_array() {
            out.extend(flatten(item.cast::<Array>()));
        } else {
            out.push(item);
        }
    }
    out
}

fn count_nodes(n: &Node) -> usize {
    match n {
        Node::Group(g) => 1 + g.children.iter().map(count_nodes).sum::<usize>(),
        _ => 1,
    }
}

fn fits(kind: ParamKind, v: &ParamValue) -> bool {
    matches!(
        (kind, v),
        (ParamKind::Number, ParamValue::Number(_))
            | (ParamKind::Bool, ParamValue::Bool(_))
            | (ParamKind::Text | ParamKind::Choice, ParamValue::Text(_))
            | (ParamKind::Vec2, ParamValue::Vec2(_))
            | (ParamKind::Color, ParamValue::Color(_))
    )
}

fn to_dynamic(v: &ParamValue) -> Dynamic {
    let arr =
        |xs: &[f64]| Dynamic::from_array(xs.iter().map(|x| Dynamic::from_float(*x)).collect());
    match v {
        ParamValue::Number(x) => Dynamic::from_float(*x),
        ParamValue::Bool(b) => Dynamic::from_bool(*b),
        ParamValue::Text(s) => Dynamic::from(s.clone()),
        ParamValue::Vec2(xy) => arr(xy),
        ParamValue::Color(c) => arr(c),
        ParamValue::Points(ps) => Dynamic::from_array(ps.iter().map(|p| arr(p)).collect()),
    }
}

fn parse_params(value: Dynamic) -> Result<Vec<ParamDecl>, ScriptError> {
    let err = |m: String| ScriptError::plain(format!("params(): {m}"));
    let list = value
        .try_cast::<Array>()
        .ok_or_else(|| err("muss eine Liste von #{ name, type, value } liefern".into()))?;
    let mut out: Vec<ParamDecl> = Vec::new();
    for item in list {
        let map = item
            .try_cast::<Map>()
            .ok_or_else(|| err("jeder Eintrag ist eine Map #{…}".into()))?;
        let get = |k: &str| map.get(k).cloned();
        let name = get("name")
            .and_then(|d| d.into_immutable_string().ok())
            .map(|s| s.to_string())
            .filter(|s| !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '_'))
            .ok_or_else(
                || err("`name` fehlt oder enthält andere Zeichen als a–z, 0–9, _".into()),
            )?;
        if out.iter().any(|d| d.name == name) {
            return Err(err(format!("`{name}` doppelt")));
        }
        let kind = match get("type")
            .and_then(|d| d.into_immutable_string().ok())
            .as_deref()
        {
            Some("number") => ParamKind::Number,
            Some("color") => ParamKind::Color,
            Some("text") => ParamKind::Text,
            Some("bool") => ParamKind::Bool,
            Some("vec2") => ParamKind::Vec2,
            Some("choice") => ParamKind::Choice,
            other => {
                return Err(err(format!(
                    "`{name}`: type {other:?} – erlaubt: number, color, text, bool, vec2, choice"
                )));
            }
        };
        let num = |k: &str| get(k).and_then(|d| as_num(&d).ok());
        let options: Vec<String> = get("options")
            .and_then(|d| d.try_cast::<Array>())
            .map(|a| {
                a.into_iter()
                    .filter_map(|d| d.into_immutable_string().ok())
                    .map(|s| s.to_string())
                    .collect()
            })
            .unwrap_or_default();
        // `default` ist in Rhai ein reserviertes Wort – der Startwert heißt `value` ("default" in
        // Anführungszeichen geht auch).
        let raw = get("value")
            .or_else(|| get("default"))
            .unwrap_or(Dynamic::UNIT);
        let default = match kind {
            ParamKind::Number => ParamValue::Number(as_num(&raw).unwrap_or(0.0)),
            ParamKind::Bool => ParamValue::Bool(raw.as_bool().unwrap_or(false)),
            ParamKind::Text => ParamValue::Text(
                raw.into_immutable_string()
                    .map(|s| s.to_string())
                    .unwrap_or_default(),
            ),
            ParamKind::Choice => ParamValue::Text(
                raw.into_immutable_string()
                    .map(|s| s.to_string())
                    .ok()
                    .or_else(|| options.first().cloned())
                    .unwrap_or_default(),
            ),
            ParamKind::Vec2 => {
                let v = nums(&raw).unwrap_or_default();
                ParamValue::Vec2([
                    v.first().copied().unwrap_or(0.0),
                    v.get(1).copied().unwrap_or(0.0),
                ])
            }
            ParamKind::Color => {
                let c = color_of(&raw).map_err(|e| err(format!("`{name}`: {e}")))?;
                ParamValue::Color(c.map(f64::from))
            }
        };
        if kind == ParamKind::Choice && options.is_empty() {
            return Err(err(format!("`{name}`: choice braucht `options`")));
        }
        out.push(ParamDecl {
            name,
            kind,
            default,
            label: get("label")
                .and_then(|d| d.into_immutable_string().ok())
                .map(|s| s.to_string()),
            min: num("min"),
            max: num("max"),
            step: num("step"),
            options,
        });
    }
    Ok(out)
}

// ---- Werte ---------------------------------------------------------------------------

fn as_num(d: &Dynamic) -> Res<f64> {
    d.as_float()
        .or_else(|_| d.as_int().map(|i| i as f64))
        .map_err(|t| format!("Zahl erwartet, nicht {t}").into())
}

fn f(d: &Dynamic) -> Res<f32> {
    as_num(d).map(|v| v as f32)
}

fn nums(d: &Dynamic) -> Res<Vec<f64>> {
    let arr = d
        .clone()
        .try_cast::<Array>()
        .ok_or("Liste von Zahlen erwartet")?;
    arr.iter().map(as_num).collect()
}

/// Farbe aus "#rgb", "#rrggbb", "#rrggbbaa", Namen oder Liste [r, g, b(, a)] (0…1; Werte > 1 = 0…255).
fn color_of(d: &Dynamic) -> Res<Color> {
    if let Ok(s) = d.clone().into_immutable_string() {
        return parse_hex(&s)
            .ok_or_else(|| format!("Farbe \"{s}\" unbekannt (z. B. \"#ff8800\")").into());
    }
    let v = nums(d).map_err(|_| "Farbe: \"#rrggbb\" oder [r, g, b, a] erwartet")?;
    if !(3..=4).contains(&v.len()) {
        return Err("Farbe: 3 oder 4 Werte erwartet".into());
    }
    let scale = if v.iter().take(3).any(|x| *x > 1.0) {
        255.0
    } else {
        1.0
    };
    let a = v
        .get(3)
        .copied()
        .map_or(1.0, |a| if a > 1.0 { a / 255.0 } else { a });
    Ok([
        (v[0] / scale) as f32,
        (v[1] / scale) as f32,
        (v[2] / scale) as f32,
        a as f32,
    ])
}

fn parse_hex(s: &str) -> Option<Color> {
    match s.trim().to_ascii_lowercase().as_str() {
        "white" => return Some([1.0, 1.0, 1.0, 1.0]),
        "black" => return Some([0.0, 0.0, 0.0, 1.0]),
        "transparent" => return Some([0.0, 0.0, 0.0, 0.0]),
        _ => {}
    }
    let h = s.trim().strip_prefix('#')?;
    let digit = |i: usize, len: usize| u8::from_str_radix(h.get(i..i + len)?, 16).ok();
    let (r, g, b, a) = match h.len() {
        3 => (digit(0, 1)? * 17, digit(1, 1)? * 17, digit(2, 1)? * 17, 255),
        6 => (digit(0, 2)?, digit(2, 2)?, digit(4, 2)?, 255),
        8 => (digit(0, 2)?, digit(2, 2)?, digit(4, 2)?, digit(6, 2)?),
        _ => return None,
    };
    Some([r, g, b, a].map(|v| f32::from(v) / 255.0))
}

fn hsl(h: f64, s: f64, l: f64) -> Color {
    let h = h.rem_euclid(360.0) / 60.0;
    let c = (1.0 - (2.0 * l - 1.0).abs()) * s;
    let x = c * (1.0 - (h % 2.0 - 1.0).abs());
    let (r, g, b) = match h as i32 {
        0 => (c, x, 0.0),
        1 => (x, c, 0.0),
        2 => (0.0, c, x),
        3 => (0.0, x, c),
        4 => (x, 0.0, c),
        _ => (c, 0.0, x),
    };
    let m = l - c / 2.0;
    [(r + m) as f32, (g + m) as f32, (b + m) as f32, 1.0]
}

/// Zahl mit `decimals` Nachkommastellen, Tausender mit `sep` gruppiert (leer = ohne).
fn format_number(x: f64, decimals: usize, sep: &str) -> String {
    let text = format!("{:.*}", decimals, x);
    let (sign, rest) = text
        .strip_prefix('-')
        .map_or(("", text.as_str()), |r| ("-", r));
    let (int, frac) = rest
        .split_once('.')
        .map_or((rest, None), |(i, f)| (i, Some(f)));
    let mut grouped = String::new();
    for (i, ch) in int.chars().enumerate() {
        if i > 0 && (int.len() - i) % 3 == 0 {
            grouped.push_str(sep);
        }
        grouped.push(ch);
    }
    match frac {
        Some(f) => format!("{sign}{grouped}.{f}"),
        None => format!("{sign}{grouped}"),
    }
}

fn color_dyn(c: Color) -> Dynamic {
    Dynamic::from_array(
        c.iter()
            .map(|v| Dynamic::from_float(f64::from(*v)))
            .collect(),
    )
}

/// Verlauf als eigener Typ (für fill/stroke).
#[derive(Debug, Clone)]
struct P(Paint);

fn stops_of(d: &Dynamic) -> Res<Vec<(f32, Color)>> {
    let arr = d
        .clone()
        .try_cast::<Array>()
        .ok_or("Stopps: [[0, \"#fff\"], [1, \"#000\"]] erwartet")?;
    arr.iter()
        .map(|s| {
            let pair = s
                .clone()
                .try_cast::<Array>()
                .ok_or("Stopp: [Lage, Farbe] erwartet")?;
            if pair.len() != 2 {
                return Err("Stopp: [Lage, Farbe] erwartet".into());
            }
            Ok((f(&pair[0])?, color_of(&pair[1])?))
        })
        .collect()
}

fn paint_of(d: &Dynamic) -> Res<Paint> {
    if let Some(p) = d.clone().try_cast::<P>() {
        return Ok(p.0);
    }
    Ok(Paint::Solid {
        color: color_of(d)?,
    })
}

// ---- Knoten-Baukasten ------------------------------------------------------------------

/// Knoten im Bau: Transform als Lage/Drehung/Größe um einen Drehpunkt (wie in Grafikprogrammen),
/// erst beim Abschließen zur Matrix.
#[derive(Debug, Clone)]
struct N {
    node: Node,
    pos: [f32; 2],
    rot: f32,
    scale: [f32; 2],
    pivot: Option<[f32; 2]>,
}

impl N {
    fn new(node: Node) -> Self {
        N {
            node,
            pos: [0.0, 0.0],
            rot: 0.0,
            scale: [1.0, 1.0],
            pivot: None,
        }
    }

    fn shape(path: Vec<PathOp>) -> Self {
        N::new(Node::Shape(Shape {
            common: Common::default(),
            path,
            fill: Some(Paint::Solid {
                color: [1.0, 1.0, 1.0, 1.0],
            }),
            stroke: None,
            trim: None,
            even_odd: false,
        }))
    }

    /// Fertiger Knoten: M = Lage · Drehpunkt · Drehung · Größe · −Drehpunkt · eigene Matrix.
    fn finish(self) -> Node {
        let mut node = self.node;
        // Standard-Drehpunkt: Mitte der Form (drehen/skalieren „aus der Mitte“); Text/Gruppe: Ursprung.
        let pivot = self.pivot.unwrap_or_else(|| match &node {
            Node::Shape(s) => path::to_tiny(&s.path)
                .map(|p| {
                    let b = p.bounds();
                    [(b.left() + b.right()) / 2.0, (b.top() + b.bottom()) / 2.0]
                })
                .unwrap_or([0.0, 0.0]),
            _ => [0.0, 0.0],
        });
        let (s, c) = self.rot.to_radians().sin_cos();
        let [sx, sy] = self.scale;
        let rs = [c * sx, s * sx, -s * sy, c * sy, 0.0, 0.0];
        let around = concat(
            [
                1.0,
                0.0,
                0.0,
                1.0,
                pivot[0] + self.pos[0],
                pivot[1] + self.pos[1],
            ],
            concat(rs, [1.0, 0.0, 0.0, 1.0, -pivot[0], -pivot[1]]),
        );
        let common = node.common_mut();
        common.matrix = concat(around, common.matrix);
        node
    }

    fn shape_mut(&mut self) -> Res<&mut Shape> {
        match &mut self.node {
            Node::Shape(s) => Ok(s),
            _ => Err("nur für Formen (rect, circle, path …)".into()),
        }
    }

    fn text_mut(&mut self) -> Res<&mut TextNode> {
        match &mut self.node {
            Node::Text(t) => Ok(t),
            _ => Err("nur für text(…)".into()),
        }
    }

    fn path_push(mut self, op: PathOp) -> Res<Self> {
        self.shape_mut()?.path.push(op);
        Ok(self)
    }

    /// Als Gruppe (für Masken an Formen/Texten wird automatisch eine Gruppe darum gelegt).
    fn into_group(self) -> Group {
        match self.node {
            Node::Group(g)
                if self.pos == [0.0, 0.0] && self.rot == 0.0 && self.scale == [1.0, 1.0] =>
            {
                g
            }
            _ => Group {
                children: vec![self.finish()],
                ..Group::default()
            },
        }
    }
}

fn nodes_of(d: Dynamic) -> Res<Vec<Node>> {
    if let Some(n) = d.clone().try_cast::<N>() {
        return Ok(vec![n.finish()]);
    }
    let arr = d
        .try_cast::<Array>()
        .ok_or("Element oder Liste von Elementen erwartet")?;
    let mut out = Vec::with_capacity(arr.len());
    for item in arr {
        if item.is_unit() {
            continue; // z. B. aus `if` ohne `else`
        }
        out.extend(nodes_of(item)?);
    }
    Ok(out)
}

fn result_nodes(d: Dynamic) -> Result<Vec<Node>, ScriptError> {
    if d.is_unit() {
        return Ok(Vec::new());
    }
    nodes_of(d).map_err(|e| ScriptError::plain(format!("frame() muss Elemente liefern: {e}")))
}

fn make_engine() -> Engine {
    let mut e = Engine::new();
    e.set_max_operations(MAX_OPERATIONS);
    e.set_max_call_levels(48);
    // Rhai-Standard (64, 32) reicht für lange Methodenketten nicht (`rect(…).fill(…)…` zählt je Aufruf);
    // 128/96 parst in Release mit 1 MB Stack (WASM) noch sicher.
    e.set_max_expr_depths(128, 96);
    e.set_max_string_size(100_000);
    e.set_max_array_size(50_000);
    e.set_max_map_size(10_000);
    // Kein Laden fremder Module, keine Ausgabe auf die Konsole.
    e.set_module_resolver(rhai::module_resolvers::DummyModuleResolver::new());
    e.on_print(|_| {});
    e.on_debug(|_, _, _| {});

    e.register_type_with_name::<N>("Element");
    e.register_type_with_name::<P>("Verlauf");

    // Formen
    e.register_fn(
        "rect",
        |x: Dynamic, y: Dynamic, w: Dynamic, h: Dynamic| -> Res<N> {
            Ok(N::shape(path::rect(f(&x)?, f(&y)?, f(&w)?, f(&h)?, 0.0)))
        },
    );
    e.register_fn(
        "rect",
        |x: Dynamic, y: Dynamic, w: Dynamic, h: Dynamic, r: Dynamic| -> Res<N> {
            Ok(N::shape(path::rect(f(&x)?, f(&y)?, f(&w)?, f(&h)?, f(&r)?)))
        },
    );
    e.register_fn("circle", |x: Dynamic, y: Dynamic, r: Dynamic| -> Res<N> {
        let r = f(&r)?;
        Ok(N::shape(path::ellipse(f(&x)?, f(&y)?, r, r)))
    });
    e.register_fn(
        "ellipse",
        |x: Dynamic, y: Dynamic, rx: Dynamic, ry: Dynamic| -> Res<N> {
            Ok(N::shape(path::ellipse(f(&x)?, f(&y)?, f(&rx)?, f(&ry)?)))
        },
    );
    e.register_fn(
        "line",
        |x1: Dynamic, y1: Dynamic, x2: Dynamic, y2: Dynamic| -> Res<N> {
            let mut n = N::shape(path::line(f(&x1)?, f(&y1)?, f(&x2)?, f(&y2)?));
            // Linien haben keine Fläche: standardmäßig weiße Kontur statt Füllung.
            let s = n.shape_mut()?;
            s.fill = None;
            s.stroke = Some(Stroke {
                paint: Paint::Solid {
                    color: [1.0, 1.0, 1.0, 1.0],
                },
                width: 4.0,
                cap: Cap::Round,
                join: Join::Round,
                dash: vec![],
                dash_offset: 0.0,
            });
            Ok(n)
        },
    );
    e.register_fn(
        "polygon",
        |x: Dynamic, y: Dynamic, n: i64, r: Dynamic| -> Res<N> {
            Ok(N::shape(path::polygon(
                f(&x)?,
                f(&y)?,
                n.clamp(3, 1000) as u32,
                f(&r)?,
                None,
            )))
        },
    );
    e.register_fn(
        "star",
        |x: Dynamic, y: Dynamic, n: i64, ro: Dynamic, ri: Dynamic| -> Res<N> {
            Ok(N::shape(path::polygon(
                f(&x)?,
                f(&y)?,
                n.clamp(3, 1000) as u32,
                f(&ro)?,
                Some(f(&ri)?),
            )))
        },
    );
    e.register_fn("path", || N::shape(Vec::new()));
    e.register_fn("move_to", |n: N, x: Dynamic, y: Dynamic| -> Res<N> {
        n.path_push(PathOp::Move {
            x: f(&x)?,
            y: f(&y)?,
        })
    });
    e.register_fn("line_to", |n: N, x: Dynamic, y: Dynamic| -> Res<N> {
        n.path_push(PathOp::Line {
            x: f(&x)?,
            y: f(&y)?,
        })
    });
    e.register_fn(
        "quad_to",
        |n: N, x1: Dynamic, y1: Dynamic, x: Dynamic, y: Dynamic| -> Res<N> {
            n.path_push(PathOp::Quad {
                x1: f(&x1)?,
                y1: f(&y1)?,
                x: f(&x)?,
                y: f(&y)?,
            })
        },
    );
    e.register_fn(
        "cubic_to",
        |n: N,
         x1: Dynamic,
         y1: Dynamic,
         x2: Dynamic,
         y2: Dynamic,
         x: Dynamic,
         y: Dynamic|
         -> Res<N> {
            n.path_push(PathOp::Cubic {
                x1: f(&x1)?,
                y1: f(&y1)?,
                x2: f(&x2)?,
                y2: f(&y2)?,
                x: f(&x)?,
                y: f(&y)?,
            })
        },
    );
    e.register_fn("close", |n: N| n.path_push(PathOp::Close));

    // Stil von Formen
    e.register_fn("fill", |mut n: N, p: Dynamic| -> Res<N> {
        n.shape_mut()?.fill = Some(paint_of(&p)?);
        Ok(n)
    });
    e.register_fn("no_fill", |mut n: N| -> Res<N> {
        n.shape_mut()?.fill = None;
        Ok(n)
    });
    e.register_fn("stroke", |mut n: N, p: Dynamic, w: Dynamic| -> Res<N> {
        let (paint, width) = (paint_of(&p)?, f(&w)?);
        let s = n.shape_mut()?;
        match &mut s.stroke {
            Some(st) => {
                st.paint = paint;
                st.width = width;
            }
            None => {
                s.stroke = Some(Stroke {
                    paint,
                    width,
                    cap: Cap::Round,
                    join: Join::Round,
                    dash: vec![],
                    dash_offset: 0.0,
                })
            }
        }
        Ok(n)
    });
    e.register_fn("cap", |mut n: N, c: &str| -> Res<N> {
        let cap = match c {
            "butt" => Cap::Butt,
            "square" => Cap::Square,
            "round" => Cap::Round,
            _ => return Err("cap: \"butt\", \"round\" oder \"square\"".into()),
        };
        if let Some(st) = &mut n.shape_mut()?.stroke {
            st.cap = cap;
        }
        Ok(n)
    });
    e.register_fn("join", |mut n: N, j: &str| -> Res<N> {
        let join = match j {
            "miter" => Join::Miter,
            "bevel" => Join::Bevel,
            "round" => Join::Round,
            _ => return Err("join: \"miter\", \"round\" oder \"bevel\"".into()),
        };
        if let Some(st) = &mut n.shape_mut()?.stroke {
            st.join = join;
        }
        Ok(n)
    });
    e.register_fn("dash", |mut n: N, d: Dynamic, offset: Dynamic| -> Res<N> {
        let dash: Vec<f32> = nums(&d)?.into_iter().map(|v| v.max(0.0) as f32).collect();
        let off = f(&offset)?;
        if let Some(st) = &mut n.shape_mut()?.stroke {
            st.dash = dash;
            st.dash_offset = off;
        }
        Ok(n)
    });
    e.register_fn("trim", |mut n: N, a: Dynamic, b: Dynamic| -> Res<N> {
        let (a, b) = (f(&a)?, f(&b)?);
        n.shape_mut()?.trim = Some([a, b]);
        Ok(n)
    });
    e.register_fn("even_odd", |mut n: N| -> Res<N> {
        n.shape_mut()?.even_odd = true;
        Ok(n)
    });

    // Text
    e.register_fn("text", |s: ImmutableString| {
        N::new(Node::Text(TextNode {
            text: s.to_string(),
            ..TextNode::default()
        }))
    });
    // Textmaß (gleiches Layout wie beim Zeichnen): #{w, h} des Zeilenkastens in Pixeln.
    fn measured(t: &TextNode) -> Map {
        let (w, h) = crate::render::measure_text(t);
        let mut m = Map::new();
        m.insert("w".into(), Dynamic::from_float(f64::from(w)));
        m.insert("h".into(), Dynamic::from_float(f64::from(h)));
        m
    }
    fn measure_args(s: &str, size: &Dynamic, weight: i64, font: &str) -> Res<Map> {
        Ok(measured(&TextNode {
            text: s.to_owned(),
            size: f(size)?.clamp(1.0, 2000.0),
            weight: weight.clamp(100, 900) as u16,
            font: font.to_owned(),
            ..TextNode::default()
        }))
    }
    e.register_fn("measure", |s: &str, size: Dynamic| -> Res<Map> {
        measure_args(
            s,
            &size,
            i64::from(TextNode::default().weight),
            vx_text::DEFAULT_FONT,
        )
    });
    e.register_fn(
        "measure",
        |s: &str, size: Dynamic, weight: i64| -> Res<Map> {
            measure_args(s, &size, weight, vx_text::DEFAULT_FONT)
        },
    );
    e.register_fn(
        "measure",
        |s: &str, size: Dynamic, weight: i64, font: &str| -> Res<Map> {
            measure_args(s, &size, weight, font)
        },
    );
    // Ein fertiger Text-Knoten (mit Abstand, Zeilenhöhe … wie gezeichnet).
    e.register_fn("measure", |mut n: N| -> Res<Map> {
        Ok(measured(n.text_mut()?))
    });
    e.register_fn("size", |mut n: N, v: Dynamic| -> Res<N> {
        n.text_mut()?.size = f(&v)?.clamp(1.0, 2000.0);
        Ok(n)
    });
    e.register_fn("font", |mut n: N, v: &str| -> Res<N> {
        n.text_mut()?.font = v.to_owned();
        Ok(n)
    });
    e.register_fn("weight", |mut n: N, v: i64| -> Res<N> {
        n.text_mut()?.weight = v.clamp(100, 900) as u16;
        Ok(n)
    });
    e.register_fn("italic", |mut n: N, v: bool| -> Res<N> {
        n.text_mut()?.italic = v;
        Ok(n)
    });
    e.register_fn("color", |mut n: N, c: Dynamic| -> Res<N> {
        let c = color_of(&c)?;
        n.text_mut()?.color = c;
        Ok(n)
    });
    e.register_fn("align", |mut n: N, a: &str| -> Res<N> {
        if !matches!(a, "left" | "center" | "right") {
            return Err("align: \"left\", \"center\" oder \"right\"".into());
        }
        n.text_mut()?.align = a.to_owned();
        Ok(n)
    });
    e.register_fn("spacing", |mut n: N, v: Dynamic| -> Res<N> {
        n.text_mut()?.letter_spacing = f(&v)?;
        Ok(n)
    });
    e.register_fn("line_height", |mut n: N, v: Dynamic| -> Res<N> {
        n.text_mut()?.line_height = f(&v)?.max(0.1);
        Ok(n)
    });
    e.register_fn("outline", |mut n: N, w: Dynamic, c: Dynamic| -> Res<N> {
        let (w, c) = (f(&w)?, color_of(&c)?);
        let t = n.text_mut()?;
        t.stroke_width = w.max(0.0);
        t.stroke_color = c;
        Ok(n)
    });
    e.register_fn("anchor", |mut n: N, ax: Dynamic, ay: Dynamic| -> Res<N> {
        let (ax, ay) = (f(&ax)?, f(&ay)?);
        n.text_mut()?.anchor = [ax, ay];
        Ok(n)
    });
    e.register_fn("typed", |mut n: N, count: Dynamic| -> Res<N> {
        let c = as_num(&count)?.max(0.0).floor() as u32;
        n.text_mut()?.visible_chars = Some(c);
        Ok(n)
    });

    // Gruppen und Masken
    e.register_fn("group", || N::new(Node::Group(Group::default())));
    e.register_fn("group", |children: Array| -> Res<N> {
        Ok(N::new(Node::Group(Group {
            children: nodes_of(Dynamic::from_array(children))?,
            ..Group::default()
        })))
    });
    e.register_fn("add", |mut n: N, child: Dynamic| -> Res<N> {
        let kids = nodes_of(child)?;
        match &mut n.node {
            Node::Group(g) => g.children.extend(kids),
            _ => return Err("add(…) nur an group()".into()),
        }
        Ok(n)
    });
    for (name, mode) in [
        ("mask", MaskMode::Alpha),
        ("mask_invert", MaskMode::Invert),
        ("mask_luma", MaskMode::Luma),
    ] {
        e.register_fn(name, move |n: N, m: N| -> N {
            let mut g = n.into_group();
            g.mask = Some(Box::new(m.finish()));
            g.mask_mode = mode;
            N::new(Node::Group(g))
        });
    }

    // Für alle Elemente: Deckkraft, Mischung, Effekte, Transform
    e.register_fn("opacity", |mut n: N, v: Dynamic| -> Res<N> {
        n.node.common_mut().opacity = f(&v)?.clamp(0.0, 1.0);
        Ok(n)
    });
    e.register_fn("blend", |mut n: N, b: &str| -> Res<N> {
        n.node.common_mut().blend = match b {
            "normal" => Blend::Normal,
            "multiply" => Blend::Multiply,
            "screen" => Blend::Screen,
            "overlay" => Blend::Overlay,
            "darken" => Blend::Darken,
            "lighten" => Blend::Lighten,
            "colorDodge" => Blend::ColorDodge,
            "colorBurn" => Blend::ColorBurn,
            "hardLight" => Blend::HardLight,
            "softLight" => Blend::SoftLight,
            "difference" => Blend::Difference,
            "exclusion" => Blend::Exclusion,
            "add" => Blend::Add,
            _ => return Err(format!("blend \"{b}\" unbekannt").into()),
        };
        Ok(n)
    });
    e.register_fn("backdrop", |mut n: N, r: Dynamic| -> Res<N> {
        n.node.common_mut().backdrop = f(&r)?.clamp(0.0, 500.0);
        Ok(n)
    });
    e.register_fn("blur", |mut n: N, r: Dynamic| -> Res<N> {
        let r = f(&r)?.clamp(0.0, 500.0);
        n.node.common_mut().effects.push(Effect::Blur { radius: r });
        Ok(n)
    });
    e.register_fn("glow", |mut n: N, r: Dynamic, c: Dynamic| -> Res<N> {
        let (r, c) = (f(&r)?.clamp(0.0, 500.0), color_of(&c)?);
        n.node.common_mut().effects.push(Effect::Glow {
            radius: r,
            color: c,
            strength: 1.0,
        });
        Ok(n)
    });
    e.register_fn(
        "glow",
        |mut n: N, r: Dynamic, c: Dynamic, s: Dynamic| -> Res<N> {
            let (r, c, s) = (f(&r)?.clamp(0.0, 500.0), color_of(&c)?, f(&s)?);
            n.node.common_mut().effects.push(Effect::Glow {
                radius: r,
                color: c,
                strength: s,
            });
            Ok(n)
        },
    );
    e.register_fn(
        "shadow",
        |mut n: N, dx: Dynamic, dy: Dynamic, b: Dynamic, c: Dynamic| -> Res<N> {
            let eff = Effect::Shadow {
                dx: f(&dx)?,
                dy: f(&dy)?,
                blur: f(&b)?.clamp(0.0, 500.0),
                color: color_of(&c)?,
            };
            n.node.common_mut().effects.push(eff);
            Ok(n)
        },
    );
    e.register_fn("at", |mut n: N, x: Dynamic, y: Dynamic| -> Res<N> {
        n.pos = [f(&x)?, f(&y)?];
        Ok(n)
    });
    e.register_fn("translate", |mut n: N, x: Dynamic, y: Dynamic| -> Res<N> {
        n.pos = [n.pos[0] + f(&x)?, n.pos[1] + f(&y)?];
        Ok(n)
    });
    e.register_fn("rotate", |mut n: N, deg: Dynamic| -> Res<N> {
        n.rot += f(&deg)?;
        Ok(n)
    });
    e.register_fn("scale", |mut n: N, s: Dynamic| -> Res<N> {
        let s = f(&s)?;
        n.scale = [n.scale[0] * s, n.scale[1] * s];
        Ok(n)
    });
    e.register_fn("scale", |mut n: N, sx: Dynamic, sy: Dynamic| -> Res<N> {
        n.scale = [n.scale[0] * f(&sx)?, n.scale[1] * f(&sy)?];
        Ok(n)
    });
    e.register_fn("pivot", |mut n: N, x: Dynamic, y: Dynamic| -> Res<N> {
        n.pivot = Some([f(&x)?, f(&y)?]);
        Ok(n)
    });

    // Farben und Verläufe
    e.register_fn(
        "rgba",
        |r: Dynamic, g: Dynamic, b: Dynamic, a: Dynamic| -> Res<Dynamic> {
            Ok(color_dyn(color_of(&Dynamic::from_array(vec![r, g, b, a]))?))
        },
    );
    e.register_fn(
        "rgb",
        |r: Dynamic, g: Dynamic, b: Dynamic| -> Res<Dynamic> {
            Ok(color_dyn(color_of(&Dynamic::from_array(vec![r, g, b]))?))
        },
    );
    e.register_fn("hex", |s: &str| -> Res<Dynamic> {
        parse_hex(s)
            .map(color_dyn)
            .ok_or_else(|| format!("hex(\"{s}\") unbekannt").into())
    });
    e.register_fn(
        "hsl",
        |h: Dynamic, s: Dynamic, l: Dynamic| -> Res<Dynamic> {
            Ok(color_dyn(hsl(
                as_num(&h)?,
                as_num(&s)?.clamp(0.0, 1.0),
                as_num(&l)?.clamp(0.0, 1.0),
            )))
        },
    );
    e.register_fn("with_alpha", |c: Dynamic, a: Dynamic| -> Res<Dynamic> {
        let mut c = color_of(&c)?;
        c[3] = f(&a)?.clamp(0.0, 1.0);
        Ok(color_dyn(c))
    });
    e.register_fn(
        "mix",
        |a: Dynamic, b: Dynamic, t: Dynamic| -> Res<Dynamic> {
            let (a, b, t) = (color_of(&a)?, color_of(&b)?, f(&t)?.clamp(0.0, 1.0));
            Ok(color_dyn([0, 1, 2, 3].map(|i| a[i] + (b[i] - a[i]) * t)))
        },
    );
    e.register_fn(
        "linear",
        |x0: Dynamic, y0: Dynamic, x1: Dynamic, y1: Dynamic, stops: Dynamic| -> Res<P> {
            Ok(P(Paint::Linear {
                from: [f(&x0)?, f(&y0)?],
                to: [f(&x1)?, f(&y1)?],
                stops: stops_of(&stops)?,
            }))
        },
    );
    e.register_fn(
        "radial",
        |cx: Dynamic, cy: Dynamic, r: Dynamic, stops: Dynamic| -> Res<P> {
            Ok(P(Paint::Radial {
                center: [f(&cx)?, f(&cy)?],
                radius: f(&r)?,
                stops: stops_of(&stops)?,
            }))
        },
    );

    // Bewegung
    e.register_fn("ease", |name: &str, x: Dynamic| -> Res<f64> {
        let x = as_num(&x)?;
        ease::ease(name, x).ok_or_else(|| {
format!(
                "ease \"{name}\" unbekannt – z. B. \"outCubic\", \"inOutSine\" oder GSAP \"power3.out\", \"back.out(1.7)\""
            )
                .into()
        })
    });
    e.register_fn("spring", |x: Dynamic| -> Res<f64> {
        Ok(ease::spring(as_num(&x)?, 180.0, 12.0))
    });
    e.register_fn("spring", |x: Dynamic, k: Dynamic, d: Dynamic| -> Res<f64> {
        Ok(ease::spring(as_num(&x)?, as_num(&k)?, as_num(&d)?))
    });
    e.register_fn("lerp", |a: Dynamic, b: Dynamic, t: Dynamic| -> Res<f64> {
        let (a, b, t) = (as_num(&a)?, as_num(&b)?, as_num(&t)?);
        Ok(a + (b - a) * t)
    });
    e.register_fn(
        "clamp",
        |x: Dynamic, lo: Dynamic, hi: Dynamic| -> Res<f64> {
            let (x, lo, hi) = (as_num(&x)?, as_num(&lo)?, as_num(&hi)?);
            Ok(x.max(lo).min(hi))
        },
    );
    e.register_fn(
        "progress",
        |t: Dynamic, start: Dynamic, end: Dynamic| -> Res<f64> {
            let (t, a, b) = (as_num(&t)?, as_num(&start)?, as_num(&end)?);
            Ok(if b <= a {
                if t >= a { 1.0 } else { 0.0 }
            } else {
                ((t - a) / (b - a)).clamp(0.0, 1.0)
            })
        },
    );
    e.register_fn("rand", |seed: i64| ease::rand(seed));
    // Zahlen als Text: Rhai schreibt Kommazahlen sonst als „25000.0“.
    e.register_fn("fmt", |x: Dynamic| -> Res<String> {
        Ok(format_number(as_num(&x)?, 0, ""))
    });
    e.register_fn("fmt", |x: Dynamic, decimals: i64| -> Res<String> {
        Ok(format_number(
            as_num(&x)?,
            decimals.clamp(0, 10) as usize,
            "",
        ))
    });
    e.register_fn("thousands", |x: Dynamic, sep: &str| -> Res<String> {
        Ok(format_number(as_num(&x)?, 0, sep))
    });
    e.register_fn("noise", |x: Dynamic| -> Res<f64> {
        Ok(ease::noise(as_num(&x)?))
    });
    e
}

#[cfg(test)]
mod tests {
    use super::*;

    fn build(src: &str, t: f64) -> Result<Scene, ScriptError> {
        MotionScript::compile(src)?.build(t, 2.0, 1080, 1920, &HashMap::new())
    }

    #[test]
    fn builds_shapes_with_integer_and_float_arguments() {
        let s = build(
            "fn frame(c) { [rect(10, 20, 100.5, 50).fill(\"#ff0000\"), circle(5, 5, 3)] }",
            0.0,
        )
        .unwrap();
        assert_eq!(s.nodes.len(), 2);
        let Node::Shape(r) = &s.nodes[0] else {
            panic!()
        };
        assert_eq!(
            r.fill,
            Some(Paint::Solid {
                color: [1.0, 0.0, 0.0, 1.0]
            })
        );
    }

    #[test]
    fn sounds_follow_params_and_duration() {
        let src = r#"
            fn params() { [#{ name: "beat", type: "number", value: 0.5 }] }
            fn frame(c) { [] }
            fn sfx(c) {
                [
                    #{ at: c.duration - 0.2, sound: "whoosh", gain: -3 },
                    #{ at: c.p.beat, sound: "pop" },
                    if c.p.beat > 1.0 { #{ at: 0.1, sound: "click" } },
                    [#{ at: 9.0, sound: "impact" }],
                ]
            }
        "#;
        let s = MotionScript::compile(src).unwrap();
        assert!(s.has_sounds());
        let cues = s.sounds(2.0, 1080, 1920, &HashMap::new()).unwrap();
        // Sortiert, ohne den Ton nach dem Clipende und ohne `()`.
        assert_eq!(
            cues,
            vec![
                SoundCue {
                    at: 0.5,
                    sound: "pop".into(),
                    gain_db: 0.0
                },
                SoundCue {
                    at: 1.8,
                    sound: "whoosh".into(),
                    gain_db: -3.0
                },
            ]
        );
        let mut v = HashMap::new();
        v.insert("beat".to_owned(), ParamValue::Number(1.5));
        let cues = s.sounds(2.0, 1080, 1920, &v).unwrap();
        assert_eq!(cues.len(), 3);
        assert_eq!(cues[0].sound, "click");
        // Ohne sfx(): keine Töne; kaputte Einträge: Fehler.
        let plain = MotionScript::compile("fn frame(c) { [] }").unwrap();
        assert!(
            plain
                .sounds(2.0, 10, 10, &HashMap::new())
                .unwrap()
                .is_empty()
        );
        let bad = MotionScript::compile("fn frame(c) { [] } fn sfx(c) { [#{ sound: \"pop\" }] }")
            .unwrap();
        assert!(bad.sounds(2.0, 10, 10, &HashMap::new()).is_err());
    }

    #[test]
    fn context_and_easing_drive_animation() {
        let src = "fn frame(c) { let k = ease(\"outCubic\", progress(c.t, 0.0, 1.0)); rect(0, 0, 100 * k, 10) }";
        let width = |t| {
            let Node::Shape(s) = &build(src, t).unwrap().nodes[0] else {
                panic!()
            };
            path::to_tiny(&s.path).unwrap().bounds().width()
        };
        assert!(width(0.0) < 0.01);
        assert!((width(0.5) - 87.5).abs() < 0.01);
        assert!((width(2.0) - 100.0).abs() < 0.01);
    }

    #[test]
    fn rotation_uses_the_shape_center_by_default() {
        let s = build(
            "fn frame(c) { rect(0, 0, 100, 100).rotate(90).at(10, 0) }",
            0.0,
        )
        .unwrap();
        let m = s.nodes[0].common().matrix;
        // Mittelpunkt (50, 50) bleibt (bis auf die Verschiebung um 10) liegen.
        let (x, y) = (
            m[0] * 50.0 + m[2] * 50.0 + m[4],
            m[1] * 50.0 + m[3] * 50.0 + m[5],
        );
        assert!(
            (x - 60.0).abs() < 1e-3 && (y - 50.0).abs() < 1e-3,
            "{x} {y}"
        );
    }

    #[test]
    fn params_are_declared_and_values_override_defaults() {
        let src = r##"
            fn params() { [
                #{ name: "title", type: "text", value: "Hallo", label: "Titel" },
                #{ name: "accent", type: "color", "default": "#3366ff" },
                #{ name: "speed", type: "number", value: 1, min: 0.1, max: 3 },
                #{ name: "side", type: "choice", options: ["left", "right"] },
            ] }
            fn frame(c) { text(c.p.title + " " + c.p.side).color(c.p.accent).size(40 * c.p.speed) }
        "##;
        let script = MotionScript::compile(src).unwrap();
        assert_eq!(script.params().len(), 4);
        assert_eq!(script.params()[2].max, Some(3.0));
        assert_eq!(script.params()[3].default, ParamValue::Text("left".into()));
        let mut values = HashMap::new();
        values.insert("title".into(), ParamValue::Text("Servus".into()));
        values.insert("speed".into(), ParamValue::Number(2.0));
        // Falscher Typ fällt auf den Standard zurück.
        values.insert("accent".into(), ParamValue::Number(5.0));
        let scene = script.build(0.0, 1.0, 100, 100, &values).unwrap();
        let Node::Text(t) = &scene.nodes[0] else {
            panic!()
        };
        assert_eq!(t.text, "Servus left");
        assert_eq!(t.size, 80.0);
        assert!((t.color[2] - 1.0).abs() < 1e-6);
    }

    #[test]
    fn errors_carry_line_numbers() {
        let e = MotionScript::compile("fn frame(c) {\n  rect(0, 0, 10\n}").unwrap_err();
        assert_eq!(e.line, 3, "{e}");
        let e = build("fn frame(c) {\n  rect(0, 0, 10, 10).fill(\"#zz\")\n}", 0.0).unwrap_err();
        assert_eq!(e.line, 2, "{e}");
        assert!(e.message.contains("#zz"), "{e}");
        assert!(MotionScript::compile("fn other() {}").is_err());
    }

    #[test]
    fn formats_numbers_as_text() {
        let src = r#"fn frame(c) { text(fmt(25000.0) + "|" + fmt(3.14159, 2) + "|" + thousands(1234567.8, ".")) }"#;
        let s = build(src, 0.0).unwrap();
        let Node::Text(t) = &s.nodes[0] else { panic!() };
        assert_eq!(t.text, "25000|3.14|1.234.568");
        assert_eq!(format_number(-1234.0, 0, ","), "-1,234");
    }

    #[test]
    fn endless_loops_are_stopped() {
        let e = build("fn frame(c) { loop { } }", 0.0).unwrap_err();
        assert!(
            e.message.to_lowercase().contains("operation") || e.message.contains("Too many"),
            "{e}"
        );
    }

    #[test]
    fn no_module_imports() {
        let e = build("import \"secret\" as s;\nfn frame(c) { [] }", 0.0).unwrap_err();
        assert!(!e.message.is_empty());
    }

    #[test]
    fn masks_groups_paths_and_text_methods() {
        let src = r##"fn frame(c) {
            let p = path().move_to(0, 0).cubic_to(10, 0, 20, 10, 20, 20).close().fill(linear(0, 0, 20, 0, [[0, "#fff"], [1, rgba(0, 0, 0, 0.5)]]));
            let t = text("Hi").size(30).font("inter").weight(800).anchor(0, 0.5).typed(1).outline(2, "black");
            group([p, t, if c.t > 5 { circle(0, 0, 1) }]).mask_invert(circle(10, 10, 5)).opacity(0.5).glow(8, "#88ccff", 1.5)
        }"##;
        let s = build(src, 0.0).unwrap();
        let Node::Group(g) = &s.nodes[0] else {
            panic!()
        };
        assert_eq!(g.children.len(), 2, "if ohne else liefert nichts");
        assert_eq!(g.mask_mode, MaskMode::Invert);
        assert_eq!(g.common.opacity, 0.5);
        let Node::Text(t) = &g.children[1] else {
            panic!()
        };
        assert_eq!(
            (t.weight, t.visible_chars, t.stroke_width),
            (800, Some(1), 2.0)
        );
    }

    #[test]
    fn measure_gives_the_drawn_text_box() {
        let src = r#"
            fn frame(c) {
                let m = measure("Preis", 64, 700, "inter");
                let n = measure(text("Preis").size(64).weight(700));
                let a = measure("Preis", 64, 400);
                rect(0, 0, m.w, m.h).at(n.w, a.w)
            }
        "#;
        let script = MotionScript::compile(src).unwrap();
        let mut renderer = crate::Renderer::new();
        let scene = script
            .build_with(0.0, 1.0, 1080, 1920, &HashMap::new(), &mut renderer)
            .unwrap();
        let Node::Shape(shape) = &scene.nodes[0] else {
            panic!("Form erwartet")
        };
        let [.., x, y] = shape.common.matrix;
        let mut tr = vx_text::TextRenderer::new();
        let spec = crate::render::text_spec_for_test("Preis", 64.0, 700);
        let (w, _) = tr.measure(&spec);
        assert!((x - w).abs() < 0.01, "{x} vs {w}");
        assert!(y > 0.0 && y < x, "400 ist schmaler als 700: {y} {x}");
        // Danach zeichnet der Renderer wieder mit seinen eigenen Schriften.
        assert!(renderer.render(&scene).width > 0);
    }

    #[test]
    fn long_method_chains_compile() {
        // Eigener Thread: der Parser rekursiert, Debug-Builds brauchen mehr Stack als WASM-Release.
        std::thread::Builder::new()
            .stack_size(8 << 20)
            .spawn(|| {
                let chain = ".opacity(1.0)".repeat(80);
                let src = format!("fn frame(c) {{ rect(0, 0, 10, 10){chain} }}");
                assert!(MotionScript::compile(&src).is_ok());
            })
            .unwrap()
            .join()
            .unwrap();
    }
}
