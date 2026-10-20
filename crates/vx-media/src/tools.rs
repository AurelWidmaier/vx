//! Finden und Starten der FFmpeg-Werkzeuge als eigene Prozesse (Sidecar, nicht gelinkt).
//!
//! Suchreihenfolge:
//! 1. Umgebungsvariable `VX_FFMPEG_DIR` (Ordner mit ffmpeg/ffprobe) – zum Testen anderer Builds,
//! 2. neben der laufenden App (`vx.exe`) – so liegen sie im Release-Bundle,
//! 3. im `PATH` – Entwicklungsrechner.

use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use thiserror::Error;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Tool {
    Ffmpeg,
    Ffprobe,
}

impl Tool {
    fn file_name(self) -> &'static str {
        match (self, cfg!(windows)) {
            (Tool::Ffmpeg, true) => "ffmpeg.exe",
            (Tool::Ffprobe, true) => "ffprobe.exe",
            (Tool::Ffmpeg, false) => "ffmpeg",
            (Tool::Ffprobe, false) => "ffprobe",
        }
    }
}

#[derive(Debug, Error)]
pub enum ToolError {
    #[error("Datei-Fehler: {0}")]
    Io(#[from] std::io::Error),
    #[error("{0} wurde nicht gefunden (weder in VX_FFMPEG_DIR, neben VX noch im PATH)")]
    NotFound(&'static str),
    #[error("{tool} konnte nicht gestartet werden: {source}")]
    Spawn {
        tool: &'static str,
        source: std::io::Error,
    },
    #[error("{tool} ist fehlgeschlagen (Exit-Code {}): {stderr}", code.map_or("?".to_owned(), |c| c.to_string()))]
    Failed {
        tool: &'static str,
        code: Option<i32>,
        stderr: String,
    },
}

pub fn locate(tool: Tool) -> Result<PathBuf, ToolError> {
    let name = tool.file_name();
    let candidates = std::env::var_os("VX_FFMPEG_DIR")
        .map(PathBuf::from)
        .into_iter()
        .chain(
            std::env::current_exe()
                .ok()
                .and_then(|p| p.parent().map(Path::to_path_buf)),
        )
        .chain(
            std::env::var_os("PATH")
                .map(|p| std::env::split_paths(&p).collect::<Vec<_>>())
                .unwrap_or_default(),
        );
    candidates
        .map(|dir| dir.join(name))
        .find(|p| p.is_file())
        .ok_or(ToolError::NotFound(name))
}

/// Startet das Werkzeug mit `args`, wartet auf das Ende und liefert stdout.
/// Unter Windows ohne aufblitzendes Konsolenfenster.
pub fn run(tool: Tool, args: &[&std::ffi::OsStr]) -> Result<Vec<u8>, ToolError> {
    run_with_stderr(tool, args).map(|(stdout, _)| stdout)
}

/// Wie `run`, liefert zusätzlich stderr (dort schreiben Analyse-Filter wie `ebur128` ihr Ergebnis).
pub fn run_with_stderr(
    tool: Tool,
    args: &[&std::ffi::OsStr],
) -> Result<(Vec<u8>, Vec<u8>), ToolError> {
    let name = tool.file_name();
    let mut cmd = Command::new(locate(tool)?);
    cmd.args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    hide_console(&mut cmd);
    let Output {
        status,
        stdout,
        stderr,
    } = cmd
        .output()
        .map_err(|source| ToolError::Spawn { tool: name, source })?;
    if !status.success() {
        let stderr = String::from_utf8_lossy(&stderr).trim().to_owned();
        return Err(ToolError::Failed {
            tool: name,
            code: status.code(),
            stderr,
        });
    }
    Ok((stdout, stderr))
}

#[cfg(windows)]
pub(crate) fn hide_console(cmd: &mut Command) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    cmd.creation_flags(CREATE_NO_WINDOW);
}

#[cfg(not(windows))]
pub(crate) fn hide_console(_cmd: &mut Command) {}
