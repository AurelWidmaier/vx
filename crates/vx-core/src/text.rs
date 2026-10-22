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

/// Groß-/Kleinschreibung (wird beim Setzen angewandt, der eingegebene Text bleibt erhalten).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum TextCase {
    #[default]
    None,
    Upper,
    Lower,
    Title,
}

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
    #[serde(default)]
    pub underline: bool,
    #[serde(default)]
    pub text_case: TextCase,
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
    /// Schreibmaschine: nur so viele Zeichen zeigen (ohne Zeilenumbrüche gezählt, nach Schreibweise
    /// und ohne Markierungs-Sternchen). Das Layout bleibt das des ganzen Texts.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub visible_chars: Option<u32>,
    /// Schreibmaschine: Cursor hinter dem letzten sichtbaren Zeichen zeichnen.
    #[serde(default)]
    pub cursor: bool,
    /// Hervorhebung: Text in `*Sternchen*` mit Verlauf von Farbe 1 nach Farbe 2 (waagerecht);
    /// `None` = Sternchen sind normaler Text.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub highlight: Option<[[f64; 4]; 2]>,
    /// Leuchten: Stärke 0..1 (0 = aus), Farbe, Radius in Pixeln der Ausgabe.
    #[serde(default)]
    pub glow: f64,
    #[serde(default)]
    pub glow_color: [f64; 4],
    #[serde(default)]
    pub glow_radius: f64,
    /// Kurve: −1..1 (Anteil eines Halbkreises; positiv = Bogen nach oben, 0 = gerade).
    #[serde(default)]
    pub curve: f64,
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

/// Groß-/Kleinschreibung anwenden (Unicode-gerecht, z. B. „ß“ → „SS“).
pub fn apply_case(text: &str, case: TextCase) -> String {
    match case {
        TextCase::None => text.to_owned(),
        TextCase::Upper => text.to_uppercase(),
        TextCase::Lower => text.to_lowercase(),
        TextCase::Title => {
            let mut out = String::with_capacity(text.len());
            let mut start = true;
            for ch in text.chars() {
                if ch.is_alphanumeric() {
                    if start {
                        out.extend(ch.to_uppercase());
                    } else {
                        out.extend(ch.to_lowercase());
                    }
                    start = false;
                } else {
                    out.push(ch);
                    start = true;
                }
            }
            out
        }
    }
}

/// Text, wie er gesetzt wird: Schreibweise angewandt, bei Hervorhebung ohne Sternchen. Liefert
/// außerdem die hervorgehobenen Bereiche als Zeichen-Indizes (halboffen, ohne Zeilenumbrüche
/// gezählt – dieselbe Zählung wie `visible_chars`).
pub fn shown_text(spec_text: &str, case: TextCase, markup: bool) -> (String, Vec<(u32, u32)>) {
    let cased = apply_case(spec_text, case);
    if !markup {
        return (cased, Vec::new());
    }
    let mut out = String::with_capacity(cased.len());
    let mut ranges = Vec::new();
    let mut index = 0u32;
    let mut open: Option<u32> = None;
    for ch in cased.chars() {
        if ch == '*' {
            match open.take() {
                Some(start) => ranges.push((start, index)),
                None => open = Some(index),
            }
            continue;
        }
        out.push(ch);
        if ch != '\n' {
            index += 1;
        }
    }
    // Nicht geschlossene Markierung: bis zum Ende.
    if let Some(start) = open {
        ranges.push((start, index));
    }
    (out, ranges)
}

