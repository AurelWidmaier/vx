//! Soundeffekte aus dem eigenen Inhalte-Repo `vx-content` (Kenney, CC0) – bei Bedarf geladen, nicht
//! im Installer. Feste Version über den Tag (`CONTENT`), Ablage in
//! `%APPDATA%/dev.vx.editor/sfx/<kennung>/<Name>.ogg`: ein geladener Sound ist danach ein normales
//! Medium (Import wie jede Datei), lesbarer Dateiname im Medienpool.

use crate::fonts::{FontError, get, write_atomic};
use crate::project_io::ProjectIoError;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

const CONTENT: &str = "https://cdn.jsdelivr.net/gh/AurelWidmaier/vx-content@v1";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SfxEntry {
    pub id: String,
    /// Pfad im Repo (`sfx/kenney/<paket>/<datei>.ogg`).
    pub file: String,
    pub label: String,
    pub category: String,
    /// Sekunden
    pub duration: f64,
    pub source: String,
    pub license: String,
    /// Deutscher Name, wo `label` englisch ist (eigene Sounds „VX“).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label_de: Option<String>,
    /// Anteil der Länge, der auf dem Ereignis liegen soll (Whoosh: 0,55); fehlt = Anfang.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub peak: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SfxCatalog {
    pub version: u32,
    /// Kategorie → Name je Sprache (`de`, `en`).
    pub categories: BTreeMap<String, BTreeMap<String, String>>,
    pub sounds: Vec<SfxEntry>,
}

pub fn sfx_dir(app: &AppHandle) -> Result<PathBuf, ProjectIoError> {
    Ok(app
        .path()
        .app_data_dir()
        .map_err(std::io::Error::other)?
        .join("sfx"))
}

/// Präfix der eigenen, synthetischen Sounds (`vx_core::sfx`).
const VX_PREFIX: &str = "vx.";
/// Ordner der erzeugten Dateien; neue Rezepte → neue Version (alte Projekte behalten ihre Datei).
const VX_DIR: &str = "vx-v1";

/// Liste der eigenen Sounds (Kategorie „vx“), immer verfügbar – auch ohne Netz.
fn vx_sounds() -> Vec<SfxEntry> {
    vx_core::sfx::SOUNDS
        .iter()
        .map(|s| SfxEntry {
            id: format!("{VX_PREFIX}{}", s.id),
            file: String::new(),
            label: s.en.to_owned(),
            label_de: Some(s.de.to_owned()),
            category: "vx".into(),
            duration: s.duration,
            source: "VX Studio".into(),
            license: "eigene Synthese".into(),
            peak: (s.peak > 0.0).then_some(s.peak),
        })
        .collect()
}

/// Liste: eigene Sounds und die Kenney-Liste (einmal aus dem Netz, dann die Kopie). Ohne Netz und
/// ohne Kopie bleiben die eigenen.
pub fn full_catalog(dir: &Path) -> SfxCatalog {
    let mut c = catalog(dir).unwrap_or_else(|_| SfxCatalog {
        version: 1,
        categories: BTreeMap::new(),
        sounds: Vec::new(),
    });
    c.categories.insert(
        "vx".into(),
        BTreeMap::from([("de".into(), "VX".into()), ("en".into(), "VX".into())]),
    );
    c.sounds.splice(0..0, vx_sounds());
    c
}

/// Eigenen Sound als WAV erzeugen (falls noch nicht da) → Pfad.
fn ensure_vx(dir: &Path, name: &str) -> Result<PathBuf, FontError> {
    let sound = vx_core::sfx::sound(name).ok_or(FontError::InvalidId)?;
    let path = dir.join(VX_DIR).join(format!("{}.wav", sound.en));
    if path.exists() {
        return Ok(path);
    }
    let samples = vx_core::sfx::synth(name).ok_or(FontError::InvalidId)?;
    write_atomic(&path, &vx_core::sfx::wav_bytes(&samples))?;
    Ok(path)
}

/// Liste: einmal aus dem Netz (fester Tag, ändert sich nicht), dann die Kopie.
pub fn catalog(dir: &Path) -> Result<SfxCatalog, FontError> {
    let file = dir.join("catalog.json");
    if let Some(c) = std::fs::read(&file)
        .ok()
        .and_then(|b| serde_json::from_slice::<SfxCatalog>(&b).ok())
    {
        return Ok(c);
    }
    let bytes = get(&format!("{CONTENT}/sfx/catalog.json"))?;
    let c: SfxCatalog = serde_json::from_slice(&bytes)?;
    write_atomic(&file, &bytes)?;
    Ok(c)
}

