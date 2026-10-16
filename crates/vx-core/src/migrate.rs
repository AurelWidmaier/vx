//! Laden von Projektdateien inkl. Schema-Migration.
//!
//! Ablauf: JSON → `serde_json::Value` → Migrationsschritte vN → vN+1 bis zur aktuellen Version
//! → typisiertes `ProjectFile` → `validate`. Migrationen arbeiten bewusst auf dem untypisierten
//! JSON, weil die alten Rust-Typen nach einer Schemaänderung nicht mehr existieren.
//!
//! Neue Schemaversion einführen:
//! 1. `PROJECT_SCHEMA_VERSION` erhöhen,
//! 2. Funktion `vN_to_vN1` schreiben und in `MIGRATIONS` eintragen,
//! 3. alte Beispieldatei als Fixture behalten und einen Test „lädt vN“ ergänzen.

use crate::PROJECT_SCHEMA_VERSION;
use crate::model::{PROJECT_FORMAT, ProjectFile};
use crate::validate::{ValidationIssue, validate};
use serde_json::{Map, Value};
use thiserror::Error;

#[derive(Debug, Error)]
pub enum LoadError {
    #[error("Datei ist kein gültiges JSON: {0}")]
    Json(#[from] serde_json::Error),
    #[error("Keine VX-Projektdatei")]
    NotAProject,
    #[error(
        "Projekt wurde mit einer neueren VX-Version erstellt (Schema {found}, unterstützt bis {supported})"
    )]
    TooNew { found: u64, supported: u32 },
    #[error("Migration von Schema {from} fehlgeschlagen: {reason}")]
    Migration { from: u32, reason: String },
    #[error("Projekt ist inkonsistent ({} Probleme)", .0.len())]
    Invalid(Vec<ValidationIssue>),
}

type Migration = fn(&mut Map<String, Value>) -> Result<(), String>;

/// `MIGRATIONS[n]` hebt eine Datei von Schema n auf n + 1.
const MIGRATIONS: [Migration; PROJECT_SCHEMA_VERSION as usize] = [v0_to_v1];

/// Lädt, migriert und validiert eine Projektdatei.
pub fn load_project(json: &str) -> Result<ProjectFile, LoadError> {
    let project = migrate_to_current(serde_json::from_str(json)?)?;
    validate(&project).map_err(LoadError::Invalid)?;
    Ok(project)
}

/// Serialisiert ein Projekt. Gegenstück zu `load_project`; Pretty-Print für lesbare Diffs.
pub fn save_project(project: &ProjectFile) -> Result<String, serde_json::Error> {
    serde_json::to_string_pretty(project)
}

pub fn migrate_to_current(value: Value) -> Result<ProjectFile, LoadError> {
    let Value::Object(mut obj) = value else {
        return Err(LoadError::NotAProject);
    };
    let mut version = detect_version(&obj)?;
    while version < PROJECT_SCHEMA_VERSION {
        MIGRATIONS[version as usize](&mut obj).map_err(|reason| LoadError::Migration {
            from: version,
            reason,
        })?;
        version += 1;
        obj.insert("schemaVersion".into(), version.into());
    }
    Ok(serde_json::from_value(Value::Object(obj))?)
}

fn detect_version(obj: &Map<String, Value>) -> Result<u32, LoadError> {
    match (obj.get("format"), obj.get("schemaVersion")) {
        (Some(Value::String(f)), Some(v)) if f == PROJECT_FORMAT => {
            let found = v.as_u64().ok_or(LoadError::NotAProject)?;
            if found > PROJECT_SCHEMA_VERSION as u64 {
                // Nie still herunterkonvertieren: Speichern würde Daten der neueren Version löschen.
                return Err(LoadError::TooNew {
                    found,
                    supported: PROJECT_SCHEMA_VERSION,
                });
            }
            Ok(found as u32)
        }
        // Schema 0 = Entwurfsformat vor Version 1 (ohne `format`/`schemaVersion`),
        // erkennbar an `rootSequenceId`.
        (None, None) if obj.contains_key("rootSequenceId") => Ok(0),
        _ => Err(LoadError::NotAProject),
    }
}

