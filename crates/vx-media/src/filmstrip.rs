//! Bildstreifen für Videoclips in der Timeline: Einzelbilder in fester Zeitdichte als ein Sprite
//! (JPEG-Raster), dazu eine kleine JSON-Datei mit dem Raster.
//!
//! Zwei Stufen: „grob“ dekodiert nur Keyframes (Sekunden auch bei langen 4K-Dateien), „fein“
//! dekodiert alles und trifft die Zeitpunkte genau. Die Timeline zeigt erst grob, dann fein.
//! Drehung (Display-Matrix) und HDR-Tonemapping wie beim Poster-Frame.

use crate::thumbnail::{TONEMAP, is_hdr_transfer};
use crate::tools::{Tool, ToolError, hide_console, locate};
use serde::{Deserialize, Serialize};
use std::ffi::OsString;
use std::io::Read;
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use vx_core::time::{FLICKS_PER_SECOND, Flicks};

/// Kachelhöhe in Pixeln: 40 CSS-px Bildband × 2 (scharf bis 200 % Skalierung).
pub const TILE_HEIGHT: u32 = 80;
/// Kacheln pro Sprite-Zeile (hält die Bildbreite weit unter dem JPEG-Limit von 65 535 px).
const COLUMNS: u32 = 30;
/// Grob: höchstens so viele Bilder – in Sekunden fertig, auch bei langen Dateien.
const COARSE_MAX_TILES: f64 = 60.0;
/// Fein: ein Bild pro Sekunde, bei sehr langen Dateien seltener (Speicher des Sprites begrenzen).
const FINE_MAX_TILES: f64 = 1200.0;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Detail {
    Coarse,
    Fine,
}

impl Detail {
    /// Abstand der Bilder in Sekunden Quellzeit.
    pub fn interval(self, duration_secs: f64) -> f64 {
        let max = match self {
            Detail::Coarse => COARSE_MAX_TILES,
            Detail::Fine => FINE_MAX_TILES,
        };
        (duration_secs / max).max(1.0)
    }
}

pub struct FilmstripRequest<'a> {
    pub source: &'a Path,
    pub duration: Flicks,
    pub transfer: &'a str,
    /// Seitenverhältnis des angezeigten Bilds (nach Drehung), Breite / Höhe.
    pub aspect: f64,
    pub detail: Detail,
}

/// Raster des Sprites: Kachel `i` zeigt die Quellzeit `i · interval` (nächstes Bild).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FilmstripMeta {
    /// Tatsächlich geschriebene Bilder (das Raster kann am Ende schwarz aufgefüllt sein).
    pub count: u32,
    pub interval: f64,
    pub columns: u32,
    pub tile_width: u32,
    pub tile_height: u32,
}

/// Kachelbreite: gerade, mindestens 16 px.
pub fn tile_width(aspect: f64) -> u32 {
    let w = (TILE_HEIGHT as f64 * aspect.clamp(0.1, 10.0) / 2.0).round() as u32 * 2;
    w.max(16)
}

/// Erzeugt `out` (JPEG) und `out` + `.json` (Raster). Erst Temp-Dateien, dann umbenennen – die
/// JSON zuletzt, sie zeigt dem Cache „fertig“ an. `cancel` beendet ffmpeg.
pub fn create_filmstrip(
    req: &FilmstripRequest,
    out: &Path,
    cancel: &AtomicBool,
) -> Result<FilmstripMeta, ToolError> {
    let tmp = out.with_extension("tmp.jpg");
    let hdr = is_hdr_transfer(req.transfer);
    let result = render(req, &tmp, hdr, cancel).or_else(|e| {
        if hdr && !cancel.load(Ordering::Relaxed) {
            render(req, &tmp, false, cancel)
        } else {
            Err(e)
        }
    });
    let meta = match result {
        Ok(meta) => meta,
        Err(e) => {
            let _ = std::fs::remove_file(&tmp);
            return Err(e);
        }
    };
    std::fs::rename(&tmp, out)?;
    let json = meta_path(out);
    let json_tmp = json.with_extension("tmp.json");
    std::fs::write(
        &json_tmp,
        serde_json::to_vec(&meta).map_err(std::io::Error::other)?,
    )?;
    std::fs::rename(&json_tmp, &json)?;
    Ok(meta)
}

/// Pfad der Raster-Datei zu einem Sprite.
pub fn meta_path(sprite: &Path) -> std::path::PathBuf {
    sprite.with_extension("json")
}

/// Liest das Raster eines fertigen Sprites (Cache-Treffer).
pub fn read_meta(sprite: &Path) -> Option<FilmstripMeta> {
    if !sprite.is_file() {
        return None;
    }
    serde_json::from_slice(&std::fs::read(meta_path(sprite)).ok()?).ok()
}