/// Dateiname aus dem Anzeigenamen (nur unbedenkliche Zeichen).
fn file_name(label: &str) -> String {
    let clean: String = label
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || c == ' ' || c == '-' {
                c
            } else {
                '_'
            }
        })
        .collect();
    format!("{}.ogg", clean.trim())
}

/// Sound bereitstellen (laden, falls nötig) → Pfad. Nur Kennungen aus der Liste (keine fremden URLs).
pub fn ensure(dir: &Path, id: &str) -> Result<PathBuf, FontError> {
    if let Some(name) = id.strip_prefix(VX_PREFIX) {
        return ensure_vx(dir, name);
    }
    let c = catalog(dir)?;
    let entry = c
        .sounds
        .iter()
        .find(|e| e.id == id)
        .ok_or(FontError::InvalidId)?;
    if !entry.file.starts_with("sfx/") || entry.file.contains("..") {
        return Err(FontError::InvalidId);
    }
    let path = dir.join(&entry.id).join(file_name(&entry.label));
    if path.exists() {
        return Ok(path);
    }
    let data = get(&format!("{CONTENT}/{}", entry.file))?;
    if !data.starts_with(b"OggS") {
        return Err(FontError::Network(format!("{id}: keine OGG-Datei")));
    }
    write_atomic(&path, &data)?;
    Ok(path)
}

#[tauri::command]
pub async fn sfx_catalog(app: AppHandle) -> Result<SfxCatalog, String> {
    let dir = sfx_dir(&app).map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || Ok(full_catalog(&dir)))
        .await
        .map_err(|e| e.to_string())?
}

/// Sound laden → Pfad der lokalen Datei (danach wie eine importierte Datei verwenden).
#[tauri::command]
pub async fn ensure_sfx(app: AppHandle, id: String) -> Result<String, String> {
    let dir = sfx_dir(&app).map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        ensure(&dir, &id)
            .map(|p| p.to_string_lossy().into_owned())
            .map_err(String::from)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn file_names_are_safe() {
        assert_eq!(
            file_name("Impact glass heavy 3"),
            "Impact glass heavy 3.ogg"
        );
        assert_eq!(file_name("a/b:c"), "a_b_c.ogg");
    }

    #[test]
    fn own_sounds_work_offline() {
        let dir = tempfile::tempdir().unwrap();
        // Keine Kopie der Kenney-Liste, kein Netz nötig: die eigenen Sounds sind trotzdem da.
        let c = vx_sounds();
        assert_eq!(c.len(), vx_core::sfx::SOUNDS.len());
        assert!(
            c.iter()
                .all(|e| e.id.starts_with(VX_PREFIX) && e.category == "vx")
        );
        let path = ensure(dir.path(), "vx.whoosh").unwrap();
        let wav = std::fs::read(&path).unwrap();
        assert!(wav.starts_with(b"RIFF"));
        assert_eq!(path.file_name().unwrap(), "Whoosh.wav");
        // zweiter Aufruf nimmt die Datei
        assert_eq!(ensure(dir.path(), "vx.whoosh").unwrap(), path);
        assert!(ensure(dir.path(), "vx.nope").is_err());
        // Probe: ffmpeg liest die Datei als Ton mit richtiger Länge
        if let Ok(p) = vx_media::probe(&path) {
            let secs = p.info.duration.0 as f64 / vx_core::time::FLICKS_PER_SECOND as f64;
            assert!((secs - 0.45).abs() < 0.01, "{secs}");
        }
    }

    /// Braucht Netz: `cargo test -p vx sfx -- --ignored`.
    #[test]
    #[ignore]
    fn downloads_catalog_and_a_sound() {
        let dir = tempfile::tempdir().unwrap();
        let c = catalog(dir.path()).unwrap();
        assert!(c.sounds.len() > 500);
        let path = ensure(dir.path(), "kenney-interface-sounds-back-001").unwrap();
        assert!(std::fs::read(&path).unwrap().starts_with(b"OggS"));
        assert!(ensure(dir.path(), "../evil").is_err());
    }
}
