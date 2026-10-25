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
const MIGRATIONS: [Migration; PROJECT_SCHEMA_VERSION as usize] = [
    v0_to_v1, v1_to_v2, v2_to_v3, v3_to_v4, v4_to_v5, v5_to_v6, v6_to_v7, v7_to_v8, v8_to_v9,
    v9_to_v10, v10_to_v11,
];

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
    let mut project: ProjectFile = serde_json::from_value(Value::Object(obj))?;
    // Effekt-Parameter auf den Stand der Manifeste heben (neue Parameter mit Standardwert).
    crate::effects::upgrade_effects(&mut project);
    Ok(project)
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

/// Schema 1 → 2: Ton, der deckungsgleich zu seinem verknüpften Videoclip liegt, wird im Videoclip
/// angezeigt (`embedded: true`) – so sieht ein importiertes Video wie ein einziger Clip aus.
fn v1_to_v2(obj: &mut Map<String, Value>) -> Result<(), String> {
    let Some(Value::Object(sequences)) = obj.get_mut("sequences") else {
        return Ok(());
    };
    for seq in sequences.values_mut() {
        let Some(tracks) = seq.get_mut("tracks").and_then(Value::as_array_mut) else {
            continue;
        };
        let clips_of = |t: &Value, kind: &str| -> Vec<Value> {
            if t.get("kind").and_then(Value::as_str) != Some(kind) {
                return Vec::new();
            }
            t.get("clips")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default()
        };
        // (linkGroup, start, duration) aller Videoclips
        let video: Vec<(String, Value, Value)> = tracks
            .iter()
            .flat_map(|t| clips_of(t, "video"))
            .filter_map(|c| {
                Some((
                    c.get("linkGroup")?.as_str()?.to_owned(),
                    c.get("start")?.clone(),
                    c.get("duration")?.clone(),
                ))
            })
            .collect();
        for track in tracks.iter_mut() {
            if track.get("kind").and_then(Value::as_str) != Some("audio") {
                continue;
            }
            let Some(clips) = track.get_mut("clips").and_then(Value::as_array_mut) else {
                continue;
            };
            for clip in clips.iter_mut().filter_map(Value::as_object_mut) {
                let aligned = clip
                    .get("linkGroup")
                    .and_then(Value::as_str)
                    .is_some_and(|g| {
                        video.iter().any(|(vg, s, d)| {
                            vg == g
                                && Some(s) == clip.get("start")
                                && Some(d) == clip.get("duration")
                        })
                    });
                if aligned {
                    clip.insert("embedded".into(), Value::Bool(true));
                }
            }
        }
    }
    Ok(())
}

/// Schema 2 → 3: Marker bekommen Farbe (bisher alle rot dargestellt) und Notiz; Clips bekommen
/// eine (leere) Marker-Liste.
fn v2_to_v3(obj: &mut Map<String, Value>) -> Result<(), String> {
    let Some(Value::Object(sequences)) = obj.get_mut("sequences") else {
        return Ok(());
    };
    for seq in sequences.values_mut() {
        if let Some(markers) = seq.get_mut("markers").and_then(Value::as_array_mut) {
            for m in markers.iter_mut().filter_map(Value::as_object_mut) {
                m.entry("color").or_insert_with(|| Value::from("red"));
                m.entry("note").or_insert_with(|| Value::from(""));
            }
        }
        let Some(tracks) = seq.get_mut("tracks").and_then(Value::as_array_mut) else {
            continue;
        };
        for track in tracks.iter_mut() {
            let Some(clips) = track.get_mut("clips").and_then(Value::as_array_mut) else {
                continue;
            };
            for clip in clips.iter_mut().filter_map(Value::as_object_mut) {
                clip.entry("markers")
                    .or_insert_with(|| Value::Array(Vec::new()));
            }
        }
    }
    Ok(())
}

