//! Projektmodell v1 — die einzige Wahrheit für UI, Vorschau und Export.
//!
//! Die TypeScript-Typen in `packages/shared-types` werden hieraus generiert
//! (`npm run gen:types`). Felder hier ändern = Schema ändern: `PROJECT_SCHEMA_VERSION`
//! erhöhen und eine Migration schreiben.
//!
//! Konventionen: JSON in camelCase, Maps als `BTreeMap` (stabile Reihenfolge → saubere Diffs),
//! optionale Felder werden beim Speichern weggelassen statt als `null` geschrieben.

use crate::time::{Flicks, FrameRate};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use ts_rs::TS;

pub const PROJECT_FORMAT: &str = "vx-project";

pub type Id = String;
/// Lineares RGBA, 0..1.
pub type Color = [f64; 4];
pub type Vec2 = [f64; 2];

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ProjectFile {
    /// Immer `"vx-project"`; erkennt fremde JSON-Dateien beim Öffnen.
    pub format: String,
    pub schema_version: u32,
    pub id: Id,
    pub name: String,
    /// ISO-8601 (UTC)
    pub created_at: String,
    pub modified_at: String,
    pub media: BTreeMap<Id, MediaAsset>,
    /// Mehrere Sequenzen von Anfang an → später verschachtelte Sequenzen.
    pub sequences: BTreeMap<Id, Sequence>,
    pub root_sequence_id: Id,
    /// Farbmanagement (Profi): Eingangsfarbraum je Clip, Log-Farbräder, LUT als Umrechnung.
    /// Aus = alles wie Rec.709, LUTs wirken als Look.
    #[serde(default)]
    pub color_management: bool,
}

// ---------------------------------------------------------------------------
// Medien
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum MediaKind {
    Video,
    Audio,
    Image,
    /// Nur als Ebenen-Art (`VideoLayer.kind`) für Text-Clips; nie ein importiertes Medium.
    Text,
    /// Nur als Ebenen-Art für Sticker-Clips (SVG); nie ein importiertes Medium.
    Sticker,
    /// Nur als Ebenen-Art für Motion-Graphics-Clips (Skript, `vx-motion`); nie ein importiertes Medium.
    Motion,
}

