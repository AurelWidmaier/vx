//! Spracherkennung mit whisper.cpp (`whisper-cli`) als eigenem Prozess (docs/PLAN-ki-schnitt.md, K3).
//!
//! Ablauf: Ton mit ffmpeg nach 16 kHz Mono-WAV, dann `whisper-cli -ojf` (JSON mit Tokens und ihren
//! Zeiten). Wörter entstehen aus Tokens: ein neues Wort beginnt mit einem Leerzeichen am Tokenanfang.
//! Steuer-Tokens (`[_BEG_]`, `[_TT_…]`) fallen weg. Zeiten in Sekunden (Quellzeit der Datei).

use crate::tools::{Tool, ToolError, run};
use serde::{Deserialize, Serialize};
use std::ffi::OsString;
use std::io::{BufRead, BufReader, Read};
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Word {
    pub start: f64,
    pub end: f64,
    pub text: String,
    /// Sicherheit 0…1 (kleinste Token-Wahrscheinlichkeit im Wort).
    pub p: f32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Segment {
    pub start: f64,
    pub end: f64,
    pub text: String,
    pub words: Vec<Word>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Transcript {
    /// Erkannte bzw. vorgegebene Sprache (ISO 639-1, z. B. "de").
    pub language: String,
    pub segments: Vec<Segment>,
}

/// Ton einer Datei als 16 kHz Mono-WAV (das Format, das Whisper erwartet).
pub fn extract_speech_wav(source: &Path, out: &Path) -> Result<(), ToolError> {
    let mut args: Vec<OsString> = ["-hide_banner", "-loglevel", "error", "-y", "-i"]
        .map(OsString::from)
        .to_vec();
    args.push(source.as_os_str().to_owned());
    args.extend(
        [
            "-vn",
            "-ac",
            "1",
            "-ar",
            "16000",
            "-c:a",
            "pcm_s16le",
            "-f",
            "wav",
        ]
        .map(OsString::from),
    );
    args.push(out.as_os_str().to_owned());
    let refs: Vec<&std::ffi::OsStr> = args.iter().map(OsString::as_os_str).collect();
    run(Tool::Ffmpeg, &refs).map(|_| ())
}

pub struct WhisperRequest<'a> {
    /// `whisper-cli.exe` (liegt mit seinen DLLs in einem Ordner).
    pub cli: &'a Path,
    pub model: &'a Path,
    pub wav: &'a Path,
    /// `None` = automatisch erkennen.
    pub language: Option<&'a str>,
    /// Modellname für genauere Token-Zeiten (`-dtw`), z. B. "large.v3.turbo".
    pub dtw: Option<&'a str>,
    pub threads: usize,
}

/// Erkennt die Sprache in `req.wav`. `progress` bekommt 0…1, `cancel` beendet den Prozess.
pub fn transcribe(
    req: &WhisperRequest,
    cancel: &AtomicBool,
    mut progress: impl FnMut(f32),
) -> Result<Transcript, ToolError> {
    let base = req.wav.with_extension("whisper");
    let json = base.with_extension("whisper.json");
    let _ = std::fs::remove_file(&json);
    let mut cmd = Command::new(req.cli);
    // Die DLLs liegen neben dem Programm; als Arbeitsordner findet Windows sie sicher.
    if let Some(dir) = req.cli.parent() {
        cmd.current_dir(dir);
    }
    cmd.arg("-m")
        .arg(req.model)
        .arg("-f")
        .arg(req.wav)
        .args(["-l", req.language.unwrap_or("auto")])
        .args(["-t", &req.threads.max(1).to_string()])
        .args(["-ojf", "-pp", "-np"])
        .arg("-of")
        .arg(&base);
    if let Some(model) = req.dtw {
        // Token-Zeiten per DTW brauchen die Aufmerksamkeitsgewichte – ohne Flash-Attention.
        cmd.args(["-dtw", model, "-nfa"]);
    }
    cmd.stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped());
    crate::tools::hide_console(&mut cmd);
    let mut child = cmd.spawn().map_err(|source| ToolError::Spawn {
        tool: "whisper-cli",
        source,
    })?;

    // Fortschritt steht auf stderr („progress = 42%“); der Rest wird für Fehlermeldungen gesammelt.
    let mut log = String::new();
    if let Some(stderr) = child.stderr.take() {
        let mut reader = BufReader::new(stderr);
        let mut line = Vec::new();
        loop {
            if cancel.load(Ordering::Relaxed) {
                let _ = child.kill();
                break;
            }
            line.clear();
            match reader.read_until(b'\n', &mut line) {
                Ok(0) | Err(_) => break,
                Ok(_) => {
                    let text = String::from_utf8_lossy(&line);
                    if let Some(p) = parse_progress(&text) {
                        progress(p);
                    } else if log.len() < 16_000 {
                        log.push_str(&text);
                    }
                }
            }
        }
        // Rest lesen, damit der Prozess nie an einem vollen Puffer hängt.
        let mut rest = String::new();
        let _ = reader.read_to_string(&mut rest);
    }
    let status = child.wait().map_err(|source| ToolError::Spawn {
        tool: "whisper-cli",
        source,
    })?;
    let failed = |stderr: String| ToolError::Failed {
        tool: "whisper-cli",
        code: status.code(),
        stderr,
    };
    if cancel.load(Ordering::Relaxed) {
        return Err(failed("abgebrochen".into()));
    }
    if !status.success() {
        return Err(failed(log.trim().to_owned()));
    }
    let text = std::fs::read_to_string(&json)?;
    let _ = std::fs::remove_file(&json);
    progress(1.0);
    parse_full_json(&text).map_err(|e| failed(format!("JSON: {e}")))
}

