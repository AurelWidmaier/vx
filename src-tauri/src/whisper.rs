//! Spracherkennung (docs/PLAN-ki-schnitt.md, K3): whisper.cpp und das Modell werden beim ersten
//! Gebrauch geladen (feste Version, SHA-256 geprüft) und liegen in `%LOCALAPPDATA%/dev.vx.editor/whisper/`.
//! Transkripte sind Jobs („transcribe“) mit Cache je Fingerabdruck, Modell und Sprache; mehrere
//! Anfragen für dieselbe Datei warten auf denselben Lauf.

use crate::media_jobs::{Jobs, cache_dir, sanitize_key};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, mpsc};
use std::time::Duration;
use tauri::{AppHandle, Manager, State};
use vx_jobs::{JobContext, Priority};
use vx_media::whisper::{Transcript, WhisperRequest, extract_speech_wav, transcribe};

/// whisper.cpp-Build (GitHub-Release von ggml-org/whisper.cpp, MIT), CPU, Windows x64.
const BUILD: &str = "b5454";
const BIN_URL: &str =
    "https://github.com/ggml-org/whisper.cpp/releases/download/b5454/whisper-bin-x64.zip";
const BIN_SHA256: &str = "6ba69e3482d7826214f90a6a9c84ca07782aec1e1d0c6a7c30c994fd5d816ccb";
/// Modell (MIT, OpenAI Whisper, ggml-Umwandlung) – an einen festen Stand des Repos gebunden.
const MODEL_FILE: &str = "ggml-large-v3-turbo-q5_0.bin";
const MODEL_URL: &str = "https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-large-v3-turbo-q5_0.bin";
const MODEL_SHA256: &str = "394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2";
/// Name für genauere Wortzeiten (`-dtw`), passend zum Modell.
const DTW: &str = "large.v3.turbo";
/// Stand der Transkripte im Cache; erhöhen, wenn sich Format oder Aufbereitung ändern.
const CACHE_REV: &str = "v1";

fn whisper_dir(app: &AppHandle) -> Result<PathBuf, String> {
    // Groß (≈ 600 MB) und jederzeit neu ladbar → lokal, nicht im Roaming-Profil.
    let dir = app
        .path()
        .app_local_data_dir()
        .map_err(|e| e.to_string())?
        .join("whisper");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

/// Programm und Modell: `VX_WHISPER_DIR`/`VX_WHISPER_MODEL` (Entwicklung) oder der geladene Stand.
struct Tools {
    cli: PathBuf,
    model: PathBuf,
}

fn installed(dir: &Path) -> Tools {
    let cli = std::env::var_os("VX_WHISPER_DIR")
        .map(|d| PathBuf::from(d).join("whisper-cli.exe"))
        .unwrap_or_else(|| dir.join(BUILD).join("whisper-cli.exe"));
    let model = std::env::var_os("VX_WHISPER_MODEL")
        .map(PathBuf::from)
        .unwrap_or_else(|| dir.join("models").join(MODEL_FILE));
    Tools { cli, model }
}

fn agent(timeout: Duration) -> ureq::Agent {
    ureq::Agent::config_builder()
        .timeout_global(Some(timeout))
        .tls_config(
            ureq::tls::TlsConfig::builder()
                .provider(ureq::tls::TlsProvider::NativeTls)
                .root_certs(ureq::tls::RootCerts::PlatformVerifier)
                .build(),
        )
        .build()
        .into()
}

/// Lädt `url` nach `out` (über `.part`, SHA-256 geprüft). `progress` bekommt 0…1.
fn download(
    url: &str,
    sha256: &str,
    out: &Path,
    ctx: &JobContext,
    progress: &dyn Fn(f32),
) -> Result<(), String> {
    if let Some(parent) = out.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let mut res = agent(Duration::from_secs(60 * 60))
        .get(url)
        .call()
        .map_err(|e| format!("Download fehlgeschlagen: {e}"))?;
    let total = res
        .headers()
        .get("content-length")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse::<u64>().ok())
        .unwrap_or(0);
    let tmp = out.with_extension("part");
    let mut file = std::fs::File::create(&tmp).map_err(|e| e.to_string())?;
    let mut reader = res.body_mut().with_config().limit(u64::MAX).reader();
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; 1 << 20];
    let mut done = 0u64;
    loop {
        if ctx.is_cancelled() {
            drop(file);
            let _ = std::fs::remove_file(&tmp);
            return Err("abgebrochen".into());
        }
        let n = reader.read(&mut buf).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
        file.write_all(&buf[..n]).map_err(|e| e.to_string())?;
        done += n as u64;
        if total > 0 {
            progress(done as f32 / total as f32);
        }
    }
    file.sync_all().map_err(|e| e.to_string())?;
    drop(file);
    let digest: String = hasher
        .finalize()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    if digest != sha256 {
        let _ = std::fs::remove_file(&tmp);
        return Err(format!("Prüfsumme stimmt nicht ({url})"));
    }
    std::fs::rename(&tmp, out).map_err(|e| e.to_string())
}

