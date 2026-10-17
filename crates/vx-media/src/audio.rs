//! Ton für die Vorschau: einmal als WAV (48 kHz, Stereo, 16 bit) in den Cache extrahieren.
//!
//! Ein Format für alle Quellen (MP4, MOV, MP3, WAV …) hält die Wiedergabe einfach; dieselben
//! PCM-Daten dienen später auch für Waveforms. Der Export liest dagegen direkt aus der Quelle.

use crate::tools::{Tool, ToolError, run};
use std::ffi::OsString;
use std::path::Path;

pub const PREVIEW_SAMPLE_RATE: u32 = 48_000;

/// Filter für den Weg nach Stereo, den Vorschau und Export gleich gehen: Mono liegt 1:1 auf links und
/// rechts (Dual-Mono, Pegel wie in der Datei, wie Resolve/Final Cut). `-ac 2` allein verteilt Mono mit
/// −3 dB – leiser als die Quelle, und Übersteuerung wäre in der Tonlinie nicht mehr zu sehen.
/// Mehrkanalton mischt weiterhin `-ac 2` (ffmpeg-Standard) herunter.
pub fn stereo_filter(channels: u16) -> Option<&'static str> {
    (channels == 1).then_some("pan=stereo|c0=c0|c1=c0")
}

/// Schreibt erst in eine Temp-Datei und benennt dann um (nie halbe Dateien im Cache).
pub fn extract_preview_wav(source: &Path, out: &Path) -> Result<(), ToolError> {
    let tmp = out.with_extension("tmp.wav");
    let mut args: Vec<OsString> = ["-hide_banner", "-loglevel", "error", "-y", "-i"]
        .map(OsString::from)
        .to_vec();
    args.push(source.as_os_str().to_owned());
    // Kanalzahl kennt hier nur die Datei selbst; schlägt die Analyse fehl, bleibt es bei `-ac 2`.
    let channels = crate::probe::probe(source)
        .ok()
        .and_then(|r| r.info.audio)
        .map_or(2, |a| a.channels);
    if let Some(filter) = stereo_filter(channels) {
        args.extend(["-af", filter].map(OsString::from));
    }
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
