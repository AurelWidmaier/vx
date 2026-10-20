//! Lautheit messen (EBU R128 / ITU-R BS.1770) mit ffmpeg `ebur128`: integrierte Lautheit (LUFS)
//! und True Peak (dBTP) eines Quellbereichs. Gemessen wird nach demselben Weg nach Stereo wie in
//! Vorschau und Export (`audio::stereo_filter`), sonst klänge Mono nach dem Angleichen anders.

use crate::tools::{Tool, ToolError, run_with_stderr};
use serde::Serialize;
use std::ffi::OsString;
use std::path::Path;

/// Ergebnis einer Messung. Stille ergibt −70 LUFS (Untergrenze von `ebur128`).
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Loudness {
    pub integrated_lufs: f64,
    pub true_peak_db: f64,
}

/// Misst den Bereich `start` … `start + duration` (Sekunden in der Quelle) der ersten Tonspur.
pub fn measure(
    source: &Path,
    start: f64,
    duration: f64,
    channels: u16,
) -> Result<Loudness, ToolError> {
    let mut args: Vec<OsString> = ["-hide_banner", "-nostats", "-ss"]
        .map(OsString::from)
        .to_vec();
    args.push(format!("{start:.6}").into());
    args.push("-t".into());
    args.push(format!("{:.6}", duration.max(0.01)).into());
    args.push("-i".into());
    args.push(source.as_os_str().to_owned());
    let mut chain: Vec<String> = crate::audio::stereo_filter(channels)
        .map(str::to_owned)
        .into_iter()
        .collect();
    chain.push("ebur128=peak=true:framelog=quiet".into());
    args.extend(["-vn", "-map", "0:a:0", "-af"].map(OsString::from));
    args.push(chain.join(",").into());
    args.extend(["-f", "null", "-"].map(OsString::from));
    let refs: Vec<&std::ffi::OsStr> = args.iter().map(OsString::as_os_str).collect();
    let (_, stderr) = run_with_stderr(Tool::Ffmpeg, &refs)?;
    parse_summary(&String::from_utf8_lossy(&stderr)).ok_or_else(|| ToolError::Failed {
        tool: "ffmpeg",
        code: None,
        stderr: "ebur128: keine Zusammenfassung gefunden".into(),
    })
}

/// Liest „I: … LUFS“ und „Peak: … dBFS“ aus der Zusammenfassung von `ebur128` (letztes Vorkommen).
pub fn parse_summary(log: &str) -> Option<Loudness> {
    let summary = &log[log.rfind("Summary:")?..];
    let value = |key: &str| {
        summary.lines().find_map(|l| {
            let rest = l.trim().strip_prefix(key)?;
            let n = rest.split_whitespace().next()?;
            // „-inf“ bei völliger Stille
            if n.contains("inf") {
                Some(-70.0)
            } else {
                n.parse::<f64>().ok()
            }
        })
    };
    Some(Loudness {
        integrated_lufs: value("I:")?,
        true_peak_db: value("Peak:")?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_ebur128_summary() {
        let log = "[Parsed_ebur128_0 @ 000] t: 0.4  M: -20.0 S:-120.7 I: -20.0 LUFS\n\
                   [Parsed_ebur128_1 @ 0000020b] Summary:\n\n  Integrated loudness:\n    I:         -16.3 LUFS\n    \
                   Threshold: -26.5 LUFS\n\n  Loudness range:\n    LRA:         2.1 LU\n\n  True peak:\n    \
                   Peak:       -1.4 dBFS\n";
        assert_eq!(
            parse_summary(log),
            Some(Loudness {
                integrated_lufs: -16.3,
                true_peak_db: -1.4
            })
        );
        let silent = "Summary:\n    I:         -70.0 LUFS\n    Peak:       -inf dBFS\n";
        assert_eq!(parse_summary(silent).unwrap().true_peak_db, -70.0);
        assert!(parse_summary("nichts").is_none());
    }
}