/// Programm-Ordner aus dem Zip holen (nur `whisper-cli.exe` und die DLLs aus `Release/`).
fn unpack_cli(zip_path: &Path, target: &Path) -> Result<(), String> {
    let tmp = target.with_extension("part");
    let _ = std::fs::remove_dir_all(&tmp);
    std::fs::create_dir_all(&tmp).map_err(|e| e.to_string())?;
    let file = std::fs::File::open(zip_path).map_err(|e| e.to_string())?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| e.to_string())?;
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).map_err(|e| e.to_string())?;
        let Some(name) = entry
            .enclosed_name()
            .and_then(|p| p.file_name().map(|n| n.to_string_lossy().into_owned()))
        else {
            continue;
        };
        let wanted = name == "whisper-cli.exe" || name.to_ascii_lowercase().ends_with(".dll");
        if !wanted || entry.is_dir() {
            continue;
        }
        let mut out = std::fs::File::create(tmp.join(&name)).map_err(|e| e.to_string())?;
        std::io::copy(&mut entry, &mut out).map_err(|e| e.to_string())?;
    }
    if !tmp.join("whisper-cli.exe").is_file() {
        return Err("whisper-cli.exe fehlt im Paket".into());
    }
    let _ = std::fs::remove_dir_all(target);
    std::fs::rename(&tmp, target).map_err(|e| e.to_string())
}

/// Sorgt dafür, dass Programm und Modell da sind (lädt sie sonst). Fortschritt 0…`share`.
fn ensure_tools(dir: &Path, ctx: &JobContext, share: f32) -> Result<Tools, String> {
    let tools = installed(dir);
    if !tools.cli.is_file() {
        let zip = dir.join(format!("whisper-{BUILD}.zip"));
        download(BIN_URL, BIN_SHA256, &zip, ctx, &|p| {
            ctx.progress(p * share * 0.02)
        })?;
        unpack_cli(&zip, &dir.join(BUILD))?;
        let _ = std::fs::remove_file(&zip);
    }
    if !tools.model.is_file() {
        download(MODEL_URL, MODEL_SHA256, &tools.model, ctx, &|p| {
            ctx.progress(share * (0.02 + 0.98 * p))
        })?;
    }
    Ok(tools)
}

/// Laufende Transkripte: Cache-Datei → Wartende (dieselbe Datei nicht zweimal rechnen).
type Waiters = Mutex<HashMap<PathBuf, Vec<mpsc::Sender<Result<Transcript, String>>>>>;
static RUNNING: std::sync::LazyLock<Waiters> = std::sync::LazyLock::new(Default::default);

fn threads() -> usize {
    // Gemessen (Core Ultra 9 185H, 22 Threads): bis ~16 Threads deutlich schneller, darüber kaum.
    // Zwei bleiben für Oberfläche und Vorschau frei.
    std::thread::available_parallelism()
        .map(|n| n.get().saturating_sub(2))
        .unwrap_or(4)
        .clamp(1, 16)
}

