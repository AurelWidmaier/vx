//! Projektdateien auf der Platte: atomar speichern, Backups, öffnen, „Zuletzt geöffnet“.
//!
//! Alle Funktionen hier sind reine Dateisystem-Logik ohne Tauri-Abhängigkeit, damit sie mit
//! temporären Ordnern getestet werden können. Die Tauri-Commands in `lib.rs` reichen nur durch.

use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use thiserror::Error;
use vx_core::migrate::{LoadError, load_project};
use vx_core::model::ProjectFile;
use vx_core::validate::validate;

/// So viele ältere Stände pro Projekt bleiben im Backup-Ordner.
pub const BACKUPS_PER_PROJECT: usize = 10;
/// So viele Einträge zeigt die Startseite unter „Zuletzt geöffnet“.
pub const MAX_RECENT: usize = 30;

#[derive(Debug, Error)]
pub enum ProjectIoError {
    #[error("Datei konnte nicht gelesen/geschrieben werden: {0}")]
    Io(#[from] std::io::Error),
    #[error("Projekt ist kein gültiges JSON: {0}")]
    Json(#[from] serde_json::Error),
    #[error("{0}")]
    Load(#[from] LoadError),
    #[error("Projekt wird nicht gespeichert, weil es inkonsistent ist:\n{0}")]
    Invalid(String),
}

// Tauri-Commands brauchen serialisierbare Fehler; für die UI reicht der Text.
impl Serialize for ProjectIoError {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(&self.to_string())
    }
}

/// Prüft das Projekt und schreibt es atomar: erst in eine Temp-Datei daneben, dann Umbenennen.
/// Ein Absturz mitten im Schreiben hinterlässt so nie eine halbe Projektdatei.
/// Der bisherige Stand wandert vorher in den Backup-Ordner.
pub fn save_project_file(
    path: &Path,
    json: &str,
    backup_root: &Path,
) -> Result<(), ProjectIoError> {
    let project: ProjectFile = serde_json::from_str(json)?;
    if let Err(issues) = validate(&project) {
        let text = issues
            .iter()
            .map(ToString::to_string)
            .collect::<Vec<_>>()
            .join("\n");
        return Err(ProjectIoError::Invalid(text));
    }
    let pretty = vx_core::migrate::save_project(&project)?;

    if path.exists() {
        backup_existing(path, &project.id, backup_root)?;
    }

    let tmp = path.with_extension("vxproj.tmp");
    {
        let mut file = fs::File::create(&tmp)?;
        file.write_all(pretty.as_bytes())?;
        // Erst auf die Platte zwingen, dann umbenennen – sonst kann nach einem Stromausfall
        // eine leere Datei unter dem richtigen Namen stehen.
        file.sync_all()?;
    }
    fs::rename(&tmp, path)?; // ersetzt unter Windows eine vorhandene Datei (MoveFileEx)
    Ok(())
}

/// Lädt eine Projektdatei, migriert sie auf das aktuelle Schema und validiert sie.
/// Gibt das Projekt als JSON im aktuellen Schema zurück.
pub fn open_project_file(path: &Path) -> Result<String, ProjectIoError> {
    let text = fs::read_to_string(path)?;
    let project = load_project(&text)?;
    Ok(vx_core::migrate::save_project(&project)?)
}

fn backup_existing(
    path: &Path,
    project_id: &str,
    backup_root: &Path,
) -> Result<(), ProjectIoError> {
    // Projekt-ID statt Dateiname als Ordner: Umbenennen/Verschieben der Datei behält die Historie.
    let dir = backup_root.join(sanitize(project_id));
    fs::create_dir_all(&dir)?;
    let millis = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    fs::copy(path, dir.join(format!("{millis}.vxproj")))?;
    prune_backups(&dir, BACKUPS_PER_PROJECT)?;
    Ok(())
}

fn prune_backups(dir: &Path, keep: usize) -> Result<(), ProjectIoError> {
    let mut files: Vec<PathBuf> = fs::read_dir(dir)?
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| p.extension().is_some_and(|e| e == "vxproj"))
        .collect();
    // Dateinamen sind Millisekunden-Zeitstempel → lexikografisch = zeitlich bei gleicher Länge.
    files.sort_by_key(|p| {
        (
            p.file_name().map(|n| n.len()),
            p.file_name().map(|n| n.to_owned()),
        )
    });
    let excess = files.len().saturating_sub(keep);
    for old in &files[..excess] {
        fs::remove_file(old)?;
    }
    Ok(())
}

fn sanitize(id: &str) -> String {
    id.chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '_' || c == '-' {
                c
            } else {
                '_'
            }
        })
        .collect()
}

// ---------------------------------------------------------------------------
// Zuletzt geöffnet
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecentProject {
    pub path: String,
    pub name: String,
    /// ISO-8601, Zeitpunkt des letzten Öffnens/Speicherns in VX.
    pub last_opened: String,
    /// Wird beim Auflisten frisch geprüft, nicht gespeichert.
    #[serde(default, skip_deserializing)]
    pub missing: bool,
}

