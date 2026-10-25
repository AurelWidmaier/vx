//! Medien-Jobs (Thumbnails, später Waveforms und Proxys) über die gemeinsame Jobqueue.
//! Ergebnisse landen im App-Cache und werden dem Frontend als Dateipfad gemeldet
//! (Anzeige über das Asset-Protokoll, Scope `$APPCACHE/**`).

use std::path::{Path, PathBuf};
use std::sync::{Arc, mpsc};
use tauri::{AppHandle, Emitter, Manager, State};
use vx_core::time::Flicks;
use vx_jobs::{JobQueue, Priority};
use vx_media::audio::extract_preview_wav;
use vx_media::filmstrip::{
    Detail, FilmstripMeta, FilmstripRequest, TILE_WIDTH, create_filmstrip, read_meta,
};
use vx_media::proxy::{ProxyRequest, create_proxy};
use vx_media::thumbnail::{ThumbnailRequest, create_thumbnail};
use vx_media::waveform::write_waveform;

/// Stand der Ton-Ableitungen im Cache (Vorschau-WAV, Waveform). Erhöhen, wenn sich ihr Inhalt ändert –
/// r2: Mono als Dual-Mono mit vollem Pegel statt −3 dB.
const AUDIO_CACHE_REV: &str = "r2";

pub struct Jobs(pub JobQueue);

/// Erstellt die Queue; jede Zustandsänderung geht als Event `job-update` ans Frontend.
pub fn create_queue(app: &AppHandle) -> Jobs {
    let handle = app.clone();
    let sink = Arc::new(move |ev: vx_jobs::JobEvent| {
        let _ = handle.emit("job-update", ev);
    });
    // ffmpeg nutzt selbst mehrere Threads; mehr als 3 gleichzeitige Prozesse bremsen nur.
    let workers = std::thread::available_parallelism().map_or(2, |n| (n.get() / 4).clamp(2, 3));
    Jobs(JobQueue::new(workers, sink))
}

/// Cache-Schlüssel kommen aus dem Frontend (Fingerprint) → nur harmlose Zeichen in Dateinamen.
pub(crate) fn sanitize_key(key: &str) -> String {
    key.chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .take(64)
        .collect()
}

pub(crate) fn cache_dir(app: &AppHandle, sub: &str) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_cache_dir()
        .map_err(|e| e.to_string())?
        .join(sub);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

/// Liefert den Pfad zum Vorschaubild; erzeugt es bei Bedarf im Hintergrund.
#[tauri::command]
pub async fn request_thumbnail(
    app: AppHandle,
    jobs: State<'_, Jobs>,
    path: String,
    key: String,
    duration: f64,
    transfer: String,
) -> Result<String, String> {
    let key = sanitize_key(&key);
    if key.is_empty() {
        return Err("ungültiger Cache-Schlüssel".into());
    }
    let out = cache_dir(&app, "thumbs")?.join(format!("{key}.jpg"));
    if out.is_file() {
        return Ok(out.to_string_lossy().into_owned());
    }

    let (tx, rx) = mpsc::channel();
    let label = Path::new(&path)
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let target = out.clone();
    jobs.0.submit(
        "thumbnail",
        &label,
        Priority::High,
        Box::new(move |ctx| {
            if ctx.is_cancelled() {
                return Ok(());
            }
            let req = ThumbnailRequest {
                source: Path::new(&path),
                duration: Flicks(duration as i64),
                transfer: &transfer,
            };
            let result = create_thumbnail(&req, &target).map_err(|e| e.to_string());
            let _ = tx.send(result.clone());
            result
        }),
    );
    // Warten, ohne einen Tokio-Worker zu blockieren. Abbruch vor dem Start → Sender fällt weg.
    let result = tauri::async_runtime::spawn_blocking(move || rx.recv())
        .await
        .map_err(|e| e.to_string())?
        .map_err(|_| "abgebrochen".to_owned())?;
    result.map(|()| out.to_string_lossy().into_owned())
}

/// Bildstreifen eines Videos: Sprite-Pfad + Raster. `detail` = "coarse" (nur Keyframes, schnell)
/// oder "fine" (jedes Intervall genau, im Hintergrund). Fortschritt über `job-update`, kind "filmstrip".
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Filmstrip {
    path: String,
    meta: FilmstripMeta,
}

