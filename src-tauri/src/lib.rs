mod ai_bridge;
mod ai_media;
mod fonts;
mod luts;
mod media_jobs;
mod media_protocol;
mod project_io;
mod sfx;
mod stickers;
mod whisper;

use project_io::{AutosaveInfo, ProjectIoError, RecentProject};
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

fn recent_file(app: &AppHandle) -> Result<PathBuf, ProjectIoError> {
    Ok(app
        .path()
        .app_config_dir()
        .map_err(std::io::Error::other)?
        .join("recent.json"))
}

fn shortcuts_file(app: &AppHandle) -> Result<PathBuf, ProjectIoError> {
    Ok(app
        .path()
        .app_config_dir()
        .map_err(std::io::Error::other)?
        .join("shortcuts.json"))
}

/// Tastenprofile (App-Konfiguration, nie im Projekt). `None` = noch keine Datei → Standard.
#[tauri::command]
async fn read_shortcuts(app: AppHandle) -> Result<Option<String>, ProjectIoError> {
    project_io::read_config_file(&shortcuts_file(&app)?)
}

#[tauri::command]
async fn write_shortcuts(app: AppHandle, json: String) -> Result<(), ProjectIoError> {
    project_io::write_config_file(&shortcuts_file(&app)?, &json)
}

fn speed_presets_file(app: &AppHandle) -> Result<PathBuf, ProjectIoError> {
    Ok(app
        .path()
        .app_config_dir()
        .map_err(std::io::Error::other)?
        .join("speed-presets.json"))
}

/// Eigene Vorlagen für Tempo-Kurven (App-Konfiguration). `None` = noch keine Datei.
#[tauri::command]
async fn read_speed_presets(app: AppHandle) -> Result<Option<String>, ProjectIoError> {
    project_io::read_config_file(&speed_presets_file(&app)?)
}

#[tauri::command]
async fn write_speed_presets(app: AppHandle, json: String) -> Result<(), ProjectIoError> {
    project_io::write_config_file(&speed_presets_file(&app)?, &json)
}

fn color_presets_file(app: &AppHandle) -> Result<PathBuf, ProjectIoError> {
    Ok(app
        .path()
        .app_config_dir()
        .map_err(std::io::Error::other)?
        .join("color-presets.json"))
}

/// Eigene Farb-Voreinstellungen (Anpassen → „Deine“). `None` = noch keine Datei.
#[tauri::command]
async fn read_color_presets(app: AppHandle) -> Result<Option<String>, ProjectIoError> {
    project_io::read_config_file(&color_presets_file(&app)?)
}

#[tauri::command]
async fn write_color_presets(app: AppHandle, json: String) -> Result<(), ProjectIoError> {
    project_io::write_config_file(&color_presets_file(&app)?, &json)
}

fn text_presets_file(app: &AppHandle) -> Result<PathBuf, ProjectIoError> {
    Ok(app
        .path()
        .app_config_dir()
        .map_err(std::io::Error::other)?
        .join("text-presets.json"))
}

/// Eigene Text-Voreinstellungen (Text → „Deine“). `None` = noch keine Datei.
#[tauri::command]
async fn read_text_presets(app: AppHandle) -> Result<Option<String>, ProjectIoError> {
    project_io::read_config_file(&text_presets_file(&app)?)
}

#[tauri::command]
async fn write_text_presets(app: AppHandle, json: String) -> Result<(), ProjectIoError> {
    project_io::write_config_file(&text_presets_file(&app)?, &json)
}

fn motion_templates_file(app: &AppHandle) -> Result<PathBuf, ProjectIoError> {
    Ok(app
        .path()
        .app_config_dir()
        .map_err(std::io::Error::other)?
        .join("motion-templates.json"))
}

/// Eigene Motion-Graphics-Vorlagen (Text → Motion Graphic → Deine). `None` = noch keine Datei.
#[tauri::command]
async fn read_motion_templates(app: AppHandle) -> Result<Option<String>, ProjectIoError> {
    project_io::read_config_file(&motion_templates_file(&app)?)
}

