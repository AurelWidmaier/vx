//! Medienzugriff für Claude (docs/PLAN-ki-schnitt.md, K2): Quellbilder, gerenderte Sequenzbilder und
//! Inhaltsanalyse. Bilder landen als JPEG im Cache `ai/`; das Frontend gibt nur Pfade weiter, die
//! Brücke liest sie erst beim Antworten an Claude (keine Bilddaten über IPC, Regel 9).

use crate::media_jobs::{Jobs, cache_dir, sanitize_key};
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use tauri::{AppHandle, State};
use vx_jobs::Priority;
use vx_media::analysis::{MediaAnalysis, analyze};
use vx_media::thumbnail::frame_jpeg;

/// Gleichzeitige ffmpeg-Prozesse für Einzelbilder.
const PARALLEL: usize = 4;
/// Höchstens so viele Bilder je Aufruf (Claude braucht Überblick, keine Filmrolle).
const MAX_FRAMES: usize = 16;
/// Stand der Analyse im Cache; erhöhen, wenn sich Schwellen oder Format ändern.
const ANALYSIS_REV: &str = "v1";

/// Ordner, aus dem die Brücke Bilder an Claude geben darf.
pub fn image_dir(app: &AppHandle) -> Result<PathBuf, String> {
    cache_dir(app, "ai")
}

fn width_ok(width: u32) -> u32 {
    width.clamp(64, 1280)
}

/// Quellbilder eines Mediums zu den Zeiten `times` (Sekunden; leer = erstes Bild). Liefert Pfade.
#[tauri::command]
pub async fn ai_media_frames(
    app: AppHandle,
    path: String,
    key: String,
    transfer: String,
    times: Vec<f64>,
    width: u32,
) -> Result<Vec<String>, String> {
    let key = sanitize_key(&key);
    if key.is_empty() {
        return Err("ungültiger Cache-Schlüssel".into());
    }
    let dir = image_dir(&app)?;
    let width = width_ok(width);
    let times: Vec<Option<f64>> = if times.is_empty() {
        vec![None]
    } else {
        times.into_iter().take(MAX_FRAMES).map(Some).collect()
    };
    tauri::async_runtime::spawn_blocking(move || {
        let jobs: Vec<(Option<f64>, PathBuf)> = times
            .into_iter()
            .map(|t| {
                let ms = t.map_or(0, |t| (t * 1000.0).round() as i64);
                (t, dir.join(format!("{key}-w{width}-{ms}.jpg")))
            })
            .collect();
        let source = Path::new(&path);
        for chunk in jobs.chunks(PARALLEL) {
            let failed = std::thread::scope(|s| {
                let handles: Vec<_> = chunk
                    .iter()
                    .filter(|(_, out)| !out.is_file())
                    .map(|(t, out)| s.spawn(|| frame_jpeg(source, *t, width, &transfer, out)))
                    .collect();
                handles
                    .into_iter()
                    .filter_map(|h| h.join().ok().and_then(Result::err))
                    .map(|e| e.to_string())
                    .next()
            });
            if let Some(e) = failed {
                return Err(e);
            }
        }
        Ok(jobs
            .into_iter()
            .map(|(_, out)| out.to_string_lossy().into_owned())
            .collect())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Gerenderte Sequenzbilder (mit Text, Effekten, Übergängen – gleiche Rechnung wie der Export).
#[tauri::command]
pub async fn ai_sequence_frames(
    app: AppHandle,
    json: String,
    times: Vec<f64>,
    width: u32,
) -> Result<Vec<String>, String> {
    let project: vx_core::model::ProjectFile =
        serde_json::from_str(&json).map_err(|e| e.to_string())?;
    let resources = vx_export::Resources {
        lut_dir: crate::luts::lut_dir(&app).ok(),
        font_dir: crate::fonts::font_dir(&app).ok(),
        sticker_dir: crate::stickers::sticker_dir(&app).ok(),
    };
    let dir = image_dir(&app)?;
    let width = width_ok(width);
    let key = sanitize_key(&project.id);
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(d) = &resources.font_dir {
            crate::fonts::prepare(d, &project);
        }
        if let Some(d) = &resources.sticker_dir {
            crate::stickers::prepare(d, &project);
        }
        let mut out = Vec::new();
        for t in times.into_iter().take(MAX_FRAMES) {
            // Das Projekt ändert sich ständig: jedes Bild neu rechnen, Dateiname nur je Zeit.
            let file = dir.join(format!("seq-{key}-{}.jpg", (t * 1000.0).round() as i64));
            vx_export::cover::write_preview_jpeg(
                &project,
                vx_core::time::Flicks(
                    (t.max(0.0) * vx_core::time::FLICKS_PER_SECOND as f64).round() as i64,
                ),
                &file,
                &resources,
                width,
            )
            .map_err(|e| e.to_string())?;
            out.push(file.to_string_lossy().into_owned());
        }
        Ok(out)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Szenenwechsel und Pausen eines Mediums (Job „analyze“, Ergebnis im Cache je Fingerabdruck).
#[allow(clippy::too_many_arguments)] // Tauri-Command: Parameter kommen einzeln aus dem Frontend
#[tauri::command]
pub async fn ai_analyze_media(
    app: AppHandle,
    jobs: State<'_, Jobs>,
    path: String,
    key: String,
    has_video: bool,
    has_audio: bool,
    duration: f64,
) -> Result<MediaAnalysis, String> {
    let key = sanitize_key(&key);
    if key.is_empty() {
        return Err("ungültiger Cache-Schlüssel".into());
    }
    let out = cache_dir(&app, "ai-analysis")?.join(format!("{key}.{ANALYSIS_REV}.json"));
    if let Ok(text) = std::fs::read_to_string(&out)
        && let Ok(cached) = serde_json::from_str::<MediaAnalysis>(&text)
    {
        return Ok(cached);
    }
    let label = Path::new(&path)
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let (tx, rx) = mpsc::channel();
    jobs.0.submit(
        "analyze",
        &label,
        Priority::Normal,
        Box::new(move |_ctx| {
            let result = analyze(Path::new(&path), has_video, has_audio, duration)
                .map_err(|e| e.to_string());
            if let Ok(a) = &result
                && let Ok(text) = serde_json::to_string(a)
            {
                let _ = std::fs::write(&out, text);
            }
            let _ = tx.send(result.clone());
            result.map(|_| ())
        }),
    );
    tauri::async_runtime::spawn_blocking(move || {
        rx.recv()
            .unwrap_or_else(|_| Err("Analyse abgebrochen".into()))
    })
    .await
    .map_err(|e| e.to_string())?
}
