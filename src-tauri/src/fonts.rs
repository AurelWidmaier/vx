//! Schriften aus Fontsource (Google Fonts u. a., fast alle OFL): Katalog und Schriftdateien werden
//! bei Bedarf geladen und in `%APPDATA%/dev.vx.editor/fonts/` gehalten – nicht im Installer.
//!
//! - `catalog.json`: Liste aller Schriften (`api.fontsource.org/v1/fonts`), höchstens eine Woche alt;
//!   ohne Netz gilt die letzte Kopie.
//! - `<id>/meta.json`: Angaben der Schrift inkl. `npmVersion` – Dateien kommen aus genau dieser
//!   Version (jsDelivr), damit ein Projekt nicht durch ein Schrift-Update anders aussieht.
//! - `<id>/<zeichensatz>-<stärke>-<stil>.ttf`: nur latin + latin-ext, je Schnitt bei Bedarf.
//!
//! Vorschau (WASM) und Export (nativ) lesen dieselben Dateien.

use crate::project_io::ProjectIoError;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};
use tauri::{AppHandle, Manager};

const CATALOG_URL: &str = "https://api.fontsource.org/v1/fonts";
const CATALOG_MAX_AGE: Duration = Duration::from_secs(7 * 24 * 3600);
/// Zeichensätze, die geladen werden (Deutsch, Westeuropa, Osteuropa).
const SUBSETS: [&str; 2] = ["latin", "latin-ext"];
/// Lizenzen, die eine Nutzung in Videos ohne Weiteres erlauben.
const LICENSES: [&str; 6] = [
    "OFL-1.1",
    "Apache-2.0",
    "UFL-1.0",
    "CC0-1.0",
    "mit",
    "Unlicense",
];

#[derive(Debug, thiserror::Error)]
pub enum FontError {
    #[error("ungültige Schrift-Kennung")]
    InvalidId,
    #[error("Netzwerk: {0}")]
    Network(String),
    #[error(transparent)]
    Io(#[from] std::io::Error),
    #[error(transparent)]
    Json(#[from] serde_json::Error),
}

impl From<FontError> for String {
    fn from(e: FontError) -> String {
        e.to_string()
    }
}

/// Eintrag der Schriftliste (gekürzt auf das, was die App braucht).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogEntry {
    pub id: String,
    pub family: String,
    pub weights: Vec<u16>,
    pub styles: Vec<String>,
    pub subsets: Vec<String>,
    #[serde(default)]
    pub category: String,
    #[serde(default)]
    pub license: String,
}

/// Angaben einer geladenen Schrift (`<id>/meta.json`).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FontMeta {
    pub id: String,
    pub family: String,
    pub npm_version: String,
    pub weights: Vec<u16>,
    pub styles: Vec<String>,
    pub subsets: Vec<String>,
    #[serde(default)]
    pub license: String,
    #[serde(default)]
    pub source: String,
}

pub fn font_dir(app: &AppHandle) -> Result<PathBuf, ProjectIoError> {
    Ok(app
        .path()
        .app_data_dir()
        .map_err(std::io::Error::other)?
        .join("fonts"))
}

/// Kennungen wie bei Fontsource: Kleinbuchstaben, Ziffern, Bindestrich (sicher als Ordnername).
pub fn is_valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 80
        && id
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

fn is_valid_file(name: &str) -> bool {
    name.ends_with(".ttf")
        && name
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' || b == b'.')
        && !name.contains("..")
}

pub(crate) fn get(url: &str) -> Result<Vec<u8>, FontError> {
    let config = ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(30)))
        .tls_config(
            ureq::tls::TlsConfig::builder()
                .provider(ureq::tls::TlsProvider::NativeTls)
                // Zertifikate aus dem Windows-Speicher (nicht mitgelieferte Wurzeln).
                .root_certs(ureq::tls::RootCerts::PlatformVerifier)
                .build(),
        )
        .build();
    let agent: ureq::Agent = config.into();
    let mut res = agent
        .get(url)
        .call()
        .map_err(|e| FontError::Network(e.to_string()))?;
    res.body_mut()
        .with_config()
        .limit(16 * 1024 * 1024)
        .read_to_vec()
        .map_err(|e| FontError::Network(e.to_string()))
}

/// Atomar schreiben (Temp + Umbenennen): ein abgebrochener Download hinterlässt keine halbe Datei.
pub(crate) fn write_atomic(path: &Path, data: &[u8]) -> Result<(), FontError> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let tmp = path.with_extension("part");
    std::fs::write(&tmp, data)?;
    std::fs::rename(&tmp, path)?;
    Ok(())
}