/// Eine importierte Datei. Proxys, Thumbnails und Waveforms gehören NICHT hierher,
/// sie liegen im Cache (Schlüssel: Fingerprint).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct MediaAsset {
    pub id: Id,
    pub kind: MediaKind,
    pub name: String,
    /// Absoluter Pfad.
    pub path: String,
    /// Relativ zur Projektdatei; hilft beim Wiederfinden, wenn der Projektordner verschoben wurde.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub relative_path: Option<String>,
    pub fingerprint: Fingerprint,
    pub info: MediaInfo,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Fingerprint {
    pub size: u64,
    pub mtime: String,
    /// Hash über Anfang + Ende der Datei; schnell und reicht zum Wiedererkennen.
    pub partial_hash: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct MediaInfo {
    pub duration: Flicks,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub video: Option<VideoInfo>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub audio: Option<AudioInfo>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct VideoInfo {
    /// Gespeicherte Pixelgröße (vor Rotation).
    pub width: u32,
    pub height: u32,
    /// Rotation aus den Metadaten (Handyvideos), 0/90/180/270 Grad im Uhrzeigersinn.
    pub rotation: u16,
    /// Bei VFR: mittlere Bildrate laut Container.
    pub frame_rate: FrameRate,
    /// Variable Bildrate erkannt (typisch bei Handys) → Proxy mit konstanter Rate.
    pub vfr: bool,
    pub codec: String,
    pub bit_depth: u8,
    pub color: ColorInfo,
    /// Bild hat einen Alphakanal (PNG mit Transparenz, WebM VP9 Alpha, ProRes 4444, QuickTime
    /// Animation). Seit Schema 10; fehlt, wenn `false`.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[ts(as = "Option<bool>", optional)]
    pub alpha: bool,
}

/// Farbmetadaten der Quelle. Von Anfang an im Modell, damit Profi-Farbmanagement
/// und HDR später ohne Schemabruch nachrüstbar sind.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ColorInfo {
    /// z. B. "bt709", "bt2020"
    pub primaries: String,
    /// z. B. "bt709", "smpte2084" (PQ), "arib-std-b67" (HLG)
    pub transfer: String,
    /// Matrix-Koeffizienten, z. B. "bt709", "bt2020nc"
    pub matrix: String,
    pub range: ColorRange,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum ColorRange {
    Limited,
    Full,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct AudioInfo {
    pub sample_rate: u32,
    pub channels: u16,
    pub codec: String,
}

// ---------------------------------------------------------------------------
// Sequenzen und Spuren
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Sequence {
    pub id: Id,
    pub name: String,
    pub format: SequenceFormat,
    /// Index 0 = unterste Ebene. Video- und Audiospuren gemischt; die UI gruppiert.
    pub tracks: Vec<Track>,
    pub markers: Vec<Marker>,
    /// Titelbild (Projektkachel, im Export als Cover eingebettet). Seit Schema 9; fehlt = keins
    /// (dann zeigt die Kachel das erste Bild).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub cover: Option<Cover>,
}

/// Titelbild einer Sequenz.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "kind", rename_all = "camelCase")]
#[ts(export)]
pub enum Cover {
    /// Bild der Sequenz zur Zeit `t` – gerendert wie der Export (mit allen Effekten).
    Frame { t: Flicks },
    /// Eigenes Bild (Medium der Art Bild), ins Format eingepasst.
    Image {
        #[serde(rename = "mediaId")]
        #[ts(rename = "mediaId")]
        media_id: Id,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SequenceFormat {
    pub width: u32,
    pub height: u32,
    pub frame_rate: FrameRate,
    /// Interner Mix immer in dieser Rate (Standard 48000).
    pub sample_rate: u32,
    pub background: Color,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum TrackKind {
    Video,
    Audio,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Track {
    pub id: Id,
    pub kind: TrackKind,
    pub name: String,
    pub muted: bool,
    pub locked: bool,
    pub hidden: bool,
    /// Invariante: nach `start` sortiert, ohne Überlappung (siehe Validierung).
    pub clips: Vec<Clip>,
    pub transitions: Vec<Transition>,
    /// Spur-Effekte (später u. a. für den Audio-Mixer).
    pub effects: Vec<EffectInstance>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Marker {
    pub id: Id,
    /// Sequenz-Marker: Zeit auf der Sequenz. Clip-Marker an Mediaclips: Quellzeit (wie `sourceIn`),
    /// damit sie beim Verschieben, Trimmen und Teilen an derselben Bildstelle bleiben; an Clips
    /// ohne Quelle (Text, Generator): Zeit ab Clipanfang.
    pub t: Flicks,
    pub label: String,
    pub color: MarkerColor,
    pub note: String,
}

/// Feste Markerfarben (Design-Tokens `--marker-*`); „Neue Farbe“ (Alt+M) geht sie der Reihe nach durch.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum MarkerColor {
    Red,
    Orange,
    Yellow,
    Green,
    Cyan,
    Blue,
    Purple,
    Pink,
}

// ---------------------------------------------------------------------------
// Clips
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(tag = "type", rename_all = "camelCase")]
#[ts(export)]
pub enum Clip {
    Media(MediaClip),
    /// Phase 2: Text, Farbfläche, Adjustment Layer …
    Generator(GeneratorClip),
}

impl Clip {
    pub fn base(&self) -> &ClipBase {
        match self {
            Clip::Media(c) => &c.base,
            Clip::Generator(c) => &c.base,
        }
    }

    pub fn base_mut(&mut self) -> &mut ClipBase {
        match self {
            Clip::Media(c) => &mut c.base,
            Clip::Generator(c) => &mut c.base,
        }
    }
}

/// Gemeinsame Felder aller Clips.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ClipBase {
    pub id: Id,
    /// Position auf der Sequenz-Zeitachse.
    pub start: Flicks,
    pub duration: Flicks,
    pub enabled: bool,
    /// Verbindet z. B. Video- und Audio-Clip derselben Quelle (gemeinsam bewegen/trimmen).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub link_group: Option<Id>,
    /// Zuerst die festen Basis-Effekte (`core.transform`, `core.opacity` bzw. `core.volume`),
    /// danach frei hinzugefügte Effekte in Render-Reihenfolge.
    pub effects: Vec<EffectInstance>,
    /// Clip-Marker (Zeitbezug siehe `Marker::t`).
    pub markers: Vec<Marker>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum StreamKind {
    Video,
    Audio,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct MediaClip {
    #[serde(flatten)]
    #[ts(flatten)]
    pub base: ClipBase,
    pub media_id: Id,
    pub stream: StreamKind,
    /// Quellzeit am Clip-Anfang.
    pub source_in: Flicks,
    pub time_map: TimeMap,
    /// Nur Ton: wird im verknüpften Videoclip angezeigt („kombiniert“) statt auf einer eigenen Spur.
    /// Liegt dann immer deckungsgleich zum Videopartner (Validierung). `false` nach „Audio extrahieren“.
    /// Seit Schema 2; fehlt in der Datei, wenn `false`.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[ts(as = "Option<bool>", optional)]
    pub embedded: bool,
    /// „Umkehren“: derselbe Quellbereich wird vom Ende zum Anfang abgespielt; Tempo und Kurve
    /// gelten in Abspielrichtung (siehe `timemap::clip_source_at`). Seit Schema 6; fehlt, wenn `false`.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[ts(as = "Option<bool>", optional)]
    pub reversed: bool,
}

/// Abbildung Clip-Zeit → Quellzeit (Geschwindigkeit).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(tag = "kind", rename_all = "camelCase")]
#[ts(export)]
pub enum TimeMap {
    Constant {
        speed: f64,
    },
    /// Standbild („Einfrieren“): zeigt über die ganze Länge das Bild bei `source_in`, ohne Ton.
    Freeze,
    /// Speed Ramp: Tempo-Punkte über die Quellstrecke des Clips (siehe `timemap`).
    Curve {
        /// Mindestens 2, nach `x` sortiert; erster bei x = 0, letzter bei x = 1.
        points: Vec<SpeedPoint>,
        /// Vorlage, aus der die Kurve stammt („Zurücksetzen“ stellt sie wieder her).
        // `rename_all` am Enum gilt nur für Variantennamen → Felder ausdrücklich in camelCase.
        #[serde(
            rename = "basePresetId",
            default,
            skip_serializing_if = "Option::is_none"
        )]
        #[ts(rename = "basePresetId", optional)]
        base_preset_id: Option<String>,
        /// Zwischenbilder bei Zeitlupe (Mischen folgt mit der Effekt-Laufzeit).
        #[serde(rename = "frameBlend", default)]
        #[ts(rename = "frameBlend")]
        frame_blend: FrameBlend,
        /// Quellstrecke der Kurve (exakt). Die Cliplänge ist auf ganze Bilder gerundet; die Kurve
        /// wird darauf gestaucht, statt die Strecke bei jeder Bearbeitung neu abzuleiten (sonst
        /// schrumpft der genutzte Quellbereich mit jeder Rundung). Fehlt sie: Länge / ∫ dx / v.
        #[serde(
            rename = "sourceSpan",
            default,
            skip_serializing_if = "Option::is_none"
        )]
        #[ts(rename = "sourceSpan", optional)]
        source_span: Option<Flicks>,
    },
}

/// Punkt einer Tempo-Kurve.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SpeedPoint {
    pub id: Id,
    /// Anteil der Quellstrecke des Clips, 0 … 1.
    pub x: f64,
    /// Geschwindigkeit 0,1 … 10.
    pub speed: f64,
    /// Übergang ab diesem Punkt bis zum nächsten.
    pub mode: CurveMode,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum CurveMode {
    /// weich (monotone kubische Interpolation im Log-Raum)
    Smooth,
    /// linear im Log-Raum
    Linear,
    /// Stufe: Tempo bleibt bis zum nächsten Punkt
    Hold,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum FrameBlend {
    #[default]
    None,
    Blend,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct GeneratorClip {
    #[serde(flatten)]
    #[ts(flatten)]
    pub base: ClipBase,
    pub generator_id: String,
    pub params: BTreeMap<String, Param>,
}

// ---------------------------------------------------------------------------
// Parameter, Keyframes, Effekte
// ---------------------------------------------------------------------------

/// Wert eines Effekt-Parameters. Welche Variante gilt, legt das Effekt-Manifest fest.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(untagged)]
#[ts(export)]
pub enum ParamValue {
    Number(f64),
    Bool(bool),
    Text(String),
    Vec2(Vec2),
    Color(Color),
    /// Punktliste (x, y), z. B. Tonkurven. Seit Schema 7.
    Points(Vec<[f64; 2]>),
}

/// Jeder Parameter ist keyframefähig: statischer Wert + optionale Keyframes.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Param {
    pub value: ParamValue,
    /// Wenn vorhanden und nicht leer, ist der Parameter animiert und `value` wird ignoriert.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub keyframes: Option<Vec<Keyframe<ParamValue>>>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum Interpolation {
    Hold,
    Linear,
    Bezier,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Keyframe<T> {
    /// Clip-lokale Inhaltszeit: Keyframes bleiben beim Trimmen am Bildinhalt „kleben“.
    pub t: Flicks,
    pub v: T,
    pub interp: Interpolation,
    /// Bezier-Kontrollpunkte (x1, y1, x2, y2) wie CSS cubic-bezier.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub ease: Option<[f64; 4]>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct EffectInstance {
    pub id: Id,
    /// ID des Effekt-Moduls in `effects/<effectId>/`.
    pub effect_id: String,
    /// Version des Manifests, mit der die Parameter gespeichert wurden (für Effekt-Migrationen).
    pub effect_version: u32,
    pub enabled: bool,
    pub params: BTreeMap<String, Param>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum TransitionAlignment {
    Center,
    Start,
    End,
}

/// Ein Übergang ist ein Effekt mit zwei Eingängen und automatischem `progress`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Transition {
    pub id: Id,
    pub from_clip_id: Id,
    pub to_clip_id: Id,
    pub duration: Flicks,
    pub alignment: TransitionAlignment,
    pub effect: EffectInstance,
}

#[cfg(test)]
mod tests {
    use super::*;

    const EXAMPLE: &str = include_str!("../fixtures/example-project.json");

    /// Zahlen als f64 vergleichen: JavaScript schreibt `1`, Rust `1.0` – beides ist derselbe Wert.
    fn normalize(v: serde_json::Value) -> serde_json::Value {
        use serde_json::Value;
        match v {
            Value::Number(n) => serde_json::json!(n.as_f64().unwrap()),
            Value::Array(a) => Value::Array(a.into_iter().map(normalize).collect()),
            Value::Object(o) => {
                Value::Object(o.into_iter().map(|(k, v)| (k, normalize(v))).collect())
            }
            other => other,
        }
    }

    #[test]
    fn example_project_roundtrips_unchanged() {
        let project: ProjectFile = serde_json::from_str(EXAMPLE).expect("parse");
        let original: serde_json::Value = serde_json::from_str(EXAMPLE).unwrap();
        let reserialized = serde_json::to_value(&project).unwrap();
        assert_eq!(normalize(reserialized), normalize(original));
    }

    #[test]
    fn example_project_has_expected_structure() {
        let project: ProjectFile = serde_json::from_str(EXAMPLE).unwrap();
        assert_eq!(project.format, PROJECT_FORMAT);
        let seq = &project.sequences[&project.root_sequence_id];
        assert_eq!(seq.format.frame_rate, FrameRate::FPS_30);
        assert_eq!(seq.tracks.len(), 2);
        let Clip::Media(clip) = &seq.tracks[0].clips[0] else {
            panic!("expected media clip")
        };
        assert_eq!(clip.base.duration, Flicks::from_seconds(5));
        assert_eq!(clip.source_in, Flicks::from_seconds(2));
        assert_eq!(clip.time_map, TimeMap::Constant { speed: 1.0 });
        assert_eq!(
            clip.base.effects[0].params["position"].value,
            ParamValue::Vec2([0.0, 0.0])
        );
    }

    #[test]
    fn param_values_deserialize_by_shape() {
        let parse = |s: &str| serde_json::from_str::<ParamValue>(s).unwrap();
        assert_eq!(parse("1.5"), ParamValue::Number(1.5));
        assert_eq!(parse("true"), ParamValue::Bool(true));
        assert_eq!(parse(r#""Hallo""#), ParamValue::Text("Hallo".into()));
        assert_eq!(parse("[1, 2]"), ParamValue::Vec2([1.0, 2.0]));
        assert_eq!(
            parse("[1, 0, 0, 1]"),
            ParamValue::Color([1.0, 0.0, 0.0, 1.0])
        );
    }

    #[test]
    fn animated_param_roundtrips() {
        let json = r#"{"value":1,"keyframes":[{"t":0,"v":0,"interp":"linear"},{"t":705600000,"v":1,"interp":"bezier","ease":[0.4,0,0.2,1]}]}"#;
        let param: Param = serde_json::from_str(json).unwrap();
        assert_eq!(param.keyframes.as_ref().unwrap().len(), 2);
        let original: serde_json::Value = serde_json::from_str(json).unwrap();
        assert_eq!(
            normalize(serde_json::to_value(&param).unwrap()),
            normalize(original)
        );
    }
}
