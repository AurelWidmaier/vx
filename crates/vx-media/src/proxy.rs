//! Proxys: leichte Arbeitskopien für Dateien, die die Vorschau nicht direkt abspielen kann
//! (ProRes, DNxHD, MPEG-2, MKV/AVI …) oder die zu schwer sind.
//!
//! Format: H.264 in MP4, höchstens 1920 px an der langen Kante, ohne B-Frames und mit
//! Keyframe alle 15 Bilder (schnelles Springen), ohne Ton (der kommt aus der Vorschau-WAV).
//! Drehung ist eingerechnet (ffmpeg dreht beim Decodieren), HDR wird nach SDR getonemappt.
//! Der Export verwendet nie Proxys, sondern immer die Originale.

use crate::thumbnail::is_hdr_transfer;
use crate::tools::{Tool, ToolError, locate};
use std::ffi::OsString;
use std::io::{BufRead, BufReader, Read};
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::OnceLock;
use std::sync::atomic::{AtomicBool, Ordering};
use vx_core::time::{FLICKS_PER_SECOND, Flicks};

pub struct ProxyRequest<'a> {
    pub source: &'a Path,
    pub duration: Flicks,
    pub transfer: &'a str,
    /// Quelle mit Alphakanal: Proxy doppelt so hoch, oben die Farbe, unten der Alphakanal als
    /// Grauwert (WebCodecs decodiert keinen Alphakanal; der Eingangs-Pass setzt beides zusammen).
    pub alpha: bool,
    /// Codec der Quelle (Decoder-Wahl bei Alpha, siehe `probe::alpha_decoder`).
    pub codec: &'a str,
}

const TONEMAP: &str = "zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,\
                       tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,";
/// Lange Kante auf höchstens 1920 px verkleinern (nie vergrößern), Breite gerade halten.
const SCALE: &str = "scale='trunc(min(iw,1920*iw/max(iw,ih))/2)*2':-2";

/// Hardware-Encoder (Intel Quick Sync) verwenden, wenn ein Probe-Encode klappt; sonst x264.
pub fn h264_encoder() -> &'static str {
    static ENCODER: OnceLock<&'static str> = OnceLock::new();
    ENCODER.get_or_init(|| {
        let ok = locate(Tool::Ffmpeg).ok().and_then(|ffmpeg| {
            let mut cmd = Command::new(ffmpeg);
            cmd.args([
                "-hide_banner",
                "-loglevel",
                "error",
                "-f",
                "lavfi",
                "-i",
                "testsrc2=size=320x240:rate=30",
                "-frames:v",
                "5",
                "-vf",
                "format=nv12",
                "-c:v",
                "h264_qsv",
                "-f",
                "null",
                "-",
            ])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
            hide_console(&mut cmd);
            cmd.status().ok()
        });
        if ok.is_some_and(|s| s.success()) {
            "h264_qsv"
        } else {
            "libx264"
        }
    })
}

fn args(req: &ProxyRequest, tmp: &Path, encoder: &str) -> Vec<OsString> {
    let pix = if encoder == "h264_qsv" {
        "nv12"
    } else {
        "yuv420p"
    };
    let tonemap = if is_hdr_transfer(req.transfer) {
        TONEMAP
    } else {
        ""
    };
    let mut a: Vec<OsString> = ["-hide_banner", "-loglevel", "error", "-nostats", "-y"]
        .map(OsString::from)
        .to_vec();
    a.extend(
        crate::probe::alpha_decoder(req.codec, req.alpha)
            .iter()
            .map(OsString::from),
    );
    a.push("-i".into());
    a.push(req.source.as_os_str().to_owned());
    if req.alpha {
        // Farbe (gerade, ohne Alpha) oben, Alphakanal als Grau darunter – beide gleich groß.
        let graph = format!(
            "[0:v:0]{SCALE},format=rgba,split[c][a];[c]format=rgb24[rgb];             [a]alphaextract,format=rgb24[al];[rgb][al]vstack,format={pix}[v]"
        );
        a.extend(
            [
                "-filter_complex",
                &graph,
                "-map",
                "[v]",
                "-an",
                "-sn",
                "-dn",
                "-c:v",
                encoder,
            ]
            .map(OsString::from),
        );
    } else {
        let filter = format!("{tonemap}{SCALE},format={pix}");
        a.extend(
            [
                "-map", "0:v:0", "-an", "-sn", "-dn", "-vf", &filter, "-c:v", encoder,
            ]
            .map(OsString::from),
        );
    }
    let quality: &[&str] = if encoder == "h264_qsv" {
        &["-preset", "veryfast", "-global_quality", "25"]
    } else {
        &["-preset", "veryfast", "-crf", "23"]
    };
    a.extend(quality.iter().map(OsString::from));
    a.extend(
        [
            "-g",
            "15",
            "-bf",
            "0",
            "-fps_mode",
            "passthrough",
            "-movflags",
            "+faststart",
            "-progress",
            "pipe:1",
            "-f",
            "mp4",
        ]
        .map(OsString::from),
    );
    a.push(tmp.as_os_str().to_owned());
    a
}

