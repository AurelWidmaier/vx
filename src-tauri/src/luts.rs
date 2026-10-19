//! LUT-Bibliothek der App (`%APPDATA%/dev.vx.editor/luts/`): Import prüft die `.cube`-Datei, benennt
//! sie nach ihrem Inhalt (BLAKE3) und kopiert sie hierher – Projekte verweisen nur auf diese
//! Kennung, ein verschobenes Original stört nicht. Vorschau bekommt die Daten als Binärantwort
//! (gleicher Parser wie der Export, `vx_core::lut`).
//!
//! Mitgelieferte LUTs (`presets/LUTs/*.cube`, im Paket als Ressource `luts/`) werden genauso
//! behandelt: beim ersten Auflisten nach ihrem Inhalt benannt in die Bibliothek kopiert (der Export
//! findet sie dort), aber nicht in `library.json` eingetragen – sie lassen sich nicht entfernen.

use crate::project_io::{self, ProjectIoError};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use tauri::{AppHandle, Manager};

/// Größte akzeptierte `.cube`-Datei (65³-LUTs haben ~7 MB).
const MAX_LUT_BYTES: u64 = 64 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LutEntry {
    pub id: String,
    pub name: String,
    /// 1 oder 3 (1D/3D)
    pub dims: u8,
    pub size: usize,
    /// Mit VX ausgeliefert (nicht entfernbar).
    #[serde(default)]
    pub bundled: bool,
}

pub fn lut_dir(app: &AppHandle) -> Result<PathBuf, ProjectIoError> {
    Ok(app
        .path()
        .app_data_dir()
        .map_err(std::io::Error::other)?
        .join("luts"))
}

fn library_file(app: &AppHandle) -> Result<PathBuf, ProjectIoError> {
    Ok(lut_dir(app)?.join("library.json"))
}

fn read_library(app: &AppHandle) -> Result<Vec<LutEntry>, ProjectIoError> {
    let text = project_io::read_config_file(&library_file(app)?)?;
    Ok(text
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default())
}

fn write_library(app: &AppHandle, list: &[LutEntry]) -> Result<(), ProjectIoError> {
    let json = serde_json::to_string_pretty(list).map_err(std::io::Error::other)?;
    project_io::write_config_file(&library_file(app)?, &json)
}

/// Kennung = Anfang des BLAKE3-Hashs des Inhalts (nur Hex – sicher als Dateiname).
fn lut_id(text: &str) -> String {
    blake3::hash(text.as_bytes()).to_hex()[..16].to_owned()
}

fn is_valid_id(id: &str) -> bool {
    !id.is_empty() && id.chars().all(|c| c.is_ascii_hexdigit())
}

#[tauri::command]
pub async fn import_lut(app: AppHandle, path: String) -> Result<LutEntry, String> {
    let src = Path::new(&path);
    let meta = std::fs::metadata(src).map_err(|e| e.to_string())?;
    if meta.len() > MAX_LUT_BYTES {
        return Err("Die Datei ist zu groß für eine LUT.".into());
    }
    let text = std::fs::read_to_string(src).map_err(|e| e.to_string())?;
    let lut = vx_core::lut::parse_cube(&text).map_err(|e| e.to_string())?;
    let id = lut_id(&text);
    let dir = lut_dir(&app).map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let target = dir.join(format!("{id}.cube"));
    if !target.is_file() {
        project_io::write_config_file(&target, &text).map_err(|e| e.to_string())?;
    }
    let entry = LutEntry {
        id: id.clone(),
        name: src
            .file_stem()
            .map(|s| s.to_string_lossy().into_owned())
            .unwrap_or_else(|| id.clone()),
        dims: match lut.kind {
            vx_core::lut::LutKind::OneD => 1,
            vx_core::lut::LutKind::ThreeD => 3,
        },
        size: lut.size,
        bundled: false,
    };
    let mut list = read_library(&app).map_err(|e| e.to_string())?;
    if !list.iter().any(|l| l.id == id) {
        list.push(entry.clone());
        write_library(&app, &list).map_err(|e| e.to_string())?;
    }
    Ok(list.into_iter().find(|l| l.id == id).unwrap_or(entry))
}

#[tauri::command]
pub async fn list_luts(app: AppHandle) -> Result<Vec<LutEntry>, String> {
    let dir = lut_dir(&app).map_err(|e| e.to_string())?;
    let mut list = bundled_luts(&app).to_vec();
    for l in read_library(&app).map_err(|e| e.to_string())? {
        if dir.join(format!("{}.cube", l.id)).is_file() && !list.iter().any(|b| b.id == l.id) {
            list.push(l);
        }
    }
    Ok(list)
}