fn parse_progress(line: &str) -> Option<f32> {
    let rest = line.split("progress =").nth(1)?;
    let pct: f32 = rest.trim().trim_end_matches('%').trim().parse().ok()?;
    Some((pct / 100.0).clamp(0.0, 1.0))
}

#[derive(Deserialize)]
struct FullJson {
    result: Option<FullResult>,
    transcription: Vec<FullSegment>,
}

#[derive(Deserialize)]
struct FullResult {
    language: Option<String>,
}

#[derive(Deserialize)]
struct FullSegment {
    offsets: Offsets,
    text: String,
    #[serde(default)]
    tokens: Vec<FullToken>,
}

#[derive(Deserialize)]
struct FullToken {
    text: String,
    offsets: Offsets,
    #[serde(default)]
    p: f32,
}

#[derive(Deserialize, Clone, Copy)]
struct Offsets {
    from: i64,
    to: i64,
}

fn ms(v: i64) -> f64 {
    v as f64 / 1000.0
}

/// Liest die `-ojf`-Ausgabe von whisper-cli.
pub fn parse_full_json(text: &str) -> Result<Transcript, serde_json::Error> {
    let full: FullJson = serde_json::from_str(text)?;
    let segments = full
        .transcription
        .into_iter()
        .filter_map(|seg| {
            let text = seg.text.trim().to_owned();
            if text.is_empty() {
                return None;
            }
            Some(Segment {
                start: ms(seg.offsets.from),
                end: ms(seg.offsets.to),
                words: words_from_tokens(&seg.tokens),
                text,
            })
        })
        .collect();
    Ok(Transcript {
        language: full
            .result
            .and_then(|r| r.language)
            .unwrap_or_else(|| "auto".into()),
        segments,
    })
}

fn words_from_tokens(tokens: &[FullToken]) -> Vec<Word> {
    let mut words: Vec<Word> = Vec::new();
    for t in tokens {
        // Steuer-Tokens: [_BEG_], [_TT_150], [_SOT_] …
        if t.text.starts_with("[_") || t.text.starts_with("<|") || t.text.is_empty() {
            continue;
        }
        let starts_word = t.text.starts_with(' ') || words.is_empty();
        let piece = t.text.trim_start();
        let attaches = piece.chars().all(|c| c.is_ascii_punctuation());
        match words.last_mut() {
            Some(w) if !starts_word || (attaches && !piece.is_empty()) => {
                w.text.push_str(piece);
                w.end = w.end.max(ms(t.offsets.to));
                w.p = w.p.min(t.p);
            }
            _ if piece.is_empty() => {}
            _ => words.push(Word {
                start: ms(t.offsets.from),
                end: ms(t.offsets.to),
                text: piece.to_owned(),
                p: t.p,
            }),
        }
    }
    for w in &mut words {
        w.start = (w.start * 1000.0).round() / 1000.0;
        w.end = (w.end.max(w.start) * 1000.0).round() / 1000.0;
    }
    words
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_progress_lines() {
        assert_eq!(
            parse_progress("whisper_print_progress_callback: progress =  42%\n"),
            Some(0.42)
        );
        assert_eq!(parse_progress("whisper_init: loading model"), None);
    }

    #[test]
    fn builds_words_from_tokens() {
        let json = r#"{
          "result": {"language": "de"},
          "transcription": [{
            "offsets": {"from": 0, "to": 2400},
            "text": " Hallo und will kommen.",
            "tokens": [
              {"text": "[_BEG_]", "offsets": {"from": 0, "to": 0}, "p": 0.9},
              {"text": " Hallo", "offsets": {"from": 0, "to": 500}, "p": 0.95},
              {"text": " und", "offsets": {"from": 520, "to": 800}, "p": 0.9},
              {"text": " will", "offsets": {"from": 820, "to": 1200}, "p": 0.8},
              {"text": "kommen", "offsets": {"from": 1200, "to": 1700}, "p": 0.7},
              {"text": ".", "offsets": {"from": 1700, "to": 1750}, "p": 0.99},
              {"text": "[_TT_120]", "offsets": {"from": 2400, "to": 2400}, "p": 0.5}
            ]
          }, {
            "offsets": {"from": 2400, "to": 2600}, "text": "  ", "tokens": []
          }]
        }"#;
        let t = parse_full_json(json).unwrap();
        assert_eq!(t.language, "de");
        assert_eq!(t.segments.len(), 1);
        let words: Vec<_> = t.segments[0]
            .words
            .iter()
            .map(|w| (w.text.as_str(), w.start, w.end))
            .collect();
        assert_eq!(
            words,
            vec![
                ("Hallo", 0.0, 0.5),
                ("und", 0.52, 0.8),
                ("willkommen.", 0.82, 1.75)
            ]
        );
        assert!((t.segments[0].words[2].p - 0.7).abs() < 1e-6);
    }
}