#[allow(clippy::too_many_arguments)] // Tauri-Command: Parameter kommen einzeln aus dem Frontend
#[tauri::command]
pub async fn request_filmstrip(
    app: AppHandle,
    jobs: State<'_, Jobs>,
    path: String,
    key: String,
    duration: f64,
    transfer: String,
    detail: Detail,
) -> Result<Filmstrip, String> {
    let key = sanitize_key(&key);
    if key.is_empty() {
        return Err("ungültige Anfrage".into());
    }
    let level = match detail {
        Detail::Coarse => "c",
        Detail::Fine => "f",
    };
    // Kachelbreite + Stand im Namen: Sprites eines älteren Formats (v1: Breite nach Seitenverhältnis)
    // werden nie wiederverwendet.
    let out = cache_dir(&app, "filmstrips")?.join(format!("{key}-{level}{TILE_WIDTH}v2.jpg"));
    if let Some(meta) = read_meta(&out) {
        return Ok(Filmstrip {
            path: out.to_string_lossy().into_owned(),
            meta,
        });
    }
    let (tx, rx) = mpsc::channel();
    let label = Path::new(&path)
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let target = out.clone();
    let priority = match detail {
        Detail::Coarse => Priority::Normal,
        Detail::Fine => Priority::Background,
    };
    jobs.0.submit_tagged(
        "filmstrip",
        &label,
        &key,
        priority,
        Box::new(move |ctx| {
            if ctx.is_cancelled() {
                return Ok(());
            }
            let req = FilmstripRequest {
                source: Path::new(&path),
                duration: Flicks(duration as i64),
                transfer: &transfer,
                detail,
            };
            let cancel = ctx.cancel_flag();
            let result = create_filmstrip(&req, &target, &cancel).map_err(|e| e.to_string());
            let _ = tx.send(result.clone());
            result.map(|_| ())
        }),
    );
    let meta = tauri::async_runtime::spawn_blocking(move || rx.recv())
        .await
        .map_err(|e| e.to_string())?
        .map_err(|_| "abgebrochen".to_owned())??;
    Ok(Filmstrip {
        path: out.to_string_lossy().into_owned(),
        meta,
    })
}

#[tauri::command]
pub fn cancel_jobs(jobs: State<'_, Jobs>, kind: String) {
    jobs.0.cancel_kind(&kind);
}

/// Vorschau-Ton eines Clips mit Speed Ramp: genau wie im Export decodiert (Kurve über `asendcmd` +
/// `rubberband`, Tonhöhe bleibt), als WAV ab Clipanfang. Schlüssel = Medium + Quellbereich + Kurve.
#[tauri::command]
pub async fn request_curve_audio(
    app: AppHandle,
    jobs: State<'_, Jobs>,
    asset: vx_core::model::MediaAsset,
    clip: vx_core::model::MediaClip,
) -> Result<String, String> {
    use std::hash::{Hash, Hasher};
    let mut h = std::collections::hash_map::DefaultHasher::new();
    asset.fingerprint.partial_hash.hash(&mut h);
    clip.source_in.0.hash(&mut h);
    clip.base.duration.0.hash(&mut h);
    serde_json::to_string(&clip.time_map)
        .map_err(|e| e.to_string())?
        .hash(&mut h);
    clip.reversed.hash(&mut h);
    vx_core::audio::keep_pitch(&clip).hash(&mut h);
    let out =
        cache_dir(&app, "audio")?.join(format!("curve-{:016x}.{AUDIO_CACHE_REV}.wav", h.finish()));
    if out.is_file() {
        return Ok(out.to_string_lossy().into_owned());
    }
    let (tx, rx) = mpsc::channel();
    let label = asset.name.clone();
    let target = out.clone();
    jobs.0.submit(
        "audio",
        &label,
        Priority::High,
        Box::new(move |ctx| {
            if ctx.is_cancelled() {
                return Ok(());
            }
            let src = vx_export::decode::ClipSource {
                asset: &asset,
                source_in: clip.source_in,
                duration: clip.base.duration,
                time_map: &clip.time_map,
                frames: 0,
                keep_pitch: vx_core::audio::keep_pitch(&clip),
                reversed: clip.reversed,
            };
            let tmp = target.with_extension("tmp.wav");
            let result = vx_export::decode::decode_clip_audio(&src)
                .map_err(|e| e.to_string())
                .and_then(|samples| vx_export::write_wav(&tmp, &samples).map_err(|e| e.to_string()))
                .and_then(|()| std::fs::rename(&tmp, &target).map_err(|e| e.to_string()));
            let _ = tx.send(result.clone());
            result
        }),
    );
    let result = tauri::async_runtime::spawn_blocking(move || rx.recv())
        .await
        .map_err(|e| e.to_string())?
        .map_err(|_| "abgebrochen".to_owned())?;
    result.map(|()| out.to_string_lossy().into_owned())
}