/// Schriftliste: aus dem Netz, wenn die Kopie fehlt oder älter als eine Woche ist, sonst (oder
/// offline) die Kopie. Nur freie Lizenzen und Schriften mit lateinischem Zeichensatz.
pub fn catalog(dir: &Path) -> Result<Vec<CatalogEntry>, FontError> {
    let file = dir.join("catalog.json");
    let fresh = std::fs::metadata(&file)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| SystemTime::now().duration_since(t).ok())
        .is_some_and(|age| age < CATALOG_MAX_AGE);
    let bytes = if fresh {
        std::fs::read(&file)?
    } else {
        match get(CATALOG_URL) {
            Ok(b) => {
                // Erst prüfen, dann speichern: eine kaputte Antwort ersetzt nicht die alte Liste.
                serde_json::from_slice::<Vec<CatalogEntry>>(&b)?;
                write_atomic(&file, &b)?;
                b
            }
            Err(e) => match std::fs::read(&file) {
                Ok(b) => b,
                Err(_) => return Err(e),
            },
        }
    };
    let list: Vec<CatalogEntry> = serde_json::from_slice(&bytes)?;
    Ok(list
        .into_iter()
        .filter(|f| {
            LICENSES.contains(&f.license.as_str()) && f.subsets.iter().any(|s| s == "latin")
        })
        .collect())
}

/// Angaben einer Schrift; beim ersten Mal aus dem Netz (dabei wird die Version festgehalten).
pub fn meta(dir: &Path, id: &str) -> Result<FontMeta, FontError> {
    if !is_valid_id(id) {
        return Err(FontError::InvalidId);
    }
    let file = dir.join(id).join("meta.json");
    if let Some(m) = std::fs::read(&file)
        .ok()
        .and_then(|t| serde_json::from_slice::<FontMeta>(&t).ok())
    {
        return Ok(m);
    }
    let bytes = get(&format!("{CATALOG_URL}/{id}"))?;
    let m: FontMeta = serde_json::from_slice(&bytes)?;
    if m.id != id || !is_valid_version(&m.npm_version) {
        return Err(FontError::InvalidId);
    }
    write_atomic(&file, &serde_json::to_vec_pretty(&m)?)?;
    Ok(m)
}

fn is_valid_version(v: &str) -> bool {
    !v.is_empty() && v.bytes().all(|b| b.is_ascii_digit() || b == b'.')
}

/// Der nächstliegende vorhandene Schnitt (Stärke; kursiv nur, wenn es ihn gibt).
fn variant(meta: &FontMeta, weight: u16, italic: bool) -> (u16, &'static str) {
    let w = meta
        .weights
        .iter()
        .copied()
        // Gleich weit weg: wie CSS ab 500 den kräftigeren, darunter den leichteren Schnitt.
        .min_by_key(|w| {
            let tie = if weight >= 500 {
                *w < weight
            } else {
                *w > weight
            };
            ((i32::from(*w) - i32::from(weight)).abs(), tie)
        })
        .unwrap_or(400);
    let style = if italic && meta.styles.iter().any(|s| s == "italic") {
        "italic"
    } else {
        "normal"
    };
    (w, style)
}

/// Dateien eines Schnitts bereitstellen (fehlende laden) → Dateinamen im Ordner `<id>`.
pub fn ensure(dir: &Path, id: &str, weight: u16, italic: bool) -> Result<Vec<String>, FontError> {
    let meta = meta(dir, id)?;
    let (w, style) = variant(&meta, weight, italic);
    let mut files = Vec::new();
    for subset in SUBSETS
        .iter()
        .filter(|s| meta.subsets.iter().any(|m| m == *s))
    {
        let name = format!("{subset}-{w}-{style}.ttf");
        let path = dir.join(id).join(&name);
        if !path.exists() {
            let url = format!(
                "https://cdn.jsdelivr.net/fontsource/fonts/{id}@{}/{name}",
                meta.npm_version
            );
            let data = get(&url)?;
            write_atomic(&path, &data)?;
        }
        files.push(name);
    }
    Ok(files)
}

/// Alle Schnitte, die Text-Clips eines Projekts benutzen (auch in Keyframes) – vor dem Export.
pub fn project_variants(project: &vx_core::model::ProjectFile) -> Vec<(String, u16, bool)> {
    use vx_core::model::{Clip, ParamValue};
    let values = |p: Option<&vx_core::model::Param>| -> Vec<ParamValue> {
        p.map(|p| {
            std::iter::once(p.value.clone())
                .chain(p.keyframes.iter().flatten().map(|k| k.v.clone()))
                .collect()
        })
        .unwrap_or_default()
    };
    let mut out = Vec::new();
    for seq in project.sequences.values() {
        for track in &seq.tracks {
            for clip in &track.clips {
                let Clip::Generator(g) = clip else { continue };
                // Motion Graphics: Schriften aus `font("…")` im Skript, normal und fett.
                if g.generator_id == vx_core::motion::MOTION_GENERATOR {
                    if let Some(ParamValue::Text(script)) = g
                        .params
                        .get(vx_core::motion::SCRIPT_PARAM)
                        .map(|p| p.value.clone())
                    {
                        for id in vx_core::motion::script_fonts(&script) {
                            out.push((id.clone(), 400, false));
                            out.push((id, 700, false));
                        }
                    }
                    continue;
                }
                if g.generator_id != vx_core::text::TEXT_GENERATOR {
                    continue;
                }
                let fonts: Vec<String> = values(g.params.get("font"))
                    .into_iter()
                    .filter_map(|v| match v {
                        ParamValue::Text(s) => Some(s),
                        _ => None,
                    })
                    .collect();
                let fonts = if fonts.is_empty() {
                    vec![vx_text::DEFAULT_FONT.to_owned()]
                } else {
                    fonts
                };
                let weights: Vec<u16> = values(g.params.get("weight"))
                    .into_iter()
                    .filter_map(|v| match v {
                        ParamValue::Number(n) => Some(n.clamp(100.0, 900.0) as u16),
                        _ => None,
                    })
                    .collect();
                let weights = if weights.is_empty() {
                    vec![400]
                } else {
                    weights
                };
                let italics: Vec<bool> = values(g.params.get("italic"))
                    .into_iter()
                    .filter_map(|v| match v {
                        ParamValue::Bool(b) => Some(b),
                        _ => None,
                    })
                    .collect();
                let italics = if italics.is_empty() {
                    vec![false]
                } else {
                    italics
                };
                for f in &fonts {
                    for w in &weights {
                        for i in &italics {
                            let v = (f.clone(), *w, *i);
                            if !out.contains(&v) {
                                out.push(v);
                            }
                        }
                    }
                }
            }
        }
    }
    out
}