/// Zeichen, die die Schreibmaschine tippt (ohne Zeilenumbrüche).
pub fn typed_len(text: &str) -> u32 {
    text.chars().filter(|c| *c != '\n').count() as u32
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
    // Häkchen eines Abschnitts: aus = Werte bleiben gespeichert, wirken aber nicht.
    let on = |name: &str, d: bool| match get(name) {
        Some(ParamValue::Bool(b)) => b,
        _ => d,
    };
    let stroke_on = on("strokeOn", true);
    let background_on = on("backgroundOn", true);
    let shadow_on = on("shadowOn", true);
    let glow_on = on("glowOn", false);
    let curve_on = on("curveOn", false);
    let text_case = match text("textCase", "none").as_str() {
        "upper" => TextCase::Upper,
        "lower" => TextCase::Lower,
        "title" => TextCase::Title,
        _ => TextCase::None,
    };
    let raw = text("text", "");
    let highlight = on("highlightOn", false).then(|| {
        [
            color("highlightColor", [0.95, 0.2, 0.75, 1.0]),
            color("highlightColor2", [0.45, 0.3, 1.0, 1.0]),
        ]
    });
    // Schreibmaschine: Zeichen nach Zeit; danach blinkt der Cursor (2× pro Sekunde).
    let seconds = t.0 as f64 / crate::time::FLICKS_PER_SECOND as f64;
    let (visible_chars, cursor) = if on("typewriter", false) {
        let total = typed_len(&shown_text(&raw, text_case, highlight.is_some()).0);
        let typed = (seconds.max(0.0) * num("typeSpeed", 14.0).max(0.1)).floor() as u32;
        let blink = (seconds * 2.0).floor() as i64 % 2 == 0;
        (
            Some(typed.min(total)),
            on("cursor", true) && (typed < total || blink),
        )
    } else {
        (None, false)
    };
    TextSpec {
        text: raw,
        font: text("font", "inter"),
        weight: num("weight", 400.0).clamp(100.0, 900.0) as u16,
        italic: matches!(get("italic"), Some(ParamValue::Bool(true))),
        underline: matches!(get("underline"), Some(ParamValue::Bool(true))),
        text_case,
        size: num("size", 80.0).max(1.0) * scale,
        color: color("color", [1.0; 4]),
        align: match text("align", "center").as_str() {
            "left" => TextAlign::Left,
            "right" => TextAlign::Right,
            _ => TextAlign::Center,
        },
        line_height: num("lineHeight", 1.2).max(0.1),
        letter_spacing: num("letterSpacing", 0.0),
        stroke_width: if stroke_on {
            num("strokeWidth", 0.0).max(0.0) * scale
        } else {
            0.0
        },
        stroke_color: color("strokeColor", [0.0, 0.0, 0.0, 1.0]),
        shadow_opacity: if shadow_on {
            num("shadowOpacity", 0.0).clamp(0.0, 1.0)
        } else {
            0.0
        },
        shadow_color: color("shadowColor", [0.0, 0.0, 0.0, 1.0]),
        shadow_offset: match get("shadowOffset") {
            Some(ParamValue::Vec2(v)) => [v[0] * scale, v[1] * scale],
            _ => [0.0, 0.0],
        },
        shadow_blur: num("shadowBlur", 0.0).max(0.0) * scale,
        background: if background_on {
            num("background", 0.0).clamp(0.0, 1.0)
        } else {
            0.0
        },
        background_color: color("backgroundColor", [0.0, 0.0, 0.0, 1.0]),
        background_radius: num("backgroundRadius", 0.0).max(0.0) * scale,
        visible_chars,
        cursor,
        highlight,
        glow: if glow_on {
            num("glow", 0.0).clamp(0.0, 1.0)
        } else {
            0.0
        },
        glow_color: color("glowColor", [1.0, 0.85, 0.35, 1.0]),
        glow_radius: num("glowRadius", 24.0).max(0.0) * scale,
        curve: if curve_on {
            num("curve", 0.0).clamp(-1.0, 1.0)
        } else {
            0.0
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{ClipBase, Param};
    use std::collections::BTreeMap;

    #[test]
    fn markup_is_stripped_and_ranges_count_without_newlines() {
        let (t, r) = shown_text("Present *your*\nservices", TextCase::None, true);
        assert_eq!(t, "Present your\nservices");
        assert_eq!(r, vec![(8, 12)]);
        assert_eq!(typed_len(&t), 20);
        let (t, r) = shown_text("a*b", TextCase::Upper, true);
        assert_eq!((t.as_str(), r), ("AB", vec![(1, 2)]));
        assert_eq!(shown_text("*x*", TextCase::None, false).0, "*x*");
    }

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