/// Liefert den Pfad zur Vorschau-WAV (48 kHz Stereo); erzeugt sie bei Bedarf im Hintergrund.
#[tauri::command]
pub async fn request_preview_audio(
    app: AppHandle,
    jobs: State<'_, Jobs>,
    path: String,
    key: String,
    tempo: Option<f64>,
) -> Result<String, String> {
    let key = sanitize_key(&key);
    if key.is_empty() {
        return Err("ungültiger Cache-Schlüssel".into());
    }
    // Tempo ≠ 1: gedehnter Ton mit beibehaltener Tonhöhe (eigene Datei je Tempo).
    let tempo = tempo.filter(|t| t.is_finite() && *t > 0.0).unwrap_or(1.0);
    let name = if (tempo - 1.0).abs() < 1e-9 {
        format!("{key}.{AUDIO_CACHE_REV}.wav")
    } else {
        format!("{key}.t{tempo:.4}.{AUDIO_CACHE_REV}.wav")
    };
    let out = cache_dir(&app, "audio")?.join(name);
    if out.is_file() {
        return Ok(out.to_string_lossy().into_owned());
    }
    let (tx, rx) = mpsc::channel();
    let label = Path::new(&path)
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let target = out.clone();
    jobs.0.submit(
        "audio",
        &label,
        Priority::High,
        Box::new(move |ctx| {
            if ctx.is_cancelled() {
                return Ok(());
            }
            let result =
                extract_preview_wav(Path::new(&path), &target, tempo).map_err(|e| e.to_string());
            let _ = tx.send(result.clone());
            result
        }),
    );
    let result = tauri::async_runtime::spawn_blocking(move || rx.recv())
        .await
        .map_err(|e| e.to_string())?
        .map_err(|_| "abgebrochen".to_owned())?;
    result.map(|()| out.to_string_lossy().into_owned())
}

/// Liefert den Pfad zum Proxy (H.264, ≤1080p, kurzer GOP); erzeugt ihn bei Bedarf im Hintergrund.
/// Fortschritt kommt über `job-update` mit `kind = "proxy"` und `tag = key`.
/// Lautheit eines Quellbereichs messen (EBU R128, für „Lautstärke anpassen“). Läuft als Job,
/// damit die Titelleiste den Fortschritt zeigt und viele Clips nicht gleichzeitig ffmpeg starten.
#[tauri::command]
pub async fn measure_loudness(
    jobs: State<'_, Jobs>,
    path: String,
    start: f64,
    duration: f64,
    channels: u16,
) -> Result<vx_media::loudness::Loudness, String> {
    if !(start.is_finite() && duration.is_finite() && start >= 0.0 && duration > 0.0) {
        return Err("ungültiger Bereich".into());
    }
    let (tx, rx) = mpsc::channel();
    let label = Path::new(&path)
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    jobs.0.submit(
        "loudness",
        &label,
        Priority::High,
        Box::new(move |ctx| {
            if ctx.is_cancelled() {
                return Ok(());
            }
            let result = vx_media::loudness::measure(Path::new(&path), start, duration, channels)
                .map_err(|e| e.to_string());
            let _ = tx.send(result.clone());
            result.map(|_| ())
        }),
    );
    tauri::async_runtime::spawn_blocking(move || rx.recv())
        .await
        .map_err(|e| e.to_string())?
        .map_err(|_| "abgebrochen".to_owned())?
}