/// Schema 0 → 1: Kennung ergänzen; `VideoInfo.colorSpace`/`hdr` wurden zu
/// `bitDepth` + `color { primaries, transfer, matrix, range }`.
fn v0_to_v1(obj: &mut Map<String, Value>) -> Result<(), String> {
    obj.insert("format".into(), PROJECT_FORMAT.into());
    let Some(Value::Object(media)) = obj.get_mut("media") else {
        return Ok(());
    };
    for asset in media.values_mut() {
        let Some(video) = asset
            .pointer_mut("/info/video")
            .and_then(Value::as_object_mut)
        else {
            continue;
        };
        let space = video
            .remove("colorSpace")
            .and_then(|v| v.as_str().map(str::to_owned));
        let hdr = video
            .remove("hdr")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        let space = space.unwrap_or_else(|| "bt709".into());
        // HDR ohne nähere Angabe: HLG annehmen (iPhone-Standard); wird beim nächsten Probe korrigiert.
        let transfer = if hdr {
            "arib-std-b67".to_owned()
        } else {
            space.clone()
        };
        let matrix = if space == "bt2020" {
            "bt2020nc".to_owned()
        } else {
            space.clone()
        };
        video.insert("bitDepth".into(), (if hdr { 10 } else { 8 }).into());
        video.insert(
            "color".into(),
            serde_json::json!({ "primaries": space, "transfer": transfer, "matrix": matrix, "range": "limited" }),
        );
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::ColorRange;

    const EXAMPLE_V1: &str = include_str!("../fixtures/example-project.json");
    const EXAMPLE_V0: &str = include_str!("../fixtures/example-project-v0.json");

    #[test]
    fn loads_current_version() {
        let p = load_project(EXAMPLE_V1).unwrap();
        assert_eq!(p.schema_version, PROJECT_SCHEMA_VERSION);
    }

    #[test]
    fn save_then_load_is_identity() {
        let p = load_project(EXAMPLE_V1).unwrap();
        let again = load_project(&save_project(&p).unwrap()).unwrap();
        assert_eq!(again, p);
    }

    #[test]
    fn migrates_v0_draft() {
        let p = load_project(EXAMPLE_V0).unwrap();
        assert_eq!(p.format, PROJECT_FORMAT);
        assert_eq!(p.schema_version, 1);
        let video = p.media["m_01"].info.video.as_ref().unwrap();
        assert_eq!(video.bit_depth, 10);
        assert_eq!(video.color.primaries, "bt2020");
        assert_eq!(video.color.transfer, "arib-std-b67");
        assert_eq!(video.color.matrix, "bt2020nc");
        assert_eq!(video.color.range, ColorRange::Limited);
    }

    #[test]
    fn rejects_newer_schema() {
        let newer = EXAMPLE_V1.replacen(r#""schemaVersion": 1"#, r#""schemaVersion": 99"#, 1);
        assert!(matches!(
            load_project(&newer),
            Err(LoadError::TooNew { found: 99, .. })
        ));
    }

    #[test]
    fn rejects_foreign_json() {
        assert!(matches!(
            load_project(r#"{"hello":"world"}"#),
            Err(LoadError::NotAProject)
        ));
        assert!(matches!(
            load_project("[1,2,3]"),
            Err(LoadError::NotAProject)
        ));
        assert!(matches!(load_project("{ kaputt"), Err(LoadError::Json(_))));
    }

    #[test]
    fn rejects_invalid_project() {
        let broken = EXAMPLE_V1.replacen(r#""width": 1080"#, r#""width": 1081"#, 1);
        assert!(
            matches!(load_project(&broken), Err(LoadError::Invalid(issues)) if issues.len() == 1)
        );
    }
}
