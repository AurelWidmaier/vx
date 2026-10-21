//! Sticker (Emojis) – bei Bedarf geladen und in `%APPDATA%/dev.vx.editor/stickers/` gehalten,
//! nicht im Installer:
//!
//! - Bilder: Noto Emoji (Google, Apache-2.0; Flaggen gemeinfrei) als SVG, feste Version über
//!   jsDelivr (`NOTO`), Datei `<kennung>.svg`.
//! - Liste: emojibase-data (MIT) mit deutschen Namen und Suchbegriffen, feste Version (`EMOJIBASE`),
//!   gekürzt auf `catalog.json`.
//!
//! Vorschau (WASM) und Export (nativ) rastern dieselben Dateien mit `vx_text::svg`.

use crate::fonts::{FontError, get, write_atomic};
use crate::project_io::ProjectIoError;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

const NOTO: &str = "https://cdn.jsdelivr.net/gh/googlefonts/noto-emoji@v2.051";
const EMOJIBASE: &str = "https://cdn.jsdelivr.net/npm/emojibase-data@18.0.0/de/data.json";
/// Neuere Emojis hat die Noto-Version noch nicht.
const MAX_EMOJI_VERSION: f64 = 16.0;

/// Eintrag der Sticker-Liste.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StickerEntry {
    /// Dateikennung (Codepunkte klein, mit `_`, ohne Variantenwähler FE0F).
    pub id: String,
    pub emoji: String,
    pub label: String,
    pub tags: Vec<String>,
    /// emojibase-Gruppe (0 Smileys … 9 Flaggen).
    pub group: u8,
}

#[derive(Deserialize)]
struct EmojibaseEntry {
    hexcode: String,
    emoji: String,
    label: String,
    #[serde(default)]
    tags: Vec<String>,
    group: Option<u8>,
    #[serde(default)]
    version: f64,
}

pub fn sticker_dir(app: &AppHandle) -> Result<PathBuf, ProjectIoError> {
    Ok(app
        .path()
        .app_data_dir()
        .map_err(std::io::Error::other)?
        .join("stickers"))
}

/// emojibase-Hexcode („1F468-200D-1F469“) → Dateikennung („1f468_200d_1f469“), wie Noto.
fn file_id(hexcode: &str) -> String {
    hexcode
        .split('-')
        .filter(|c| !c.eq_ignore_ascii_case("FE0F"))
        .map(str::to_ascii_lowercase)
        .collect::<Vec<_>>()
        .join("_")
}

/// Sticker-Liste: einmal aus dem Netz (feste Version, ändert sich nicht), dann die Kopie.
pub fn catalog(dir: &Path) -> Result<Vec<StickerEntry>, FontError> {
    let file = dir.join("catalog.json");
    if let Some(list) = std::fs::read(&file)
        .ok()
        .and_then(|b| serde_json::from_slice::<Vec<StickerEntry>>(&b).ok())
    {
        return Ok(list);
    }
    let raw: Vec<EmojibaseEntry> = serde_json::from_slice(&get(EMOJIBASE)?)?;
    let list: Vec<StickerEntry> = raw
        .into_iter()
        // Gruppe 2 = Hautfarben-Bausteine, ohne Gruppe = Regionalbuchstaben
        .filter(|e| e.group.is_some_and(|g| g != 2) && e.version <= MAX_EMOJI_VERSION)
        .map(|e| StickerEntry {
            id: file_id(&e.hexcode),
            emoji: e.emoji,
            label: e.label,
            tags: e.tags,
            group: e.group.unwrap_or(0),
        })
        .collect();
    write_atomic(&file, &serde_json::to_vec(&list)?)?;
    Ok(list)
}

/// SVG eines Stickers bereitstellen (laden, falls nötig) → Pfad.
pub fn ensure(dir: &Path, id: &str) -> Result<PathBuf, FontError> {
    if !vx_core::sticker::is_valid_id(id) {
        return Err(FontError::InvalidId);
    }
    let path = dir.join(format!("{id}.svg"));
    if path.exists() {
        return Ok(path);
    }
    // Normale Emojis liegen in `svg/`, Flaggen (zwei Regionalbuchstaben) in `region-flags`.
    let name = format!("emoji_u{id}.svg");
    let data = get(&format!("{NOTO}/svg/{name}"))
        .or_else(|_| get(&format!("{NOTO}/third_party/region-flags/waved-svg/{name}")))?;
    // Nur echte SVG-Dateien speichern (keine Fehlerseite).
    if !data.windows(4).any(|w| w == b"<svg") {
        return Err(FontError::Network(format!("{id}: keine SVG-Datei")));
    }
    write_atomic(&path, &data)?;
    Ok(path)
}

/// Vor Export/Standbild/Titelbild: alle benutzten Sticker laden (Fehler → Ebene entfällt).
pub fn prepare(dir: &Path, project: &vx_core::model::ProjectFile) {
    use vx_core::model::{Clip, ParamValue};
    for seq in project.sequences.values() {
        for track in &seq.tracks {
            for clip in &track.clips {
                let Clip::Generator(g) = clip else { continue };
                if g.generator_id != vx_core::sticker::STICKER_GENERATOR {
                    continue;
                }
                let Some(ParamValue::Text(id)) = g.params.get("sticker").map(|p| &p.value) else {
                    continue;
                };
                if let Err(e) = ensure(dir, id) {
                    eprintln!("Sticker {id} nicht verfügbar: {e}");
                }
            }
        }
    }
}

#[tauri::command]
pub async fn sticker_catalog(app: AppHandle) -> Result<Vec<StickerEntry>, String> {
    let dir = sticker_dir(&app).map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || catalog(&dir).map_err(String::from))
        .await
        .map_err(|e| e.to_string())?
}

/// SVG eines Stickers (lädt bei Bedarf) als Binärantwort.
#[tauri::command]
pub async fn read_sticker(app: AppHandle, id: String) -> Result<tauri::ipc::Response, String> {
    let dir = sticker_dir(&app).map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let path = ensure(&dir, &id).map_err(String::from)?;
        std::fs::read(path)
            .map(tauri::ipc::Response::new)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn file_ids_follow_noto_names() {
        assert_eq!(file_id("1F600"), "1f600");
        assert_eq!(file_id("2764-FE0F"), "2764");
        assert_eq!(
            file_id("1F468-200D-1F469-200D-1F467"),
            "1f468_200d_1f469_200d_1f467"
        );
    }

    /// Braucht Netz: `cargo test -p vx stickers -- --ignored`.
    #[test]
    #[ignore]
    fn downloads_catalog_emoji_and_flag() {
        let dir = tempfile::tempdir().unwrap();
        let list = catalog(dir.path()).unwrap();
        assert!(list.len() > 1500, "{}", list.len());
        let grin = list.iter().find(|e| e.id == "1f600").unwrap();
        assert_eq!(grin.label, "grinsendes Gesicht");
        for id in ["1f600", "1f1e9_1f1ea", "2764"] {
            let path = ensure(dir.path(), id).unwrap();
            let img = vx_text::svg::rasterize_svg(&std::fs::read(path).unwrap(), 128.0);
            assert!(img.is_some(), "{id}");
        }
    }
}