#[tauri::command]
async fn write_motion_templates(app: AppHandle, json: String) -> Result<(), ProjectIoError> {
    project_io::write_config_file(&motion_templates_file(&app)?, &json)
}

fn editing_style_file(app: &AppHandle) -> Result<PathBuf, ProjectIoError> {
    Ok(app
        .path()
        .app_config_dir()
        .map_err(std::io::Error::other)?
        .join("editing-style.md"))
}

/// Stilvorgaben des Nutzers für Claude (Schnitt-Anleitung, `vx_editing_guide`). `None` = noch keine.
#[tauri::command]
async fn read_editing_style(app: AppHandle) -> Result<Option<String>, ProjectIoError> {
    project_io::read_config_file(&editing_style_file(&app)?)
}

#[tauri::command]
async fn write_editing_style(app: AppHandle, text: String) -> Result<(), ProjectIoError> {
    project_io::write_config_file(&editing_style_file(&app)?, &text)
}

/// Profil exportieren/importieren an einen vom Nutzer gewählten Ort (nur .json, ≤ 1 MB).
#[tauri::command]
async fn write_json_file(path: String, json: String) -> Result<(), ProjectIoError> {
    let path = PathBuf::from(path);
    project_io::check_json_path(&path)?;
    project_io::write_config_file(&path, &json)
}

#[tauri::command]
async fn read_json_file(path: String) -> Result<String, ProjectIoError> {
    let path = PathBuf::from(path);
    project_io::check_json_path(&path)?;
    project_io::read_config_file(&path)?
        .ok_or_else(|| std::io::Error::from(std::io::ErrorKind::NotFound).into())
}

/// Untertitel-Datei (.srt/.vtt/.lrc/.ass/.ssa) lesen bzw. schreiben – nur diese Endungen.
fn check_subtitle_path(path: &std::path::Path) -> Result<(), ProjectIoError> {
    let ok = path.extension().and_then(|e| e.to_str()).is_some_and(|e| {
        ["srt", "vtt", "lrc", "ass", "ssa"]
            .iter()
            .any(|x| e.eq_ignore_ascii_case(x))
    });
    if ok {
        Ok(())
    } else {
        Err(std::io::Error::new(std::io::ErrorKind::InvalidInput, "keine Untertitel-Datei").into())
    }
}

#[tauri::command]
async fn read_subtitle_file(path: String) -> Result<String, ProjectIoError> {
    let path = PathBuf::from(path);
    check_subtitle_path(&path)?;
    project_io::read_config_file(&path)?
        .ok_or_else(|| std::io::Error::from(std::io::ErrorKind::NotFound).into())
}

#[tauri::command]
async fn write_subtitle_file(path: String, text: String) -> Result<(), ProjectIoError> {
    let path = PathBuf::from(path);
    check_subtitle_path(&path)?;
    project_io::write_config_file(&path, &text)
}

fn backup_dir(app: &AppHandle) -> Result<PathBuf, ProjectIoError> {
    Ok(app
        .path()
        .app_data_dir()
        .map_err(std::io::Error::other)?
        .join("backups"))
}

fn autosave_dir(app: &AppHandle) -> Result<PathBuf, ProjectIoError> {
    Ok(app
        .path()
        .app_data_dir()
        .map_err(std::io::Error::other)?
        .join("autosave"))
}

#[tauri::command]
async fn write_autosave(
    app: AppHandle,
    json: String,
    original_path: Option<String>,
    saved_at: String,
) -> Result<(), ProjectIoError> {
    project_io::write_autosave(&autosave_dir(&app)?, &json, original_path, &saved_at)
}

#[tauri::command]
async fn list_autosaves(app: AppHandle) -> Result<Vec<AutosaveInfo>, ProjectIoError> {
    Ok(project_io::list_autosaves(&autosave_dir(&app)?))
}

#[tauri::command]
async fn read_autosave(app: AppHandle, project_id: String) -> Result<String, ProjectIoError> {
    project_io::read_autosave(&autosave_dir(&app)?, &project_id)
}

#[tauri::command]
async fn discard_autosave(app: AppHandle, project_id: String) -> Result<(), ProjectIoError> {
    project_io::discard_autosave(&autosave_dir(&app)?, &project_id)
}