pub fn read_recent(file: &Path) -> Vec<RecentProject> {
    // Eine kaputte oder fehlende Liste ist kein Fehler – dann ist sie eben leer.
    let mut list: Vec<RecentProject> = fs::read_to_string(file)
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default();
    for entry in &mut list {
        entry.missing = !Path::new(&entry.path).is_file();
    }
    list
}

pub fn touch_recent(
    file: &Path,
    path: &str,
    name: &str,
    now_iso: &str,
) -> Result<(), ProjectIoError> {
    let mut list = read_recent(file);
    list.retain(|e| !same_path(&e.path, path));
    list.insert(
        0,
        RecentProject {
            path: path.to_owned(),
            name: name.to_owned(),
            last_opened: now_iso.to_owned(),
            missing: false,
        },
    );
    list.truncate(MAX_RECENT);
    write_recent(file, &list)
}

pub fn remove_recent(file: &Path, path: &str) -> Result<(), ProjectIoError> {
    let mut list = read_recent(file);
    list.retain(|e| !same_path(&e.path, path));
    write_recent(file, &list)
}

fn write_recent(file: &Path, list: &[RecentProject]) -> Result<(), ProjectIoError> {
    if let Some(dir) = file.parent() {
        fs::create_dir_all(dir)?;
    }
    fs::write(file, serde_json::to_string_pretty(list)?)?;
    Ok(())
}

/// Windows-Pfade sind nicht case-sensitiv, und `/` und `\` sind gleichwertig.
fn same_path(a: &str, b: &str) -> bool {
    let norm = |s: &str| s.replace('/', "\\").to_lowercase();
    norm(a) == norm(b)
}

#[cfg(test)]
mod tests {
    use super::*;

    const EXAMPLE: &str = include_str!("../../crates/vx-core/fixtures/example-project.json");
    const EXAMPLE_V0: &str = include_str!("../../crates/vx-core/fixtures/example-project-v0.json");

    #[test]
    fn save_writes_file_and_leaves_no_temp() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.vxproj");
        save_project_file(&path, EXAMPLE, &dir.path().join("backups")).unwrap();
        assert!(path.is_file());
        assert!(!dir.path().join("a.vxproj.tmp").exists());
        // Gespeichertes lässt sich wieder öffnen.
        open_project_file(&path).unwrap();
    }

    #[test]
    fn save_refuses_invalid_project_and_keeps_old_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.vxproj");
        let backups = dir.path().join("backups");
        save_project_file(&path, EXAMPLE, &backups).unwrap();
        let before = fs::read_to_string(&path).unwrap();

        let broken = EXAMPLE.replacen(r#""width": 1080"#, r#""width": 1081"#, 1);
        assert!(matches!(
            save_project_file(&path, &broken, &backups),
            Err(ProjectIoError::Invalid(_))
        ));
        assert_eq!(fs::read_to_string(&path).unwrap(), before);
    }

    #[test]
    fn overwriting_creates_backups_and_prunes_old_ones() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.vxproj");
        let backups = dir.path().join("backups");
        for _ in 0..(BACKUPS_PER_PROJECT + 3) {
            save_project_file(&path, EXAMPLE, &backups).unwrap();
            std::thread::sleep(std::time::Duration::from_millis(2)); // eindeutige Zeitstempel
        }
        let count = fs::read_dir(backups.join("p_7f3a")).unwrap().count();
        assert_eq!(count, BACKUPS_PER_PROJECT);
    }

    #[test]
    fn open_migrates_old_schema() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("old.vxproj");
        fs::write(&path, EXAMPLE_V0).unwrap();
        let json = open_project_file(&path).unwrap();
        assert!(json.contains(r#""schemaVersion": 1"#));
    }

    #[test]
    fn open_reports_missing_file() {
        let dir = tempfile::tempdir().unwrap();
        assert!(matches!(
            open_project_file(&dir.path().join("nope.vxproj")),
            Err(ProjectIoError::Io(_))
        ));
    }

    #[test]
    fn recent_list_moves_entries_to_front_and_flags_missing() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("recent.json");
        let existing = dir.path().join("a.vxproj");
        fs::write(&existing, "{}").unwrap();
        let existing = existing.to_string_lossy().to_string();

        touch_recent(&file, &existing, "A", "2026-10-16T10:00:00Z").unwrap();
        touch_recent(
            &file,
            "C:/gibt/es/nicht.vxproj",
            "B",
            "2026-10-16T11:00:00Z",
        )
        .unwrap();
        // Gleicher Pfad in anderer Schreibweise → kein Duplikat, wandert nach vorn.
        touch_recent(
            &file,
            &existing.to_uppercase(),
            "A2",
            "2026-10-16T12:00:00Z",
        )
        .unwrap();

        let list = read_recent(&file);
        assert_eq!(
            list.iter().map(|e| e.name.as_str()).collect::<Vec<_>>(),
            ["A2", "B"]
        );
        assert!(!list[0].missing);
        assert!(list[1].missing);

        remove_recent(&file, "c:\\gibt\\es\\nicht.vxproj").unwrap();
        assert_eq!(read_recent(&file).len(), 1);
    }

    #[test]
    fn corrupt_recent_list_reads_as_empty() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("recent.json");
        fs::write(&file, "kaputt").unwrap();
        assert!(read_recent(&file).is_empty());
    }
}