/// Schema 3 → 4: Speed-Ramp-Kurven waren Keyframes in absoluter Quellzeit (linear); jetzt Punkte
/// über den Anteil der Quellstrecke (x 0 … 1). Die Strecke ergibt sich aus der alten Kurve; Punkte
/// außerhalb des Clips entfallen, an den Rändern entsteht je ein Punkt mit dem dortigen Tempo.
fn v3_to_v4(obj: &mut Map<String, Value>) -> Result<(), String> {
    let Some(Value::Object(sequences)) = obj.get_mut("sequences") else {
        return Ok(());
    };
    for seq in sequences.values_mut() {
        let Some(tracks) = seq.get_mut("tracks").and_then(Value::as_array_mut) else {
            continue;
        };
        for track in tracks.iter_mut() {
            let Some(clips) = track.get_mut("clips").and_then(Value::as_array_mut) else {
                continue;
            };
            for clip in clips.iter_mut().filter_map(Value::as_object_mut) {
                let Some(tm) = clip.get("timeMap").and_then(Value::as_object) else {
                    continue;
                };
                if tm.get("kind").and_then(Value::as_str) != Some("curve") {
                    continue;
                }
                let kfs: Vec<(f64, f64)> = tm
                    .get("keyframes")
                    .and_then(Value::as_array)
                    .map(|a| {
                        a.iter()
                            .filter_map(|k| Some((k.get("t")?.as_f64()?, k.get("v")?.as_f64()?)))
                            .collect()
                    })
                    .unwrap_or_default();
                let source_in = clip.get("sourceIn").and_then(Value::as_f64).unwrap_or(0.0);
                let duration = clip.get("duration").and_then(Value::as_f64).unwrap_or(0.0);
                // Alte Abbildung: Tempo linear über die Quellzeit → Strecke numerisch integrieren.
                let v_at = |s: f64| -> f64 {
                    match kfs.iter().position(|k| k.0 > s) {
                        None => kfs.last().map_or(1.0, |k| k.1),
                        Some(0) => kfs[0].1,
                        Some(i) => {
                            let (a, b) = (kfs[i - 1], kfs[i]);
                            a.1 + (b.1 - a.1) * (s - a.0) / (b.0 - a.0)
                        }
                    }
                    .clamp(0.1, 10.0)
                };
                let (mut s, mut t) = (source_in, 0.0);
                let step = 1e-3 * 705_600_000.0; // 1 ms Quellzeit
                while t < duration && s < source_in + 1e15 {
                    t += step / v_at(s);
                    s += step;
                }
                let span = (s - source_in).max(1.0);
                let mut points = vec![(0.0, v_at(source_in))];
                for &(kt, kv) in &kfs {
                    let x = (kt - source_in) / span;
                    if x > 0.0 && x < 1.0 {
                        points.push((x, kv.clamp(0.1, 10.0)));
                    }
                }
                points.push((1.0, v_at(source_in + span)));
                let json_points: Vec<Value> = points
                    .iter()
                    .enumerate()
                    .map(|(i, (x, v))| {
                        serde_json::json!({ "id": format!("sp{i}"), "x": x, "speed": v, "mode": "linear" })
                    })
                    .collect();
                clip.insert(
                    "timeMap".into(),
                    serde_json::json!({ "kind": "curve", "points": json_points, "frameBlend": "none", "sourceSpan": span.round() as i64 }),
                );
            }
        }
    }
    Ok(())
}

/// Schema 4 → 5: neue Zeitabbildung `freeze` (Standbild). Ältere Projekte enthalten keine – an den
/// Daten ändert sich nichts; die Version verhindert nur, dass ältere VX-Versionen sie öffnen.
fn v4_to_v5(_obj: &mut Map<String, Value>) -> Result<(), String> {
    Ok(())
}

/// Schema 5 → 6: Feld `reversed` an Medienclips (fehlt = vorwärts). Keine Datenänderung; die
/// Version verhindert, dass ältere VX-Versionen umgekehrte Clips vorwärts abspielen.
fn v5_to_v6(_obj: &mut Map<String, Value>) -> Result<(), String> {
    Ok(())
}

/// Schema 6 → 7: Parameterwert-Art Punktliste (Tonkurven). Keine Datenänderung; die Version
/// verhindert, dass ältere VX-Versionen Projekte mit Kurven öffnen und die Werte verwerfen.
fn v6_to_v7(_obj: &mut Map<String, Value>) -> Result<(), String> {
    Ok(())
}

/// Schema 7 → 8: Projektschalter `colorManagement` (fehlt = aus). Keine Datenänderung; die Version
/// verhindert, dass ältere VX-Versionen Log-Material ohne Umrechnung zeigen.
fn v7_to_v8(_obj: &mut Map<String, Value>) -> Result<(), String> {
    Ok(())
}

