//! Text-Clips: Werte zum Zeitpunkt t als `TextSpec` (reine Daten). Gesetzt und gerastert wird in
//! `vx-text` – EIN Rasterer für Vorschau (WASM) und Export (nativ), damit beide gleich aussehen.
//!
//! Größen (Schrift, Kontur, Schatten, Ecken) sind in Pixeln einer 1080 px hohen Fläche angegeben
//! und werden mit `scale` (= Sequenzhöhe / 1080) aufs Format gerechnet: derselbe Text sieht in
//! 9:16, 16:9 und 4K gleich groß aus.

use crate::model::{GeneratorClip, ParamValue};
use crate::resolve::evaluate;
use crate::time::Flicks;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// Generator eines Text-Clips.
pub const TEXT_GENERATOR: &str = "core.text";
/// Referenzhöhe der Größenangaben.
pub const REFERENCE_HEIGHT: f64 = 1080.0;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum TextAlign {
    Left,
    Center,
    Right,
}

/// Alles, was den Text eines Bildes bestimmt (Schlüssel des Raster-Caches).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct TextSpec {
    pub text: String,
    /// Schrift (Fontsource-Kennung, z. B. „inter“), Stärke 100 … 900, kursiv.
    pub font: String,
    pub weight: u16,
    pub italic: bool,
    /// Pixel der Ausgabe (schon mit `scale` gerechnet).
    pub size: f64,
    pub color: [f64; 4],
    pub align: TextAlign,
    /// Vielfaches der Schriftgröße.
    pub line_height: f64,
    /// Anteil der Schriftgröße (em).
    pub letter_spacing: f64,
    pub stroke_width: f64,
    pub stroke_color: [f64; 4],
    pub shadow_opacity: f64,
    pub shadow_color: [f64; 4],
    pub shadow_offset: [f64; 2],
    pub shadow_blur: f64,
    pub background: f64,
    pub background_color: [f64; 4],
    pub background_radius: f64,
}

fn value(clip: &GeneratorClip, name: &str, t: Flicks) -> Option<ParamValue> {
    clip.params.get(name).map(|p| evaluate(p, t))
}

/// Werte aus festen Parametern (Name → Wert, fehlend = Manifest-Standard), z. B. für Vorschaubilder
/// von Vorlagen – dieselbe Rechnung wie für Clips.
pub fn text_spec_from_values(
    values: &std::collections::BTreeMap<String, ParamValue>,
    seq_height: f64,
) -> TextSpec {
    let clip = GeneratorClip {
        base: crate::model::ClipBase {
            id: String::new(),
            start: Flicks::ZERO,
            duration: Flicks(1),
            enabled: true,
            link_group: None,
            effects: Vec::new(),
            markers: Vec::new(),
        },
        generator_id: TEXT_GENERATOR.into(),
        params: values
            .iter()
            .map(|(k, v)| {
                (
                    k.clone(),
                    crate::model::Param {
                        value: v.clone(),
                        keyframes: None,
                    },
                )
            })
            .collect(),
    };
    text_spec(&clip, Flicks::ZERO, seq_height)
}

/// Werte eines Text-Clips zur Clip-Zeit `t`; `seq_height` rechnet die Größen aufs Format.
pub fn text_spec(clip: &GeneratorClip, t: Flicks, seq_height: f64) -> TextSpec {
    let m = crate::effects::manifest(TEXT_GENERATOR);
    let default = |name: &str| {
        m.and_then(|m| m.params.iter().find(|p| p.name == name))
            .map(|p| p.default.clone())
    };
    let get = |name: &str| value(clip, name, t).or_else(|| default(name));
    let num = |name: &str, d: f64| match get(name) {
        Some(ParamValue::Number(n)) => n,
        _ => d,
    };
    let color = |name: &str, d: [f64; 4]| match get(name) {
        Some(ParamValue::Color(c)) => c,
        _ => d,
    };
    let text = |name: &str, d: &str| match get(name) {
        Some(ParamValue::Text(s)) => s,
        _ => d.to_owned(),
    };
    let scale = seq_height / REFERENCE_HEIGHT;
    TextSpec {
        text: text("text", ""),
        font: text("font", "inter"),
        weight: num("weight", 400.0).clamp(100.0, 900.0) as u16,
        italic: matches!(get("italic"), Some(ParamValue::Bool(true))),
        size: num("size", 80.0).max(1.0) * scale,
        color: color("color", [1.0; 4]),
        align: match text("align", "center").as_str() {
            "left" => TextAlign::Left,
            "right" => TextAlign::Right,
            _ => TextAlign::Center,
        },
        line_height: num("lineHeight", 1.2).max(0.1),
        letter_spacing: num("letterSpacing", 0.0),
        stroke_width: num("strokeWidth", 0.0).max(0.0) * scale,
        stroke_color: color("strokeColor", [0.0, 0.0, 0.0, 1.0]),
        shadow_opacity: num("shadowOpacity", 0.0).clamp(0.0, 1.0),
        shadow_color: color("shadowColor", [0.0, 0.0, 0.0, 1.0]),
        shadow_offset: match get("shadowOffset") {
            Some(ParamValue::Vec2(v)) => [v[0] * scale, v[1] * scale],
            _ => [0.0, 0.0],
        },
        shadow_blur: num("shadowBlur", 0.0).max(0.0) * scale,
        background: num("background", 0.0).clamp(0.0, 1.0),
        background_color: color("backgroundColor", [0.0, 0.0, 0.0, 1.0]),
        background_radius: num("backgroundRadius", 0.0).max(0.0) * scale,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{ClipBase, Param};
    use std::collections::BTreeMap;

    #[test]
    fn spec_uses_defaults_and_scales_to_the_format() {
        let mut params = BTreeMap::new();
        params.insert(
            "text".to_owned(),
            Param {
                value: ParamValue::Text("Hallo".into()),
                keyframes: None,
            },
        );
        let clip = GeneratorClip {
            base: ClipBase {
                id: "t".into(),
                start: Flicks::ZERO,
                duration: Flicks::from_seconds(1),
                enabled: true,
                link_group: None,
                effects: Vec::new(),
                markers: Vec::new(),
            },
            generator_id: TEXT_GENERATOR.into(),
            params,
        };
        let spec = text_spec(&clip, Flicks::ZERO, 1920.0);
        assert_eq!(spec.text, "Hallo");
        assert_eq!(spec.font, "inter");
        assert_eq!(spec.align, TextAlign::Center);
        // 80 px auf 1080 → auf 1920 hoch
        assert!((spec.size - 80.0 * 1920.0 / 1080.0).abs() < 1e-9);
    }
}
