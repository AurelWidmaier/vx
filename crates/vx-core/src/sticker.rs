//! Sticker-Clips (Emojis u. a. als SVG): Werte zum Zeitpunkt t als `StickerSpec`. Gerastert wird
//! in `vx-text` (resvg) – EIN Rasterer für Vorschau (WASM) und Export (nativ).
//!
//! Die Größe ist wie bei Text in Pixeln einer 1080 px hohen Fläche angegeben (Kantenlänge des
//! Quadrats, in das der Sticker eingepasst wird).

use crate::model::{GeneratorClip, ParamValue};
use crate::resolve::evaluate;
use crate::text::REFERENCE_HEIGHT;
use crate::time::Flicks;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// Generator eines Sticker-Clips.
pub const STICKER_GENERATOR: &str = "core.sticker";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct StickerSpec {
    /// Kennung der SVG-Datei (Emoji: Codepunkte hexadezimal, klein, mit „_“ verbunden).
    pub id: String,
    /// Kantenlänge in Pixeln der Ausgabe (schon aufs Format gerechnet).
    pub size: f64,
}

/// Kennungen wie Dateinamen: Kleinbuchstaben, Ziffern, `_` und `-` (sicher als Dateiname).
pub fn is_valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 120
        && id
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_' || b == b'-')
}

/// Werte eines Sticker-Clips zur Clip-Zeit `t`.
pub fn sticker_spec(clip: &GeneratorClip, t: Flicks, seq_height: f64) -> StickerSpec {
    let m = crate::effects::manifest(STICKER_GENERATOR);
    let default = |name: &str| {
        m.and_then(|m| m.params.iter().find(|p| p.name == name))
            .map(|p| p.default.clone())
    };
    let get = |name: &str| {
        clip.params
            .get(name)
            .map(|p| evaluate(p, t))
            .or_else(|| default(name))
    };
    let id = match get("sticker") {
        Some(ParamValue::Text(s)) if is_valid_id(&s) => s,
        _ => "1f600".to_owned(),
    };
    let size = match get("size") {
        Some(ParamValue::Number(n)) => n.clamp(1.0, 4000.0),
        _ => 360.0,
    };
    StickerSpec {
        id,
        size: size * seq_height / REFERENCE_HEIGHT,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_are_safe_file_names() {
        assert!(is_valid_id("1f468_200d_1f469"));
        assert!(!is_valid_id("../x"));
        assert!(!is_valid_id("1F600"));
        assert!(!is_valid_id(""));
    }
}