/// Erzeugt den Proxy. `progress` bekommt 0..1; ist `cancel` gesetzt, wird ffmpeg beendet.
pub fn create_proxy(
    req: &ProxyRequest,
    out: &Path,
    cancel: &AtomicBool,
    mut progress: impl FnMut(f32),
) -> Result<(), ToolError> {
    let tmp = out.with_extension("tmp.mp4");
    let encoder = h264_encoder();
    let result = encode(req, &tmp, encoder, cancel, &mut progress).or_else(|e| {
        // Hardware-Encoder kann an exotischen Quellen scheitern → einmal per Software versuchen.
        if encoder != "libx264" && !cancel.load(Ordering::Relaxed) {
            encode(req, &tmp, "libx264", cancel, &mut progress)
        } else {
            Err(e)
        }
    });
    match result {
        Ok(()) => Ok(std::fs::rename(&tmp, out)?),
        Err(e) => {
            let _ = std::fs::remove_file(&tmp);
            Err(e)
        }
    }
}

fn encode(
    req: &ProxyRequest,
    tmp: &Path,
    encoder: &str,
    cancel: &AtomicBool,
    progress: &mut impl FnMut(f32),
) -> Result<(), ToolError> {
    let mut cmd = Command::new(locate(Tool::Ffmpeg)?);
    cmd.args(args(req, tmp, encoder))
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    hide_console(&mut cmd);
    let mut child = cmd.spawn().map_err(|source| ToolError::Spawn {
        tool: "ffmpeg",
        source,
    })?;

    // stderr in eigenem Thread lesen, sonst kann ein voller Puffer ffmpeg blockieren.
    let mut stderr = child.stderr.take();
    let err_reader = std::thread::spawn(move || {
        let mut text = String::new();
        if let Some(e) = stderr.as_mut() {
            let _ = e.read_to_string(&mut text);
        }
        text
    });

    let total_us = (req.duration.0 as f64 / FLICKS_PER_SECOND as f64 * 1e6).max(1.0);
    if let Some(stdout) = child.stdout.take() {
        for line in BufReader::new(stdout).lines() {
            if cancel.load(Ordering::Relaxed) {
                let _ = child.kill();
                break;
            }
            let Ok(line) = line else { break };
            if let Some(us) = line
                .strip_prefix("out_time_us=")
                .and_then(|v| v.trim().parse::<f64>().ok())
            {
                progress((us / total_us).clamp(0.0, 1.0) as f32);
            }
        }
    }
    let status = child.wait().map_err(|source| ToolError::Spawn {
        tool: "ffmpeg",
        source,
    })?;
    let stderr = err_reader.join().unwrap_or_default();
    if cancel.load(Ordering::Relaxed) {
        return Err(ToolError::Failed {
            tool: "ffmpeg",
            code: status.code(),
            stderr: "abgebrochen".into(),
        });
    }
    if !status.success() {
        return Err(ToolError::Failed {
            tool: "ffmpeg",
            code: status.code(),
            stderr: stderr.trim().to_owned(),
        });
    }
    progress(1.0);
    Ok(())
}

#[cfg(windows)]
fn hide_console(cmd: &mut Command) {
    use std::os::windows::process::CommandExt;
    cmd.creation_flags(0x0800_0000);
}

#[cfg(not(windows))]
fn hide_console(_cmd: &mut Command) {}