fn render(
    req: &FilmstripRequest,
    tmp: &Path,
    tonemap: bool,
    cancel: &AtomicBool,
) -> Result<FilmstripMeta, ToolError> {
    let duration = req.duration.0 as f64 / FLICKS_PER_SECOND as f64;
    let interval = req.detail.interval(duration);
    let expected = (duration / interval).ceil().max(1.0) as u32;
    let rows = expected.div_ceil(COLUMNS);
    let tile_w = tile_width(req.aspect);

    let mut args: Vec<OsString> = ["-hide_banner", "-nostats", "-loglevel", "info", "-y"]
        .map(OsString::from)
        .to_vec();
    if req.detail == Detail::Coarse {
        // Nur Keyframes dekodieren: bei Handyvideos (GOP ≈ 1 s) kaum ungenauer, aber vielfach schneller.
        args.extend(["-skip_frame", "nokey"].map(OsString::from));
    }
    args.extend(["-i".into(), req.source.as_os_str().to_owned()]);
    // showinfo meldet jedes Bild, das ins Raster geht → echte Anzahl (tile füllt am Ende schwarz auf).
    let filter = format!(
        "{}fps=1/{interval},scale={tile_w}:{TILE_HEIGHT}:flags=bicubic,setsar=1,showinfo,tile={COLUMNS}x{rows}",
        if tonemap { TONEMAP } else { "" },
    );
    args.extend(
        [
            "-an",
            "-sn",
            "-vf",
            &filter,
            "-frames:v",
            "1",
            "-q:v",
            "5",
            "-f",
            "image2",
        ]
        .map(OsString::from),
    );
    args.push(tmp.as_os_str().to_owned());

    let mut cmd = Command::new(locate(Tool::Ffmpeg)?);
    cmd.args(&args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped());
    hide_console(&mut cmd);
    let mut child = cmd.spawn().map_err(|source| ToolError::Spawn {
        tool: "ffmpeg",
        source,
    })?;
    // stderr in eigenem Thread lesen, sonst kann ein voller Puffer ffmpeg blockieren.
    let mut stderr = child.stderr.take();
    let reader = std::thread::spawn(move || {
        let mut text = String::new();
        if let Some(e) = stderr.as_mut() {
            let _ = e.read_to_string(&mut text);
        }
        text
    });
    let status = loop {
        if cancel.load(Ordering::Relaxed) {
            let _ = child.kill();
        }
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) => std::thread::sleep(Duration::from_millis(40)),
            Err(source) => {
                return Err(ToolError::Spawn {
                    tool: "ffmpeg",
                    source,
                });
            }
        }
    };
    let log = reader.join().unwrap_or_default();
    if cancel.load(Ordering::Relaxed) {
        return Err(ToolError::Failed {
            tool: "ffmpeg",
            code: status.code(),
            stderr: "abgebrochen".into(),
        });
    }
    if !status.success() {
        let errors: Vec<&str> = log
            .lines()
            .filter(|l| !l.contains("Parsed_showinfo"))
            .collect();
        return Err(ToolError::Failed {
            tool: "ffmpeg",
            code: status.code(),
            stderr: errors.join("\n").trim().to_owned(),
        });
    }
    let count = shown_frames(&log).min(expected);
    if count == 0 {
        return Err(ToolError::Failed {
            tool: "ffmpeg",
            code: status.code(),
            stderr: "keine Bilder dekodiert".into(),
        });
    }
    Ok(FilmstripMeta {
        count,
        interval,
        columns: COLUMNS,
        tile_width: tile_w,
        tile_height: TILE_HEIGHT,
    })
}

/// Anzahl der von `showinfo` gemeldeten Bilder (Zeilen mit „ n:“).
fn shown_frames(log: &str) -> u32 {
    log.lines()
        .filter(|l| l.contains("Parsed_showinfo") && l.contains(" n:"))
        .count() as u32
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn interval_is_dense_but_bounded() {
        assert_eq!(Detail::Fine.interval(30.0), 1.0);
        assert_eq!(Detail::Fine.interval(600.0), 1.0);
        assert_eq!(Detail::Fine.interval(3600.0), 3.0);
        assert_eq!(Detail::Coarse.interval(30.0), 1.0);
        assert_eq!(Detail::Coarse.interval(600.0), 10.0);
    }

    #[test]
    fn tile_width_follows_aspect() {
        assert_eq!(tile_width(9.0 / 16.0), 46);
        assert_eq!(tile_width(16.0 / 9.0), 142);
        assert_eq!(tile_width(1.0), 80);
        assert_eq!(tile_width(0.01), 16);
    }

    #[test]
    fn counts_showinfo_lines() {
        let log = "[Parsed_showinfo_3 @ 0] config in time_base: 1/1\n\
                   [Parsed_showinfo_3 @ 0] n:   0 pts:      0\n\
                   [Parsed_showinfo_3 @ 0] n:   1 pts:      1\n\
                   [Parsed_showinfo_3 @ 0]  checksum:ABC\n";
        assert_eq!(shown_frames(log), 2);
    }
}
