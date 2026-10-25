//! Medienanalyse mit ffprobe: Art, Dauer, Bildrate, VFR, Rotation, Farbe, Audio.
//!
//! Die Auswertung (`parse_probe_json`) ist vom Prozessaufruf getrennt, damit sie mit
//! gespeicherten ffprobe-Ausgaben getestet werden kann.

use crate::tools::{Tool, ToolError, run};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::ffi::OsStr;
use std::path::Path;
use thiserror::Error;
use vx_core::model::{AudioInfo, ColorInfo, ColorRange, MediaInfo, MediaKind, VideoInfo};
use vx_core::time::{FLICKS_PER_SECOND, Flicks, FrameRate};

#[derive(Debug, Error)]
pub enum ProbeError {
    #[error("Datei nicht gefunden: {0}")]
    FileNotFound(String),
    #[error("Datei kann nicht gelesen werden – beschädigt oder kein unterstütztes Format ({0})")]
    Unreadable(String),
    #[error(transparent)]
    Tool(#[from] ToolError),
    #[error("ffprobe-Ausgabe nicht lesbar: {0}")]
    Json(#[from] serde_json::Error),
    #[error("Datei enthält weder Video noch Audio")]
    NoUsableStream,
    #[error("Ungültige Angabe in der Datei: {0}")]
    Invalid(String),
}

/// Ergebnis der Analyse: Art des Mediums und die Werte für `MediaAsset.info`.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProbeResult {
    pub kind: MediaKind,
    pub info: MediaInfo,
}

pub fn probe(path: &Path) -> Result<ProbeResult, ProbeError> {
    if !path.is_file() {
        return Err(ProbeError::FileNotFound(path.display().to_string()));
    }
    let args: [&OsStr; 8] = [
        "-v".as_ref(),
        "error".as_ref(),
        "-print_format".as_ref(),
        "json".as_ref(),
        "-show_format".as_ref(),
        "-show_streams".as_ref(),
        "--".as_ref(),
        path.as_os_str(),
    ];
    let out = run(Tool::Ffprobe, &args).map_err(|e| match e {
        ToolError::Failed { stderr, .. } => ProbeError::Unreadable(last_error_line(&stderr, path)),
        other => ProbeError::Tool(other),
    })?;
    parse_probe_json(&out)
}

/// Letzte Zeile der ffprobe-Fehlerausgabe, ohne den (langen) Dateipfad davor.
fn last_error_line(stderr: &str, path: &Path) -> String {
    let line = stderr
        .lines()
        .rev()
        .find(|l| !l.trim().is_empty())
        .unwrap_or("")
        .trim();
    let path = path.display().to_string();
    let line = line.strip_prefix(path.as_str()).unwrap_or(line);
    line.trim_start_matches([':', ' ']).to_owned()
}

// ---------------------------------------------------------------------------
// ffprobe-JSON (nur die Felder, die wir brauchen; alles optional, Dateien sind unzuverlässig)
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
struct Output {
    #[serde(default)]
    streams: Vec<Stream>,
    format: Option<Format>,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct Stream {
    codec_type: Option<String>,
    codec_name: Option<String>,
    width: Option<u32>,
    height: Option<u32>,
    pix_fmt: Option<String>,
    r_frame_rate: Option<String>,
    avg_frame_rate: Option<String>,
    time_base: Option<String>,
    duration_ts: Option<i64>,
    duration: Option<String>,
    nb_frames: Option<String>,
    color_primaries: Option<String>,
    color_transfer: Option<String>,
    color_space: Option<String>,
    color_range: Option<String>,
    bits_per_raw_sample: Option<String>,
    sample_rate: Option<String>,
    channels: Option<u16>,
    side_data_list: Vec<SideData>,
    tags: HashMap<String, String>,
    disposition: HashMap<String, i64>,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct SideData {
    side_data_type: Option<String>,
    rotation: Option<f64>,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct Format {
    format_name: Option<String>,
    duration: Option<String>,
}

// ---------------------------------------------------------------------------
// Auswertung
// ---------------------------------------------------------------------------

pub fn parse_probe_json(json: &[u8]) -> Result<ProbeResult, ProbeError> {
    let out: Output = serde_json::from_slice(json)?;
    let format = out.format.unwrap_or_default();
    let is_type = |s: &&Stream, t: &str| s.codec_type.as_deref() == Some(t);

    // Eingebettete Cover-Bilder (MP3, M4A) sind keine Videospur.
    let video = out.streams.iter().find(|s| {
        is_type(s, "video") && s.disposition.get("attached_pic").copied().unwrap_or(0) == 0
    });
    let audio = out.streams.iter().find(|s| is_type(s, "audio"));

    let kind = match (video, audio) {
        (Some(v), _) if is_still_image(v, &format) => MediaKind::Image,
        (Some(_), _) => MediaKind::Video,
        (None, Some(_)) => MediaKind::Audio,
        (None, None) => return Err(ProbeError::NoUsableStream),
    };

    let duration = match kind {
        // Standbilder haben keine eigene Dauer; der Clip bestimmt sie.
        MediaKind::Image => Flicks::ZERO,
        _ => [video, audio]
            .into_iter()
            .flatten()
            .filter_map(stream_duration)
            .max()
            .or_else(|| format.duration.as_deref().and_then(parse_decimal_seconds))
            .ok_or_else(|| ProbeError::Invalid("Dauer unbekannt".into()))?,
    };

    let video_info = video.map(video_info).transpose()?;
    let audio_info = audio.map(audio_info).transpose()?;
    Ok(ProbeResult {
        kind,
        info: MediaInfo {
            duration,
            video: video_info,
            audio: audio_info,
        },
    })
}

fn is_still_image(v: &Stream, format: &Format) -> bool {
    let format_name = format.format_name.as_deref().unwrap_or("");
    let image_container = format_name.contains("image2") || format_name.ends_with("_pipe");
    let single_frame = v.nb_frames.as_deref().is_none_or(|n| n == "1");
    image_container && single_frame
}

fn stream_duration(s: &Stream) -> Option<Flicks> {
    // Exakt über Zeitbasis-Ticks, sonst über den (auf µs gerundeten) Dezimalwert.
    if let (Some(ticks), Some((num, den))) =
        (s.duration_ts, s.time_base.as_deref().and_then(parse_ratio))
    {
        return Some(Flicks::from_ticks(ticks, num, den));
    }
    s.duration.as_deref().and_then(parse_decimal_seconds)
}

fn video_info(s: &Stream) -> Result<VideoInfo, ProbeError> {
    let (width, height) = match (s.width, s.height) {
        (Some(w), Some(h)) if w > 0 && h > 0 => (w, h),
        _ => return Err(ProbeError::Invalid("Videogröße fehlt".into())),
    };
    let (frame_rate, vfr) = frame_rate(s)?;
    Ok(VideoInfo {
        width,
        height,
        rotation: rotation_cw(s),
        frame_rate,
        vfr,
        codec: s.codec_name.clone().unwrap_or_else(|| "unknown".into()),
        bit_depth: bit_depth(s),
        color: color_info(s, height),
        alpha: has_alpha(s),
    })
}

/// Decoder-Wahl vor `-i` für Quellen mit Alphakanal: ffmpegs eingebauter VP9-Decoder verwirft
/// den Alphakanal von WebM-VP9 (liegt als Zusatzdaten im Container), `libvpx-vp9` liefert ihn.
/// ProRes 4444, QuickTime Animation und PNG behalten Alpha mit den Standard-Decodern.
pub fn alpha_decoder(codec: &str, alpha: bool) -> &'static [&'static str] {
    if alpha && codec == "vp9" {
        &["-c:v", "libvpx-vp9"]
    } else {
        &[]
    }
}

/// Alphakanal: Pixelformat mit Alpha (`rgba`, `argb`, `yuva444p12le`, `gbrap`, `ya8` …; `pal8`
/// trägt Alpha in der Palette, z. B. PNG/GIF mit Transparenz) oder VP9 mit `alpha_mode=1` – dort
/// meldet ffprobe `yuv420p`, der Alphakanal liegt als Zusatzdaten im Container.
/// Hinweis: ProRes 4444 meldet `yuva…` auch ohne echte Transparenz – dann ist Alpha überall 1.
fn has_alpha(s: &Stream) -> bool {
    let pix = s.pix_fmt.as_deref().unwrap_or("");
    let by_format = pix.starts_with("yuva")
        || pix.starts_with("gbrap")
        || pix.starts_with("ya")
        || pix == "pal8"
        || ["rgba", "bgra", "argb", "abgr"]
            .iter()
            .any(|f| pix.starts_with(f));
    let vp9_alpha = s
        .tags
        .iter()
        .any(|(k, v)| k.eq_ignore_ascii_case("alpha_mode") && v.trim() == "1");
    by_format || vp9_alpha
}

fn audio_info(s: &Stream) -> Result<AudioInfo, ProbeError> {
    let sample_rate = s
        .sample_rate
        .as_deref()
        .and_then(|r| r.parse().ok())
        .filter(|&r: &u32| r > 0)
        .ok_or_else(|| ProbeError::Invalid("Abtastrate fehlt".into()))?;
    Ok(AudioInfo {
        sample_rate,
        channels: s.channels.unwrap_or(2),
        codec: s.codec_name.clone().unwrap_or_else(|| "unknown".into()),
    })
}

/// Übliche Bildraten, auf die gemessene Durchschnittswerte bei VFR eingerastet werden.
const STANDARD_RATES: [FrameRate; 8] = [
    FrameRate::FPS_23_976,
    FrameRate::FPS_24,
    FrameRate::FPS_25,
    FrameRate::FPS_29_97,
    FrameRate::FPS_30,
    FrameRate::FPS_50,
    FrameRate::FPS_59_94,
    FrameRate::FPS_60,
];

/// Liefert (Bildrate, VFR?). `r_frame_rate` ist die kleinste Rate, die alle Zeitstempel abbildet,
/// `avg_frame_rate` der Durchschnitt. Weichen sie ab, ist die Datei VFR (typisch bei Handys).
fn frame_rate(s: &Stream) -> Result<(FrameRate, bool), ProbeError> {
    let to_rate = |r: Option<&str>| {
        r.and_then(parse_ratio)
            .and_then(|(n, d)| FrameRate::new(n, d).ok())
    };
    let real = to_rate(s.r_frame_rate.as_deref());
    let avg = to_rate(s.avg_frame_rate.as_deref());
    match (real, avg) {
        (Some(r), Some(a))
            if relative_diff(r.as_rational().as_f64(), a.as_rational().as_f64()) < 0.001 =>
        {
            Ok((r, false))
        }
        (r, Some(a)) => {
            // Für den Proxy (konstante Rate) eine sinnvolle Zielrate wählen.
            let diff = |std: &FrameRate| {
                relative_diff(std.as_rational().as_f64(), a.as_rational().as_f64())
            };
            let snapped = STANDARD_RATES
                .into_iter()
                .filter(|std| diff(std) < 0.02)
                .min_by(|x, y| diff(x).total_cmp(&diff(y)));
            let plausible_r = r.filter(|r| r.as_rational().as_f64() <= 240.0);
            let rate = snapped.or(plausible_r).unwrap_or_else(|| {
                FrameRate::new(a.as_rational().as_f64().round().max(1.0) as i64, 1)
                    .unwrap_or(FrameRate::FPS_30)
            });
            Ok((rate, r.is_some()))
        }
        (Some(r), None) => Ok((r, false)),
        (None, None) => Err(ProbeError::Invalid("Bildrate fehlt".into())),
    }
}

fn relative_diff(a: f64, b: f64) -> f64 {
    (a - b).abs() / a.abs().max(b.abs()).max(f64::EPSILON)
}

/// Rotation zur korrekten Anzeige, im Uhrzeigersinn. ffprobe meldet die Display-Matrix
/// gegen den Uhrzeigersinn (iPhone hochkant: -90 → 90 im Uhrzeigersinn); das alte
/// `rotate`-Tag zählt dagegen im Uhrzeigersinn.
fn rotation_cw(s: &Stream) -> u16 {
    let from_matrix = s
        .side_data_list
        .iter()
        .find(|d| d.side_data_type.as_deref() == Some("Display Matrix"))
        .and_then(|d| d.rotation)
        .map(|ccw| -ccw);
    let from_tag = || s.tags.get("rotate").and_then(|r| r.parse::<f64>().ok());
    let degrees = from_matrix.or_else(from_tag).unwrap_or(0.0);
    // Auf Vielfache von 90 runden; schräge Matrizen kommen in der Praxis nicht vor.
    (((degrees / 90.0).round() as i64 * 90).rem_euclid(360)) as u16
}

fn bit_depth(s: &Stream) -> u8 {
    if let Some(b) = s
        .bits_per_raw_sample
        .as_deref()
        .and_then(|b| b.parse::<u8>().ok())
        .filter(|&b| b > 0)
    {
        return b;
    }
    // Aus dem Pixelformat: yuv420p10le → 10, p016le → 16, sonst 8.
    let pix = s.pix_fmt.as_deref().unwrap_or("");
    let digits: String = pix
        .rsplit_once('p')
        .map(|(_, tail)| tail.chars().take_while(char::is_ascii_digit).collect())
        .unwrap_or_default();
    digits
        .parse()
        .ok()
        .filter(|&b| (9..=16).contains(&b))
        .unwrap_or(8)
}

/// Farbangaben der Quelle. Fehlende Werte werden so abgeleitet, wie Player es üblicherweise tun:
/// aus der Matrix, sonst aus der Auflösung (HD → BT.709, SD → BT.601).
fn color_info(s: &Stream, height: u32) -> ColorInfo {
    let known = |v: &Option<String>| {
        v.as_deref()
            .filter(|v| !matches!(*v, "unknown" | "reserved" | "unspecified" | ""))
            .map(str::to_owned)
    };
    let matrix_in = known(&s.color_space);
    let primaries = known(&s.color_primaries).unwrap_or_else(|| match matrix_in.as_deref() {
        Some("bt2020nc" | "bt2020c") => "bt2020".into(),
        Some("bt709") => "bt709".into(),
        Some("smpte170m") => "smpte170m".into(),
        Some("bt470bg") => "bt470bg".into(),
        _ if height >= 720 => "bt709".into(),
        _ => "smpte170m".into(),
    });
    let matrix = matrix_in.unwrap_or_else(|| match primaries.as_str() {
        "bt2020" => "bt2020nc".into(),
        "smpte170m" | "bt470bg" => primaries.clone(),
        _ => "bt709".into(),
    });
    let transfer = known(&s.color_transfer).unwrap_or_else(|| match primaries.as_str() {
        "bt2020" => "bt2020-10".into(),
        "smpte170m" => "smpte170m".into(),
        _ => "bt709".into(),
    });
    let full = matches!(s.color_range.as_deref(), Some("pc" | "jpeg"))
        || s.pix_fmt.as_deref().is_some_and(|p| p.starts_with("yuvj"));
    ColorInfo {
        primaries,
        transfer,
        matrix,
        range: if full {
            ColorRange::Full
        } else {
            ColorRange::Limited
        },
    }
}

/// "30000/1001" → (30000, 1001). "0/0" und Unsinn → None.
fn parse_ratio(s: &str) -> Option<(i64, i64)> {
    let (n, d) = s.split_once('/')?;
    let (n, d) = (n.trim().parse::<i64>().ok()?, d.trim().parse::<i64>().ok()?);
    (n > 0 && d > 0).then_some((n, d))
}

/// "3.800000" → Flicks, ohne Umweg über f64 (exakt bis auf die angegebenen Nachkommastellen).
fn parse_decimal_seconds(s: &str) -> Option<Flicks> {
    let s = s.trim();
    let (int, frac) = s.split_once('.').unwrap_or((s, ""));
    let int: i64 = int.parse().ok()?;
    let frac = &frac[..frac.len().min(12)];
    if int < 0 || !frac.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    let scale = 10_i64.pow(frac.len() as u32);
    let frac_val: i64 = if frac.is_empty() {
        0
    } else {
        frac.parse().ok()?
    };
    Some(Flicks(int * FLICKS_PER_SECOND) + Flicks::from_ticks(frac_val, 1, scale))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn video_stream(extra: serde_json::Value) -> serde_json::Value {
        let mut s = serde_json::json!({
            "codec_type": "video", "codec_name": "h264", "width": 1920, "height": 1080,
            "pix_fmt": "yuv420p", "r_frame_rate": "30/1", "avg_frame_rate": "30/1",
            "time_base": "1/15360", "duration_ts": 30720, "nb_frames": "60"
        });
        s.as_object_mut()
            .unwrap()
            .extend(extra.as_object().unwrap().clone());
        s
    }

    fn parse(streams: Vec<serde_json::Value>, format_name: &str) -> ProbeResult {
        let json = serde_json::json!({ "streams": streams, "format": { "format_name": format_name, "duration": "2.000000" } });
        parse_probe_json(json.to_string().as_bytes()).unwrap()
    }

    const MP4: &str = "mov,mp4,m4a,3gp,3g2,mj2";

    #[test]
    fn plain_video_with_audio() {
        let audio = serde_json::json!({"codec_type": "audio", "codec_name": "aac", "sample_rate": "48000",
            "channels": 2, "time_base": "1/48000", "duration_ts": 96000});
        let r = parse(vec![video_stream(serde_json::json!({})), audio], MP4);
        assert_eq!(r.kind, MediaKind::Video);
        assert_eq!(r.info.duration, Flicks::from_seconds(2));
        let v = r.info.video.unwrap();
        assert_eq!(
            (v.width, v.height, v.rotation, v.vfr, v.bit_depth),
            (1920, 1080, 0, false, 8)
        );
        assert_eq!(v.frame_rate, FrameRate::FPS_30);
        assert_eq!(v.color.primaries, "bt709"); // abgeleitet aus HD-Auflösung
        assert_eq!(r.info.audio.unwrap().sample_rate, 48000);
    }

    #[test]
    fn iphone_portrait_rotation() {
        let side = serde_json::json!({"side_data_list": [{"side_data_type": "Display Matrix", "rotation": -90}]});
        assert_eq!(
            parse(vec![video_stream(side)], MP4)
                .info
                .video
                .unwrap()
                .rotation,
            90
        );
        let ccw = serde_json::json!({"side_data_list": [{"side_data_type": "Display Matrix", "rotation": 90}]});
        assert_eq!(
            parse(vec![video_stream(ccw)], MP4)
                .info
                .video
                .unwrap()
                .rotation,
            270
        );
        let tag = serde_json::json!({"tags": {"rotate": "180"}});
        assert_eq!(
            parse(vec![video_stream(tag)], MP4)
                .info
                .video
                .unwrap()
                .rotation,
            180
        );
    }

    #[test]
    fn vfr_is_detected_and_snapped() {
        // iPhone-typisch: Basisrate 600, Durchschnitt knapp unter 30.
        let s = serde_json::json!({"r_frame_rate": "600/1", "avg_frame_rate": "17940/601"});
        let v = parse(vec![video_stream(s)], MP4).info.video.unwrap();
        assert!(v.vfr);
        assert_eq!(v.frame_rate, FrameRate::FPS_29_97);
        // Kein Standard in der Nähe → Basisrate, wenn plausibel.
        let s = serde_json::json!({"r_frame_rate": "30/1", "avg_frame_rate": "400/19"});
        let v = parse(vec![video_stream(s)], MP4).info.video.unwrap();
        assert!(v.vfr);
        assert_eq!(v.frame_rate, FrameRate::FPS_30);
    }

    #[test]
    fn detects_alpha() {
        let alpha = |v: serde_json::Value| has_alpha(&serde_json::from_value::<Stream>(v).unwrap());
        assert!(alpha(
            serde_json::json!({"codec_name": "png", "pix_fmt": "rgba"})
        ));
        assert!(alpha(
            serde_json::json!({"codec_name": "prores", "pix_fmt": "yuva444p12le"})
        ));
        assert!(alpha(
            serde_json::json!({"codec_name": "qtrle", "pix_fmt": "argb"})
        ));
        assert!(alpha(
            serde_json::json!({"codec_name": "vp9", "pix_fmt": "yuv420p", "tags": {"alpha_mode": "1"}})
        ));
        assert!(!alpha(
            serde_json::json!({"codec_name": "h264", "pix_fmt": "yuv420p"})
        ));
        assert!(!alpha(
            serde_json::json!({"codec_name": "png", "pix_fmt": "rgb24"})
        ));
        assert!(!alpha(
            serde_json::json!({"codec_name": "hevc", "pix_fmt": "yuv420p10le"})
        ));
    }

    #[test]
    fn hdr_color_and_bit_depth() {
        let s = serde_json::json!({"codec_name": "hevc", "pix_fmt": "yuv420p10le", "color_primaries": "bt2020",
            "color_transfer": "arib-std-b67", "color_space": "bt2020nc", "color_range": "tv"});
        let v = parse(vec![video_stream(s)], MP4).info.video.unwrap();
        assert_eq!(v.bit_depth, 10);
        assert_eq!(v.color.transfer, "arib-std-b67");
        assert_eq!(v.color.range, ColorRange::Limited);
        // Nur die Matrix bekannt → Primärfarben daraus ableiten.
        let s = serde_json::json!({"pix_fmt": "yuv420p10le", "color_space": "bt2020nc"});
        let v = parse(vec![video_stream(s)], MP4).info.video.unwrap();
        assert_eq!(
            (v.color.primaries.as_str(), v.color.matrix.as_str()),
            ("bt2020", "bt2020nc")
        );
    }

    #[test]
    fn sd_defaults_to_bt601_and_jpeg_range_is_full() {
        let s = serde_json::json!({"width": 720, "height": 576, "pix_fmt": "yuvj420p"});
        let v = parse(vec![video_stream(s)], MP4).info.video.unwrap();
        assert_eq!(v.color.primaries, "smpte170m");
        assert_eq!(v.color.range, ColorRange::Full);
    }

    #[test]
    fn still_image() {
        let s = serde_json::json!({"codec_name": "png", "nb_frames": null, "duration_ts": null, "time_base": null});
        let r = parse(vec![video_stream(s)], "png_pipe");
        assert_eq!(r.kind, MediaKind::Image);
        assert_eq!(r.info.duration, Flicks::ZERO);
    }

    #[test]
    fn audio_only_and_cover_art() {
        let audio = serde_json::json!({"codec_type": "audio", "codec_name": "mp3", "sample_rate": "44100",
            "channels": 2, "duration": "2.5"});
        let cover = video_stream(
            serde_json::json!({"codec_name": "mjpeg", "disposition": {"attached_pic": 1}}),
        );
        let r = parse(vec![cover, audio], "mp3");
        assert_eq!(r.kind, MediaKind::Audio);
        assert!(r.info.video.is_none());
        assert_eq!(r.info.duration, Flicks(705_600_000 * 5 / 2));
    }

    #[test]
    fn rejects_files_without_streams() {
        let json = br#"{"streams": [{"codec_type": "subtitle"}], "format": {}}"#;
        assert!(matches!(
            parse_probe_json(json),
            Err(ProbeError::NoUsableStream)
        ));
    }

    #[test]
    fn decimal_seconds_are_exact() {
        assert_eq!(
            parse_decimal_seconds("2.000000"),
            Some(Flicks::from_seconds(2))
        );
        assert_eq!(parse_decimal_seconds("0.5"), Some(Flicks(352_800_000)));
        assert_eq!(parse_decimal_seconds("10"), Some(Flicks::from_seconds(10)));
        assert_eq!(parse_decimal_seconds("N/A"), None);
        assert_eq!(parse_decimal_seconds("-1.0"), None);
    }

    #[test]
    fn ratios() {
        assert_eq!(parse_ratio("30000/1001"), Some((30000, 1001)));
        assert_eq!(parse_ratio("0/0"), None);
        assert_eq!(parse_ratio("abc"), None);
    }
}