/// Vor Export/Standbild/Titelbild: alle benutzten Schnitte laden. Fehler (offline, Schrift
/// zurückgezogen) halten den Export nicht auf – dann setzt vx-text mit dem nächsten Schnitt bzw. Inter.
pub fn prepare(dir: &Path, project: &vx_core::model::ProjectFile) {
    for (id, weight, italic) in project_variants(project) {
        if id == vx_text::DEFAULT_FONT && (weight == 400 || weight == 700) && !italic {
            continue; // mitgeliefert
        }
        if let Err(e) = ensure(dir, &id, weight, italic) {
            eprintln!(
                "Schrift {id} {weight}{} nicht verfügbar: {e}",
                if italic { " kursiv" } else { "" }
            );
        }
    }
}

#[tauri::command]
pub async fn font_catalog(app: AppHandle) -> Result<Vec<CatalogEntry>, String> {
    let dir = font_dir(&app).map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || catalog(&dir).map_err(String::from))
        .await
        .map_err(|e| e.to_string())?
}

/// Schnitt bereitstellen → Dateinamen (dann einzeln mit `read_font` holen).
#[tauri::command]
pub async fn ensure_font(
    app: AppHandle,
    id: String,
    weight: u16,
    italic: bool,
) -> Result<Vec<String>, String> {
    let dir = font_dir(&app).map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        ensure(&dir, &id, weight, italic).map_err(String::from)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Schriftdatei für die Vorschau (Binärantwort).
#[tauri::command]
pub async fn read_font(
    app: AppHandle,
    id: String,
    file: String,
) -> Result<tauri::ipc::Response, String> {
    if !is_valid_id(&id) || !is_valid_file(&file) {
        return Err(FontError::InvalidId.into());
    }
    let path = font_dir(&app)
        .map_err(|e| e.to_string())?
        .join(&id)
        .join(&file);
    let data = std::fs::read(path).map_err(|e| e.to_string())?;
    Ok(tauri::ipc::Response::new(data))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_and_files_are_safe() {
        assert!(is_valid_id("open-sans"));
        assert!(!is_valid_id("../x"));
        assert!(!is_valid_id("A"));
        assert!(is_valid_file("latin-ext-700-italic.ttf"));
        assert!(!is_valid_file("../latin-700-normal.ttf"));
        assert!(!is_valid_file("latin.otf"));
    }

    /// Braucht Netz: `cargo test -p vx fonts -- --ignored`.
    #[test]
    #[ignore]
    fn downloads_catalog_and_a_variant() {
        let dir = tempfile::tempdir().unwrap();
        let list = catalog(dir.path()).unwrap();
        assert!(list.len() > 1000, "{}", list.len());
        assert!(list.iter().any(|f| f.id == "roboto"));
        let files = ensure(dir.path(), "roboto", 650, true).unwrap();
        assert_eq!(files, ["latin-700-italic.ttf", "latin-ext-700-italic.ttf"]);
        let meta = meta(dir.path(), "roboto").unwrap();
        assert!(!meta.npm_version.is_empty());
        let mut r = vx_text::TextRenderer::new();
        for f in &files {
            r.add_font(
                "roboto",
                std::fs::read(dir.path().join("roboto").join(f)).unwrap(),
            );
        }
        assert!(r.has_font("roboto"));
    }

    #[test]
    fn nearest_variant() {
        let m = FontMeta {
            id: "x".into(),
            family: "X".into(),
            npm_version: "5.0.0".into(),
            weights: vec![300, 700],
            styles: vec!["normal".into()],
            subsets: vec!["latin".into()],
            license: String::new(),
            source: String::new(),
        };
        assert_eq!(variant(&m, 400, false), (300, "normal"));
        assert_eq!(variant(&m, 600, true), (700, "normal"));
    }
}