/// Standbild am Abspielkopf als PNG speichern (wie der Export gerendert).
#[tauri::command]
pub async fn export_still(
    app: AppHandle,
    jobs: State<'_, Jobs>,
    json: String,
    t: f64,
    path: String,
) -> Result<(), String> {
    let project: vx_core::model::ProjectFile =
        serde_json::from_str(&json).map_err(|e| e.to_string())?;
    let resources = vx_export::Resources {
        lut_dir: crate::luts::lut_dir(&app).ok(),
        font_dir: crate::fonts::font_dir(&app).ok(),
        sticker_dir: crate::stickers::sticker_dir(&app).ok(),
    };
    let out = std::path::PathBuf::from(&path);
    let label = out
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let (tx, rx) = mpsc::channel();
    jobs.0.submit(
        "still",
        &label,
        Priority::High,
        Box::new(move |_ctx| {
            if let Some(dir) = &resources.font_dir {
                crate::fonts::prepare(dir, &project);
            }
            if let Some(dir) = &resources.sticker_dir {
                crate::stickers::prepare(dir, &project);
            }
            let result = vx_export::cover::write_still_png(
                &project,
                vx_core::time::Flicks(t as i64),
                &out,
                &resources,
            )
            .map_err(|e| e.to_string());
            let _ = tx.send(result.clone());
            result
        }),
    );
    tauri::async_runtime::spawn_blocking(move || rx.recv())
        .await
        .map_err(|e| e.to_string())?
        .map_err(|_| "abgebrochen".to_owned())?
}

/// Titelbild des Projekts rendern (wie der Export) → JPEG im Cache (`covers/<projektId>.jpg`).
/// Leerer String: das Projekt hat kein Cover.
#[tauri::command]
pub async fn render_cover(
    app: AppHandle,
    jobs: State<'_, Jobs>,
    json: String,
) -> Result<String, String> {
    let project: vx_core::model::ProjectFile =
        serde_json::from_str(&json).map_err(|e| e.to_string())?;
    let key = sanitize_key(&project.id);
    if key.is_empty() {
        return Err("ungültige Projektkennung".into());
    }
    let out = cache_dir(&app, "covers")?.join(format!("{key}.jpg"));
    let resources = vx_export::Resources {
        lut_dir: crate::luts::lut_dir(&app).ok(),
        font_dir: crate::fonts::font_dir(&app).ok(),
        sticker_dir: crate::stickers::sticker_dir(&app).ok(),
    };
    let (tx, rx) = mpsc::channel();
    let target = out.clone();
    let label = project.name.clone();
    jobs.0.submit_tagged(
        "cover",
        &label,
        "cover",
        Priority::High,
        Box::new(move |ctx| {
            if let Some(dir) = &resources.font_dir {
                crate::fonts::prepare(dir, &project);
            }
            if let Some(dir) = &resources.sticker_dir {
                crate::stickers::prepare(dir, &project);
            }
            if ctx.is_cancelled() {
                return Ok(());
            }
            let result = vx_export::cover::write_cover_jpeg(&project, &target, &resources)
                .map_err(|e| e.to_string());
            let _ = tx.send(result.clone());
            result.map(|_| ())
        }),
    );
    let written = tauri::async_runtime::spawn_blocking(move || rx.recv())
        .await
        .map_err(|e| e.to_string())?
        .map_err(|_| "abgebrochen".to_owned())??;
    Ok(if written {
        out.to_string_lossy().into_owned()
    } else {
        String::new()
    })
}

#[allow(clippy::too_many_arguments)] // Tauri-Command: Parameter kommen einzeln aus dem Frontend
#[tauri::command]
pub async fn request_proxy(
    app: AppHandle,
    jobs: State<'_, Jobs>,
    path: String,
    key: String,
    duration: f64,
    transfer: String,
    alpha: bool,
    codec: String,
) -> Result<String, String> {
    let key = sanitize_key(&key);
    if key.is_empty() {
        return Err("ungültiger Cache-Schlüssel".into());
    }
    // Eigener Name: ein früherer Proxy derselben Datei (vor der Alpha-Erkennung) ist deckend.
    let name = if alpha {
        format!("{key}-alpha.mp4")
    } else {
        format!("{key}.mp4")
    };
    let out = cache_dir(&app, "proxies")?.join(name);
    if out.is_file() {
        return Ok(out.to_string_lossy().into_owned());
    }
    let (tx, rx) = mpsc::channel();
    let label = Path::new(&path)
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let target = out.clone();
    jobs.0.submit_tagged(
        "proxy",
        &label,
        &key,
        Priority::Normal,
        Box::new(move |ctx| {
            let req = ProxyRequest {
                source: Path::new(&path),
                duration: Flicks(duration as i64),
                transfer: &transfer,
                alpha,
                codec: &codec,
            };
            let cancel = ctx.cancel_flag();
            let result = create_proxy(&req, &target, &cancel, |p| ctx.progress(p))
                .map_err(|e| e.to_string());
            let _ = tx.send(result.clone());
            result
        }),
    );
    let result = tauri::async_runtime::spawn_blocking(move || rx.recv())
        .await
        .map_err(|e| e.to_string())?
        .map_err(|_| "abgebrochen".to_owned())?;
    result.map(|()| out.to_string_lossy().into_owned())
}

