//! Ton für die Vorschau: einmal als WAV (48 kHz, Stereo, 16 bit) in den Cache extrahieren.
//!
//! Ein Format für alle Quellen (MP4, MOV, MP3, WAV …) hält die Wiedergabe einfach; dieselben
//! PCM-Daten dienen später auch für Waveforms. Der Export liest dagegen direkt aus der Quelle.

use crate::tools::{Tool, ToolError, run};
use std::ffi::OsString;
use std::path::Path;

pub const PREVIEW_SAMPLE_RATE: u32 = 48_000;

/// Schreibt erst in eine Temp-Datei und benennt dann um (nie halbe Dateien im Cache).
pub fn extract_preview_wav(source: &Path, out: &Path) -> Result<(), ToolError> {
    let tmp = out.with_extension("tmp.wav");
    let mut args: Vec<OsString> = ["-hide_banner", "-loglevel", "error", "-y", "-i"]
        .map(OsString::from)
        .to_vec();
    args.push(source.as_os_str().to_owned());
    args.extend(
        [
            "-vn",
            "-map",
            "0:a:0",
            "-ac",
            "2",
            "-ar",
            "48000",
            "-c:a",
            "pcm_s16le",
            "-f",
            "wav",
        ]
        .map(OsString::from),
    );
    args.push(tmp.as_os_str().to_owned());
    let refs: Vec<&std::ffi::OsStr> = args.iter().map(OsString::as_os_str).collect();
    match run(Tool::Ffmpeg, &refs) {
        Ok(_) => Ok(std::fs::rename(&tmp, out)?),
        Err(e) => {
            let _ = std::fs::remove_file(&tmp);
            Err(e)
        }
    }
}
