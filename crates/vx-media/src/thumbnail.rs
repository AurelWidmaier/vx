//! Vorschaubilder (Poster-Frames) für den Medienpool.
//!
//! ffmpeg dreht dabei automatisch nach der Display-Matrix (Handyvideos stehen richtig).
//! HDR-Quellen (PQ/HLG) werden per Tonemapping nach SDR/BT.709 gebracht, sonst wirken sie blass.

use crate::tools::{Tool, ToolError, run};
use std::ffi::OsString;
use std::path::Path;
use vx_core::time::{FLICKS_PER_SECOND, Flicks};

/// Breite der Vorschaubilder in Pixeln (Höhe ergibt sich aus dem Seitenverhältnis).
pub const THUMB_WIDTH: u32 = 320;

pub struct ThumbnailRequest<'a> {
    pub source: &'a Path,
    /// Mediendauer; 0 bei Standbildern.
    pub duration: Flicks,
    /// Transferfunktion der Quelle (z. B. "smpte2084"), entscheidet über Tonemapping.
    pub transfer: &'a str,
}

/// Zeitpunkt des Poster-Frames: 10 % der Dauer, höchstens 3 s – vermeidet schwarze Startbilder.
pub fn poster_time(duration: Flicks) -> Flicks {
    let tenth = Flicks(duration.0 / 10);
    tenth.min(Flicks::from_seconds(3))
}

pub fn is_hdr_transfer(transfer: &str) -> bool {
    matches!(transfer, "smpte2084" | "arib-std-b67")
}

pub(crate) const TONEMAP: &str = "zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,\
                       tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p,";

/// Erzeugt `out` (JPEG). Schreibt erst in eine Temp-Datei und benennt dann um, damit nie ein
/// halbes Bild im Cache liegt. Schlägt das Tonemapping fehl, wird ohne erneut versucht.
pub fn create_thumbnail(req: &ThumbnailRequest, out: &Path) -> Result<(), ToolError> {
    let at = (req.duration > Flicks::ZERO)
        .then(|| poster_time(req.duration).0 as f64 / FLICKS_PER_SECOND as f64);
    frame_jpeg(req.source, at, THUMB_WIDTH, req.transfer, out)
}

/// Ein Quellbild als JPEG: zur Zeit `at` (Sekunden; `None` = erstes Bild, z. B. Standbilder),
/// `width` Pixel breit, gedreht und bei HDR tongemappt wie die Vorschaubilder. Atomar (Temp + rename).
pub fn frame_jpeg(
    source: &Path,
    at: Option<f64>,
    width: u32,
    transfer: &str,
    out: &Path,
) -> Result<(), ToolError> {
    let tmp = out.with_extension("tmp.jpg");
    let hdr = is_hdr_transfer(transfer);
    let result = render(source, at, width, &tmp, hdr).or_else(|e| {
        if hdr {
            render(source, at, width, &tmp, false)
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

fn render(
    source: &Path,
    at: Option<f64>,
    width: u32,
    tmp: &Path,
    tonemap: bool,
) -> Result<(), ToolError> {
    let mut args: Vec<OsString> = ["-hide_banner", "-loglevel", "error", "-y"]
        .map(OsString::from)
        .to_vec();
    if let Some(t) = at {
        // -ss vor -i: schnelles Springen zum nächsten Keyframe davor, dann genau dekodieren.
        args.extend(["-ss".into(), format!("{:.3}", t.max(0.0)).into()]);
    }
    args.extend(["-i".into(), source.as_os_str().to_owned()]);
    let filter = format!(
        "{}scale={width}:-2:flags=bicubic",
        if tonemap { TONEMAP } else { "" }
    );
    args.extend(
        [
            "-frames:v",
            "1",
            "-vf",
            &filter,
            "-q:v",
            "4",
            "-f",
            "image2",
        ]
        .map(OsString::from),
    );
    args.push(tmp.as_os_str().to_owned());
    let refs: Vec<&std::ffi::OsStr> = args.iter().map(OsString::as_os_str).collect();
    run(Tool::Ffmpeg, &refs).map(|_| ())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn poster_time_is_capped() {
        assert_eq!(
            poster_time(Flicks::from_seconds(10)),
            Flicks::from_seconds(1)
        );
        assert_eq!(
            poster_time(Flicks::from_seconds(600)),
            Flicks::from_seconds(3)
        );
        assert_eq!(poster_time(Flicks::ZERO), Flicks::ZERO);
    }

    #[test]
    fn hdr_detection() {
        assert!(is_hdr_transfer("arib-std-b67"));
        assert!(is_hdr_transfer("smpte2084"));
        assert!(!is_hdr_transfer("bt709"));
    }
}