/// Ordner der mitgelieferten LUTs: Ressource `luts/` des Pakets; im Entwicklungs-Build zur Not
/// direkt `presets/LUTs` im Repository.
fn bundled_dir(app: &AppHandle) -> Option<PathBuf> {
    let resource = app.path().resource_dir().ok().map(|d| d.join("luts"));
    if let Some(d) = resource.filter(|d| d.is_dir()) {
        return Some(d);
    }
    let dev = Path::new(env!("CARGO_MANIFEST_DIR")).join("../presets/LUTs");
    (cfg!(debug_assertions) && dev.is_dir()).then_some(dev)
}

/// Mitgelieferte LUTs (einmal je Programmlauf gelesen und in die Bibliothek kopiert).
fn bundled_luts(app: &AppHandle) -> &'static [LutEntry] {
    static BUNDLED: OnceLock<Vec<LutEntry>> = OnceLock::new();
    BUNDLED.get_or_init(|| {
        let (Some(src), Ok(dir)) = (bundled_dir(app), lut_dir(app)) else {
            return Vec::new();
        };
        let mut files: Vec<PathBuf> = std::fs::read_dir(&src)
            .map(|it| {
                it.filter_map(|e| e.ok().map(|e| e.path()))
                    .filter(|p| {
                        p.extension()
                            .is_some_and(|x| x.eq_ignore_ascii_case("cube"))
                    })
                    .collect()
            })
            .unwrap_or_default();
        files.sort();
        let _ = std::fs::create_dir_all(&dir);
        files
            .iter()
            .filter_map(|path| {
                let text = std::fs::read_to_string(path).ok()?;
                let lut = match vx_core::lut::parse_cube(&text) {
                    Ok(l) => l,
                    Err(e) => {
                        eprintln!("Mitgelieferte LUT {} unbrauchbar: {e}", path.display());
                        return None;
                    }
                };
                let id = lut_id(&text);
                let target = dir.join(format!("{id}.cube"));
                if !target.is_file() {
                    project_io::write_config_file(&target, &text).ok()?;
                }
                Some(LutEntry {
                    id,
                    name: display_name(&path.file_stem()?.to_string_lossy()),
                    dims: match lut.kind {
                        vx_core::lut::LutKind::OneD => 1,
                        vx_core::lut::LutKind::ThreeD => 3,
                    },
                    size: lut.size,
                    bundled: true,
                })
            })
            .collect()
    })
}

/// Anzeigename aus dem Dateinamen: Kürzel der Quelle vorn weg (`VEL_`, `YT_`), `_` → Leerzeichen.
fn display_name(stem: &str) -> String {
    let rest = match stem.split_once('_') {
        Some((prefix, rest))
            if (2..=4).contains(&prefix.len())
                && prefix.chars().all(|c| c.is_ascii_uppercase())
                && !rest.is_empty() =>
        {
            rest
        }
        _ => stem,
    };
    rest.replace('_', " ")
}

/// Aus der Liste nehmen. Die Datei bleibt liegen: Projekte, die sie benutzen, sehen sonst nur noch
/// „LUT fehlt“.
#[tauri::command]
pub async fn remove_lut(app: AppHandle, id: String) -> Result<(), String> {
    let list: Vec<LutEntry> = read_library(&app)
        .map_err(|e| e.to_string())?
        .into_iter()
        .filter(|l| l.id != id)
        .collect();
    write_library(&app, &list).map_err(|e| e.to_string())
}

/// LUT-Daten für die Vorschau (f32 little endian, Aufbau siehe `vx_core::lut::Lut::to_floats`).
#[tauri::command]
pub async fn read_lut(app: AppHandle, id: String) -> Result<tauri::ipc::Response, String> {
    if !is_valid_id(&id) {
        return Err("ungültige LUT-Kennung".into());
    }
    let path = lut_dir(&app)
        .map_err(|e| e.to_string())?
        .join(format!("{id}.cube"));
    let text = std::fs::read_to_string(path).map_err(|e| e.to_string())?;
    let lut = vx_core::lut::parse_cube(&text).map_err(|e| e.to_string())?;
    let bytes: Vec<u8> = lut
        .to_floats()
        .iter()
        .flat_map(|f| f.to_le_bytes())
        .collect();
    Ok(tauri::ipc::Response::new(bytes))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_are_stable_hex() {
        let a = lut_id("LUT_1D_SIZE 2\n0 0 0\n1 1 1\n");
        assert_eq!(a.len(), 16);
        assert!(is_valid_id(&a));
        assert_eq!(a, lut_id("LUT_1D_SIZE 2\n0 0 0\n1 1 1\n"));
        assert!(!is_valid_id("../x"));
    }

    #[test]
    fn display_names_drop_the_source_prefix() {
        assert_eq!(display_name("VEL_Berlin_Sky"), "Berlin Sky");
        assert_eq!(display_name("YT_Moody_Dark"), "Moody Dark");
        assert_eq!(display_name("VEL_2Strip_Process"), "2Strip Process");
        assert_eq!(display_name("Teal_Orange"), "Teal Orange");
        assert_eq!(display_name("LOOK"), "LOOK");
    }
}
