//! Motion-Graphics-Clips (docs/PLAN-ki-schnitt.md, K4): Skript + Werte zum Zeitpunkt t als
//! `MotionSpec`. Ausgeführt und gerastert wird in `vx-motion` – EIN Renderer für Vorschau (WASM)
//! und Export (nativ). Das Skript meldet seine Einstellungen selbst (`fn params()`); ihre Werte stehen
//! als normale Generator-Parameter am Clip (keyframefähig, kein eigenes Schema).

use crate::model::{GeneratorClip, ParamValue};
use crate::resolve::evaluate;
use crate::time::{FLICKS_PER_SECOND, Flicks};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use ts_rs::TS;

/// Generator eines Motion-Graphics-Clips.
pub const MOTION_GENERATOR: &str = "core.motion";
/// Parameter mit dem Skript-Text; alle anderen Parameter des Clips sind Werte für das Skript.
pub const SCRIPT_PARAM: &str = "script";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct MotionSpec {
    pub script: String,
    /// Sekunden seit Clipanfang.
    pub time: f64,
    /// Länge des Clips in Sekunden.
    pub duration: f64,
    /// Werte der Skript-Einstellungen zu diesem Zeitpunkt (Keyframes ausgewertet).
    pub values: BTreeMap<String, ParamValue>,
}

/// Werte eines Motion-Clips zur Clip-Zeit `t`.
pub fn motion_spec(clip: &GeneratorClip, t: Flicks) -> MotionSpec {
    let script = match clip.params.get(SCRIPT_PARAM).map(|p| evaluate(p, t)) {
        Some(ParamValue::Text(s)) => s,
        _ => crate::effects::manifest(MOTION_GENERATOR)
            .and_then(|m| m.params.iter().find(|p| p.name == SCRIPT_PARAM))
            .and_then(|p| match &p.default {
                ParamValue::Text(s) => Some(s.clone()),
                _ => None,
            })
            .unwrap_or_default(),
    };
    let values = clip
        .params
        .iter()
        .filter(|(name, _)| name.as_str() != SCRIPT_PARAM)
        .map(|(name, p)| (name.clone(), evaluate(p, t)))
        .collect();
    let seconds = |f: Flicks| f.0 as f64 / FLICKS_PER_SECOND as f64;
    MotionSpec {
        script,
        time: seconds(t),
        duration: seconds(clip.base.duration),
        values,
    }
}

/// Schriften, die ein Skript per `font("…")` benutzt – damit sie vor Export/Vorschau geladen werden
/// können, ohne das Skript auszuführen. Erfasst nur feste Texte (die üblich sind).
pub fn script_fonts(script: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut rest = script;
    while let Some(i) = rest.find("font(") {
        rest = &rest[i + 5..];
        let trimmed = rest.trim_start();
        if let Some(body) = trimmed.strip_prefix('"')
            && let Some(end) = body.find('"')
        {
            let id = &body[..end];
            let valid = !id.is_empty()
                && id
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-');
            if valid && !out.iter().any(|f| f == id) {
                out.push(id.to_owned());
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{ClipBase, Interpolation, Keyframe, Param};

    #[test]
    fn spec_takes_the_script_and_evaluates_other_params() {
        let mut params = BTreeMap::new();
        params.insert(
            SCRIPT_PARAM.into(),
            Param {
                value: ParamValue::Text("fn frame(c) { [] }".into()),
                keyframes: None,
            },
        );
        params.insert(
            "size".into(),
            Param {
                value: ParamValue::Number(1.0),
                keyframes: Some(vec![
                    Keyframe {
                        t: Flicks::ZERO,
                        v: ParamValue::Number(0.0),
                        interp: Interpolation::Linear,
                        ease: None,
                    },
                    Keyframe {
                        t: Flicks::from_seconds(2),
                        v: ParamValue::Number(10.0),
                        interp: Interpolation::Linear,
                        ease: None,
                    },
                ]),
            },
        );
        let clip = GeneratorClip {
            base: ClipBase {
                id: "c".into(),
                start: Flicks::ZERO,
                duration: Flicks::from_seconds(4),
                enabled: true,
                link_group: None,
                effects: vec![],
                markers: vec![],
            },
            generator_id: MOTION_GENERATOR.into(),
            params,
        };
        let spec = motion_spec(&clip, Flicks::from_seconds(1));
        assert_eq!(spec.script, "fn frame(c) { [] }");
        assert_eq!((spec.time, spec.duration), (1.0, 4.0));
        assert_eq!(spec.values.get("size"), Some(&ParamValue::Number(5.0)));
        assert!(!spec.values.contains_key(SCRIPT_PARAM));
    }

    #[test]
    fn finds_literal_fonts() {
        let fonts =
            script_fonts(r#"text("a").font("roboto"); text("b").font( "bebas-neue" ).font(name)"#);
        assert_eq!(fonts, vec!["roboto", "bebas-neue"]);
    }
}