/// Waveform-Daten (`.vxpk` v3: Peak-Pyramide, Min/Max je Kanal in 16 bit) für die Timeline; nutzt die Vorschau-WAV und
/// erzeugt sie bei Bedarf mit. Niedrige Priorität: Bild und Ton gehen vor.
#[tauri::command]
pub async fn request_waveform(
    app: AppHandle,
    jobs: State<'_, Jobs>,
    path: String,
    key: String,
) -> Result<String, String> {
    let key = sanitize_key(&key);
    if key.is_empty() {
        return Err("ungültiger Cache-Schlüssel".into());
    }
    // Endung enthält die Formatversion: alte Cache-Dateien werden so nie falsch gelesen.
    let out = cache_dir(&app, "waveforms")?.join(format!("{key}.v3.{AUDIO_CACHE_REV}.vxpk"));
    if out.is_file() {
        return Ok(out.to_string_lossy().into_owned());
    }
    let wav = cache_dir(&app, "audio")?.join(format!("{key}.{AUDIO_CACHE_REV}.wav"));
    let (tx, rx) = mpsc::channel();
    let label = Path::new(&path)
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let target = out.clone();
    jobs.0.submit_tagged(
        "waveform",
        &label,
        &key,
        Priority::Background,
        Box::new(move |ctx| {
            if ctx.is_cancelled() {
                return Ok(());
            }
            let result = (|| {
                if !wav.is_file() {
                    extract_preview_wav(Path::new(&path), &wav, 1.0).map_err(|e| e.to_string())?;
                }
                write_waveform(&wav, &target).map_err(|e| e.to_string())
            })();
            let _ = tx.send(result.clone());
            result
        }),
    );
    let result = tauri::async_runtime::spawn_blocking(move || rx.recv())
        .await
        .map_err(|e| e.to_string())?
        .map_err(|_| "abgebrochen".to_owned())?;
    result.map(|()| out.to_string_lossy().into_owned())
}

/// Exportiert das übergebene Projekt (aktuelles Schema) als MP4. Läuft als Job
/// (kind "export", tag "export"): Fortschritt über `job-update`, Abbruch über `cancel_jobs("export")`.
/// Gibt den tatsächlichen Zielpfad zurück (mit `.mp4`).
#[tauri::command]
pub async fn export_project(
    app: AppHandle,
    jobs: State<'_, Jobs>,
    json: String,
    path: String,
    quality: vx_export::Quality,
) -> Result<String, String> {
    let project: vx_core::model::ProjectFile =
        serde_json::from_str(&json).map_err(|e| e.to_string())?;
    vx_core::validate::validate(&project).map_err(|issues| {
        issues
            .iter()
            .map(ToString::to_string)
            .collect::<Vec<_>>()
            .join(
                "
",
            )
    })?;
    let out = vx_export::with_mp4_extension(Path::new(&path));
    let label = out
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let (tx, rx) = mpsc::channel();
    let target = out.clone();
    let resources = vx_export::Resources {
        lut_dir: crate::luts::lut_dir(&app).ok(),
        font_dir: crate::fonts::font_dir(&app).ok(),
        sticker_dir: crate::stickers::sticker_dir(&app).ok(),
    };
    jobs.0.submit_tagged(
        "export",
        &label,
        "export",
        Priority::High,
        Box::new(move |ctx| {
            if let Some(dir) = &resources.font_dir {
                crate::fonts::prepare(dir, &project);
            }
            if let Some(dir) = &resources.sticker_dir {
                crate::stickers::prepare(dir, &project);
            }
            let cancel = ctx.cancel_flag();
            let result = vx_export::export_project_with(
                &project,
                &target,
                quality,
                &cancel,
                |p| ctx.progress(p),
                &resources,
            )
            .map_err(|e| e.to_string());
            let _ = tx.send(result.clone());
            result
        }),
    );
    let result = tauri::async_runtime::spawn_blocking(move || rx.recv())
        .await
        .map_err(|e| e.to_string())?
        .map_err(|_| "Export abgebrochen".to_owned())?;
    result.map(|()| out.to_string_lossy().into_owned())
}
