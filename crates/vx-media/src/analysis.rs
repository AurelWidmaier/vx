//! Inhaltsanalyse für den KI-Schnitt (docs/PLAN-ki-schnitt.md, K2): Szenenwechsel und Pausen.
//!
//! Ein ffmpeg-Lauf: Bild verkleinert mit 10 fps durch `select=eq(n,0)+gt(scene,…)` + `showinfo`
//! (Zeitpunkte der Wechsel), Ton durch `silencedetect` (Pausen). Beide Filter schreiben ihr Ergebnis
//! nach stderr; geparst wird hier, damit die Regeln testbar sind.

use crate::tools::{Tool, ToolError, run_with_stderr};
use serde::{Deserialize, Serialize};
use std::ffi::OsString;
use std::path::Path;

/// Ab dieser Bildänderung (0…1, ffmpeg-„scene“) gilt ein Bild als Schnitt/Szenenwechsel.
pub const SCENE_THRESHOLD: f64 = 0.3;
/// Leiser als das (dBFS) und mindestens so lang (s) = Pause.
pub const SILENCE_DB: f64 = -35.0;
pub const SILENCE_MIN: f64 = 0.35;
/// Wechsel, die enger liegen, sind meist Blitze/Flackern – nur der erste zählt.
const MIN_SCENE_GAP: f64 = 0.5;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaAnalysis {
    /// Zeitpunkte der Szenenwechsel in Sekunden (Quellzeit).
    pub scenes: Vec<f64>,
    /// Pausen als [Anfang, Ende] in Sekunden.
    pub silences: Vec<[f64; 2]>,
}

/// Analysiert `source` (Dauer in Sekunden für eine offene Pause am Ende).
pub fn analyze(
    source: &Path,
    has_video: bool,
    has_audio: bool,
    duration: f64,
) -> Result<MediaAnalysis, ToolError> {
    if !has_video && !has_audio {
        return Ok(MediaAnalysis {
            scenes: vec![],
            silences: vec![],
        });
    }
    let mut graph = Vec::new();
    let mut maps: Vec<OsString> = Vec::new();
    if has_video {
        graph.push(format!(
            "[0:v:0]fps=10,scale=160:-2,select='eq(n\\,0)+gt(scene\\,{SCENE_THRESHOLD})',showinfo[v]"
        ));
        maps.extend(["-map".into(), "[v]".into()]);
    }
    if has_audio {
        graph.push(format!(
            "[0:a:0]silencedetect=n={SILENCE_DB}dB:d={SILENCE_MIN}[a]"
        ));
        maps.extend(["-map".into(), "[a]".into()]);
    }
    let mut args: Vec<OsString> = ["-hide_banner", "-nostats", "-loglevel", "info", "-i"]
        .map(OsString::from)
        .to_vec();
    args.push(source.as_os_str().to_owned());
    args.extend(["-filter_complex".into(), graph.join(";").into()]);
    args.extend(maps);
    args.extend(["-f", "null", "-"].map(OsString::from));
    let refs: Vec<&std::ffi::OsStr> = args.iter().map(OsString::as_os_str).collect();
    let (_, stderr) = run_with_stderr(Tool::Ffmpeg, &refs)?;
    Ok(parse_log(&String::from_utf8_lossy(&stderr), duration))
}

/// Liest Szenenwechsel (`showinfo` … `pts_time:`) und Pausen (`silence_start/end`) aus dem Log.
pub fn parse_log(log: &str, duration: f64) -> MediaAnalysis {
    let mut scenes: Vec<f64> = Vec::new();
    let mut silences = Vec::new();
    let mut open: Option<f64> = None;
    for line in log.lines() {
        if line.contains("Parsed_showinfo")
            && let Some(t) = number_after(line, "pts_time:")
            // Das erste Bild läuft immer durch (`eq(n,0)`), sonst bekommt ffmpeg ohne Szenenwechsel
            // kein einziges Bild und bricht mit −22 ab – es ist kein Schnitt.
            && !line.contains(" n:   0 ")
            && scenes.last().is_none_or(|last| t - last >= MIN_SCENE_GAP)
        {
            scenes.push(round(t));
        } else if let Some(t) = number_after(line, "silence_start:") {
            open = Some(t.max(0.0));
        } else if let Some(t) = number_after(line, "silence_end:")
            && let Some(start) = open.take()
        {
            silences.push([round(start), round(t)]);
        }
    }
    // Pause bis zum Dateiende meldet ffmpeg ohne Ende.
    if let Some(start) = open
        && duration > start
    {
        silences.push([round(start), round(duration)]);
    }
    MediaAnalysis { scenes, silences }
}

fn number_after(line: &str, key: &str) -> Option<f64> {
    let rest = &line[line.find(key)? + key.len()..];
    let token = rest.split_whitespace().next()?;
    token.parse().ok()
}

fn round(t: f64) -> f64 {
    (t * 1000.0).round() / 1000.0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_scenes_and_silences() {
        let log = "\
[Parsed_showinfo_3 @ 0000] n:   0 pts:      0 pts_time:0       duration: 1
[Parsed_showinfo_3 @ 0000] n:   1 pts:     21 pts_time:2.1     duration: 1
[Parsed_showinfo_3 @ 0000] n:   2 pts:     23 pts_time:2.3     duration: 1
[Parsed_showinfo_3 @ 0000] n:   3 pts:     52 pts_time:5.2     duration: 1
[silencedetect @ 0000] silence_start: 0
[silencedetect @ 0000] silence_end: 0.81234 | silence_duration: 0.81234
[silencedetect @ 0000] silence_start: 7.5
";
        let a = parse_log(log, 9.0);
        // 2.3 liegt zu nah an 2.1 (Flackern) und entfällt.
        assert_eq!(a.scenes, vec![2.1, 5.2]);
        assert_eq!(a.silences, vec![[0.0, 0.812], [7.5, 9.0]]);
    }

    #[test]
    fn ignores_unrelated_lines() {
        let a = parse_log("frame=  10 fps=0.0 q=-0.0 size=N/A time=00:00:01.00\n", 1.0);
        assert!(a.scenes.is_empty() && a.silences.is_empty());
    }
}