/// Transkript einer Mediendatei (Quellzeit, Sekunden). `language` = ISO-Code oder `None` (automatisch).
#[tauri::command]
pub async fn ai_transcribe(
    app: AppHandle,
    jobs: State<'_, Jobs>,
    path: String,
    key: String,
    language: Option<String>,
) -> Result<Transcript, String> {
    let key = sanitize_key(&key);
    if key.is_empty() {
        return Err("ungültiger Cache-Schlüssel".into());
    }
    let language = language
        .map(|l| l.trim().to_ascii_lowercase())
        .filter(|l| !l.is_empty() && l != "auto" && l.chars().all(|c| c.is_ascii_lowercase()));
    let lang_key = language.clone().unwrap_or_else(|| "auto".into());
    let out = cache_dir(&app, "transcripts")?.join(format!(
        "{key}-{}-{lang_key}.{CACHE_REV}.json",
        MODEL_FILE.trim_end_matches(".bin")
    ));
    if let Ok(text) = std::fs::read_to_string(&out)
        && let Ok(cached) = serde_json::from_str::<Transcript>(&text)
    {
        return Ok(cached);
    }

    let (tx, rx) = mpsc::channel();
    let first = {
        let mut running = RUNNING.lock().unwrap_or_else(|e| e.into_inner());
        let waiters = running.entry(out.clone()).or_default();
        waiters.push(tx);
        waiters.len() == 1
    };
    if first {
        let dir = whisper_dir(&app)?;
        let tmp = cache_dir(&app, "transcripts")?;
        let label = Path::new(&path)
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default();
        let target = out.clone();
        jobs.0.submit(
            "transcribe",
            &label,
            Priority::Normal,
            Box::new(move |ctx| {
                let result = run_job(ctx, &dir, &tmp, &path, &key, language.as_deref());
                if let Ok(t) = &result
                    && let Ok(text) = serde_json::to_string(t)
                {
                    let _ = std::fs::write(&target, text);
                }
                let waiters = RUNNING
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .remove(&target)
                    .unwrap_or_default();
                for w in waiters {
                    let _ = w.send(result.clone());
                }
                result.map(|_| ())
            }),
        );
    }
    tauri::async_runtime::spawn_blocking(move || {
        rx.recv()
            .unwrap_or_else(|_| Err("Transkript abgebrochen".into()))
    })
    .await
    .map_err(|e| e.to_string())?
}

fn run_job(
    ctx: &JobContext,
    dir: &Path,
    tmp: &Path,
    path: &str,
    key: &str,
    language: Option<&str>,
) -> Result<Transcript, String> {
    // Erster Gebrauch: Laden zählt als erste Hälfte des Fortschritts.
    let first_use = !installed(dir).model.is_file() || !installed(dir).cli.is_file();
    let share = if first_use { 0.5 } else { 0.0 };
    let tools = ensure_tools(dir, ctx, share)?;
    let wav = tmp.join(format!("{key}.speech.wav"));
    extract_speech_wav(Path::new(path), &wav).map_err(|e| e.to_string())?;
    let cancel = ctx.cancel_flag();
    let req = WhisperRequest {
        cli: &tools.cli,
        model: &tools.model,
        wav: &wav,
        language,
        dtw: Some(DTW),
        threads: threads(),
    };
    let result = transcribe(&req, &cancel, |p| ctx.progress(share + (1.0 - share) * p))
        .map_err(|e| e.to_string());
    let _ = std::fs::remove_file(&wav);
    result
}

/// Ist die Spracherkennung schon eingerichtet (Programm + Modell vorhanden)?
#[tauri::command]
pub async fn whisper_ready(app: AppHandle) -> Result<bool, String> {
    let tools = installed(&whisper_dir(&app)?);
    Ok(tools.cli.is_file() && tools.model.is_file())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unpacks_only_the_cli_and_dlls() {
        let tmp = tempfile::tempdir().unwrap();
        let zip_path = tmp.path().join("w.zip");
        {
            let file = std::fs::File::create(&zip_path).unwrap();
            let mut zip = zip::ZipWriter::new(file);
            let opts = zip::write::SimpleFileOptions::default();
            for name in [
                "Release/whisper-cli.exe",
                "Release/ggml.dll",
                "Release/bench.exe",
            ] {
                zip.start_file(name, opts).unwrap();
                zip.write_all(b"x").unwrap();
            }
            zip.finish().unwrap();
        }
        let target = tmp.path().join("b1");
        unpack_cli(&zip_path, &target).unwrap();
        let mut names: Vec<_> = std::fs::read_dir(&target)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        assert_eq!(names, vec!["ggml.dll", "whisper-cli.exe"]);
    }
}