// Commands sind `async`, damit Datei-IO nicht im UI-Thread des Fensters läuft.

#[tauri::command]
async fn save_project(app: AppHandle, path: String, json: String) -> Result<(), ProjectIoError> {
    project_io::save_project_file(&PathBuf::from(path), &json, &backup_dir(&app)?)
}

#[tauri::command]
async fn open_project(path: String) -> Result<String, ProjectIoError> {
    project_io::open_project_file(&PathBuf::from(path))
}

#[tauri::command]
async fn list_recent_projects(app: AppHandle) -> Result<Vec<RecentProject>, ProjectIoError> {
    Ok(project_io::read_recent(&recent_file(&app)?))
}

#[tauri::command]
async fn touch_recent_project(
    app: AppHandle,
    path: String,
    name: String,
    last_opened: String,
    info: Option<project_io::RecentInfo>,
) -> Result<(), ProjectIoError> {
    project_io::touch_recent(
        &recent_file(&app)?,
        &path,
        &name,
        &last_opened,
        info.unwrap_or_default(),
    )
}

#[tauri::command]
async fn remove_recent_project(app: AppHandle, path: String) -> Result<(), ProjectIoError> {
    project_io::remove_recent(&recent_file(&app)?, &path)
}

/// Analysiert eine Mediendatei für den Import: ffprobe + Fingerabdruck.
/// Läuft im Blocking-Threadpool, weil ffprobe ein externer Prozess ist.
#[tauri::command]
async fn inspect_media(path: String) -> Result<vx_media::InspectedMedia, String> {
    tauri::async_runtime::spawn_blocking(move || vx_media::inspect(std::path::Path::new(&path)))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(media_protocol::AllowedMedia::default())
        .register_asynchronous_uri_scheme_protocol("vxmedia", |ctx, request, responder| {
            // Datei-IO nicht im Protokoll-Thread des WebViews.
            let app = ctx.app_handle().clone();
            std::thread::spawn(move || {
                let state = app.state::<media_protocol::AllowedMedia>();
                let allowed = state.0.lock().unwrap_or_else(|e| e.into_inner()).clone();
                responder.respond(media_protocol::handle(&request, &allowed));
            });
        })
        .setup(|app| {
            app.manage(media_jobs::create_queue(app.handle()));
            ai_bridge::init(app.handle());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            save_project,
            open_project,
            list_recent_projects,
            read_shortcuts,
            write_shortcuts,
            read_speed_presets,
            read_color_presets,
            write_color_presets,
            read_text_presets,
            write_text_presets,
            read_motion_templates,
            read_editing_style,
            write_editing_style,
            write_motion_templates,
            luts::import_lut,
            luts::list_luts,
            luts::remove_lut,
            luts::read_lut,
            fonts::font_catalog,
            fonts::ensure_font,
            fonts::read_font,
            stickers::sticker_catalog,
            stickers::read_sticker,
            sfx::sfx_catalog,
            sfx::ensure_sfx,
            write_speed_presets,
            read_json_file,
            read_subtitle_file,
            write_subtitle_file,
            write_json_file,
            touch_recent_project,
            remove_recent_project,
            write_autosave,
            list_autosaves,
            read_autosave,
            discard_autosave,
            inspect_media,
            media_jobs::request_thumbnail,
            media_jobs::request_filmstrip,
            media_jobs::cancel_jobs,
            media_jobs::request_preview_audio,
            media_jobs::request_curve_audio,
            media_jobs::measure_loudness,
            media_jobs::render_cover,
            media_jobs::export_still,
            media_jobs::request_proxy,
            media_jobs::request_waveform,
            media_jobs::export_project,
            media_protocol::allow_media_paths,
            ai_bridge::ai_bridge_status,
            ai_bridge::ai_bridge_set_enabled,
            ai_bridge::ai_bridge_new_token,
            ai_bridge::ai_set_tools,
            ai_bridge::ai_reply,
            ai_media::ai_media_frames,
            ai_media::ai_sequence_frames,
            ai_media::ai_analyze_media,
            whisper::ai_transcribe,
            whisper::whisper_ready
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