/// Schema 8 → 9: Titelbild `cover` an Sequenzen (fehlt = keins). Keine Datenänderung; die Version
/// verhindert, dass ältere VX-Versionen das Cover beim Speichern stillschweigend verlieren.
fn v8_to_v9(_obj: &mut Map<String, Value>) -> Result<(), String> {
    Ok(())
}

/// Schema 9 → 10: Feld `alpha` an `VideoInfo` (fehlt = kein Alphakanal). Keine Datenänderung –
/// vorhandene Medien gelten als deckend, bis sie neu analysiert werden; die Version verhindert, dass
/// ältere VX-Versionen transparente Medien deckend zeigen.
fn v9_to_v10(_obj: &mut Map<String, Value>) -> Result<(), String> {
    Ok(())
}

/// Schema 10 → 11: der Effekt „Anpassen“ (`core.adjust`) wird zur Grade-Ebene `core.grade` des
/// Farb-Workspace. Werte bleiben erhalten; Verfahren `v1` rechnet exakt wie früher, das Bild ändert
/// sich also nicht. Belichtung war ±1 = ±2 Blenden und ist jetzt in Blenden (EV) → ×2, auch in Keyframes.
fn v10_to_v11(obj: &mut Map<String, Value>) -> Result<(), String> {
    let Some(Value::Object(seqs)) = obj.get_mut("sequences") else {
        return Ok(());
    };
    for seq in seqs.values_mut() {
        let Some(Value::Array(tracks)) = seq.get_mut("tracks") else {
            continue;
        };
        for track in tracks {
            if let Some(Value::Array(effects)) = track.get_mut("effects") {
                effects.iter_mut().for_each(adjust_to_grade);
            }
            let Some(Value::Array(clips)) = track.get_mut("clips") else {
                continue;
            };
            for clip in clips {
                if let Some(Value::Array(effects)) = clip.get_mut("effects") {
                    effects.iter_mut().for_each(adjust_to_grade);
                }
            }
        }
    }
    Ok(())
}

fn adjust_to_grade(effect: &mut Value) {
    let Value::Object(e) = effect else { return };
    if e.get("effectId").and_then(Value::as_str) != Some("core.adjust") {
        return;
    }
    e.insert("effectId".into(), "core.grade".into());
    e.insert("effectVersion".into(), 1.into());
    let Some(Value::Object(params)) = e.get_mut("params") else {
        return;
    };
    if let Some(Value::Object(exposure)) = params.get_mut("exposure") {
        let double = |v: &mut Value| {
            if let Some(n) = v.as_f64() {
                *v = (n * 2.0).into();
            }
        };
        if let Some(v) = exposure.get_mut("value") {
            double(v);
        }
        if let Some(Value::Array(keys)) = exposure.get_mut("keyframes") {
            for k in keys {
                if let Some(v) = k.get_mut("v") {
                    double(v);
                }
            }
        }
    }
    params.insert("process".into(), serde_json::json!({ "value": "v1" }));
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::ColorRange;

    const EXAMPLE_V10: &str = include_str!("../fixtures/example-project-v10.json");

    #[test]
    fn loads_v10_and_turns_adjust_into_grade() {
        use crate::model::ParamValue;
        let p = load_project(EXAMPLE_V10).unwrap();
        let effect = p
            .sequences
            .values()
            .flat_map(|s| &s.tracks)
            .flat_map(|t| &t.clips)
            .flat_map(|c| &c.base().effects)
            .find(|e| e.id == "e_adj")
            .unwrap();
        assert_eq!(effect.effect_id, "core.grade");
        assert_eq!(
            effect.params["process"].value,
            ParamValue::Text("v1".into())
        );
        assert_eq!(effect.params["temperature"].value, ParamValue::Number(0.3));
        assert_eq!(effect.params["vignette"].value, ParamValue::Number(0.4));
        let exposure = &effect.params["exposure"];
        assert_eq!(exposure.value, ParamValue::Number(0.5));
        let keys = exposure.keyframes.as_ref().unwrap();
        assert_eq!(keys[0].v, ParamValue::Number(1.0));
        assert_eq!(keys[1].v, ParamValue::Number(-0.5));
        // Neue Parameter kommen mit Standardwert (Effekt-Migration).
        assert!(
            !p.sequences
                .values()
                .flat_map(|s| &s.tracks)
                .flat_map(|t| &t.clips)
                .flat_map(|c| &c.base().effects)
                .any(|e| e.effect_id == "core.adjust")
        );
    }

    const EXAMPLE: &str = include_str!("../fixtures/example-project.json");
    const EXAMPLE_V2: &str = include_str!("../fixtures/example-project-v2.json");
    const EXAMPLE_V7: &str = include_str!("../fixtures/example-project-v7.json");
    const EXAMPLE_V8: &str = include_str!("../fixtures/example-project-v8.json");
    const EXAMPLE_V9: &str = include_str!("../fixtures/example-project-v9.json");

    #[test]
    fn loads_v9_without_alpha() {
        let p = load_project(EXAMPLE_V9).unwrap();
        assert_eq!(p.schema_version, PROJECT_SCHEMA_VERSION);
        assert!(
            p.media
                .values()
                .filter_map(|m| m.info.video.as_ref())
                .all(|v| !v.alpha)
        );
    }

    #[test]
    fn loads_v8_without_cover() {
        let p = load_project(EXAMPLE_V8).unwrap();
        assert_eq!(p.schema_version, PROJECT_SCHEMA_VERSION);
        assert!(p.sequences.values().all(|s| s.cover.is_none()));
    }

    #[test]
    fn loads_v7_with_color_management_off() {
        let p = load_project(EXAMPLE_V7).unwrap();
        assert_eq!(p.schema_version, PROJECT_SCHEMA_VERSION);
        assert!(!p.color_management);
    }
    const EXAMPLE_V1: &str = include_str!("../fixtures/example-project-v1.json");
    const EXAMPLE_V0: &str = include_str!("../fixtures/example-project-v0.json");

    #[test]
    fn loads_current_version() {
        let p = load_project(EXAMPLE).unwrap();
        assert_eq!(p.schema_version, PROJECT_SCHEMA_VERSION);
    }

    #[test]
    fn save_then_load_is_identity() {
        let p = load_project(EXAMPLE).unwrap();
        let again = load_project(&save_project(&p).unwrap()).unwrap();
        assert_eq!(again, p);
    }

    #[test]
    fn migrates_v0_draft() {
        let p = load_project(EXAMPLE_V0).unwrap();
        assert_eq!(p.format, PROJECT_FORMAT);
        assert_eq!(p.schema_version, PROJECT_SCHEMA_VERSION);
        let video = p.media["m_01"].info.video.as_ref().unwrap();
        assert_eq!(video.bit_depth, 10);
        assert_eq!(video.color.primaries, "bt2020");
        assert_eq!(video.color.transfer, "arib-std-b67");
        assert_eq!(video.color.matrix, "bt2020nc");
        assert_eq!(video.color.range, ColorRange::Limited);
    }

    #[test]
    fn migrates_v1_embeds_aligned_linked_audio() {
        use crate::model::{Clip, TrackKind};
        let p = load_project(EXAMPLE_V1).unwrap();
        assert_eq!(p.schema_version, PROJECT_SCHEMA_VERSION);
        let seq = &p.sequences[&p.root_sequence_id];
        let audio: Vec<_> = seq
            .tracks
            .iter()
            .filter(|t| t.kind == TrackKind::Audio)
            .flat_map(|t| &t.clips)
            .filter_map(|c| match c {
                Clip::Media(m) => Some(m),
                _ => None,
            })
            .collect();
        assert!(!audio.is_empty());
        // Verknüpft und deckungsgleich → eingebettet; danach identisch zum v2-Beispiel (auf v3 gehoben).
        assert!(
            audio
                .iter()
                .filter(|m| m.base.link_group.is_some())
                .all(|m| m.embedded)
        );
        assert_eq!(p, load_project(EXAMPLE_V2).unwrap());
    }

    #[test]
    fn migration_keeps_unaligned_audio_separate() {
        // Ton um eine Sekunde versetzt → nicht deckungsgleich → bleibt eine eigene Spur.
        let moved = EXAMPLE_V1.replacen(
            r#""stream": "audio",
              "start": 0,"#,
            r#""stream": "audio",
              "start": 705600000,"#,
            1,
        );
        assert_ne!(moved, EXAMPLE_V1, "Fixture-Text hat sich geändert");
        let p = load_project(&moved).unwrap();
        let seq = &p.sequences[&p.root_sequence_id];
        let embedded = seq.tracks.iter().flat_map(|t| &t.clips).any(|c| match c {
            crate::model::Clip::Media(m) => m.embedded,
            _ => false,
        });
        assert!(!embedded);
    }

    #[test]
    fn migrates_v2_adds_marker_color_note_and_clip_markers() {
        let mut raw: Value = serde_json::from_str(EXAMPLE_V2).unwrap();
        // Ein alter Marker ohne Farbe/Notiz
        let seq = raw["sequences"]
            .as_object_mut()
            .unwrap()
            .values_mut()
            .next()
            .unwrap();
        seq["markers"] = serde_json::json!([{ "id": "old", "t": 0, "label": "Alt" }]);
        let p = load_project(&raw.to_string()).unwrap();
        assert_eq!(p.schema_version, PROJECT_SCHEMA_VERSION);
        let seq = p.sequences.values().next().unwrap();
        assert_eq!(seq.markers[0].color, crate::model::MarkerColor::Red);
        assert_eq!(seq.markers[0].note, "");
        assert!(
            seq.tracks
                .iter()
                .flat_map(|t| &t.clips)
                .all(|c| c.base().markers.is_empty())
        );
    }

    #[test]
    fn loads_v4_projects_unchanged() {
        let v4: Value =
            serde_json::from_str(include_str!("../fixtures/example-project-v4.json")).unwrap();
        let p = load_project(&v4.to_string()).unwrap();
        assert_eq!(p.schema_version, PROJECT_SCHEMA_VERSION);
        // Gleich nach dem Laden (Effekt-Migration ergänzt neue Parameter wie im aktuellen Beispiel)
        let mut current = load_project(include_str!("../fixtures/example-project.json")).unwrap();
        // Das Cover kam erst mit Schema 9 ins Beispiel.
        for seq in current.sequences.values_mut() {
            seq.cover = None;
        }
        assert_eq!(p.sequences, current.sequences);
    }

    #[test]
    fn migrates_v3_speed_ramps_to_normalized_points() {
        let mut raw: Value =
            serde_json::from_str(include_str!("../fixtures/example-project-v3.json")).unwrap();
        let seq = raw["sequences"]
            .as_object_mut()
            .unwrap()
            .values_mut()
            .next()
            .unwrap();
        let clip = &mut seq["tracks"][0]["clips"][0];
        let source_in = clip["sourceIn"].as_i64().unwrap();
        // alte Kurve: 1× → 2× über 1 s Quelle ab dem Clipanfang (absolute Quellzeit)
        clip["timeMap"] = serde_json::json!({ "kind": "curve", "keyframes": [
            { "t": source_in, "v": 1.0, "interp": "linear" },
            { "t": source_in + 705_600_000i64, "v": 2.0, "interp": "linear" }
        ] });
        let p = load_project(&raw.to_string()).unwrap();
        let seq = p.sequences.values().next().unwrap();
        let crate::model::Clip::Media(m) = &seq.tracks[0].clips[0] else {
            panic!("Medienclip erwartet")
        };
        let crate::model::TimeMap::Curve { points, .. } = &m.time_map else {
            panic!("Kurve erwartet")
        };
        assert!(points.len() >= 2);
        assert_eq!((points[0].x, points[points.len() - 1].x), (0.0, 1.0));
        assert!((points[0].speed - 1.0).abs() < 1e-9);
        assert!(
            points
                .iter()
                .all(|q| q.mode == crate::model::CurveMode::Linear)
        );
    }

    #[test]
    fn rejects_newer_schema() {
        let newer = EXAMPLE.replacen(
            &format!(r#""schemaVersion": {PROJECT_SCHEMA_VERSION}"#),
            r#""schemaVersion": 99"#,
            1,
        );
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
        let broken = EXAMPLE.replacen(r#""width": 1080"#, r#""width": 1081"#, 1);
        assert!(
            matches!(load_project(&broken), Err(LoadError::Invalid(issues)) if issues.len() == 1)
        );
    }
}
