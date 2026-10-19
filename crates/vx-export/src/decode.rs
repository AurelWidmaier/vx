//! Bild- und Ton-Decoder für den Export: je Clip ein ffmpeg-Prozess, der genau die benötigten
//! Bilder (im Sequenz-Takt) bzw. Samples (48 kHz Stereo, f32) liefert.
//!
//! Zeitabbildung wie `vx_core::resolve`: Ausgabebild k des Clips zeigt die Quelle bei
//! `sourceIn + k / fps × speed`. ffmpeg erledigt dabei VFR (fps-Filter), Drehung (autorotate)
//! und HDR → SDR (gleiche Tonemapping-Kette wie Thumbnails/Proxys).

use std::ffi::OsString;
use std::io::Read;
use std::path::Path;
use std::process::{Child, ChildStdout, Command, Stdio};
use vx_core::model::TimeMap;
use vx_core::model::{MediaAsset, MediaKind};
use vx_core::time::{FLICKS_PER_SECOND, Flicks, FrameRate};
use vx_core::timemap;
use vx_media::audio::{stereo_filter, tempo_filter};
use vx_media::thumbnail::is_hdr_transfer;
use vx_media::tools::{Tool, ToolError, locate};

const TONEMAP: &str = "zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,\
                       tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,";

fn secs(t: Flicks) -> String {
    format!("{:.6}", t.0 as f64 / FLICKS_PER_SECOND as f64)
}

pub(crate) fn hide_console(cmd: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    #[cfg(not(windows))]
    let _ = cmd;
}

/// Größe, in der die Quelle decodiert wird: angezeigte (gedrehte) Größe, höchstens doppelt so
/// groß wie die längere Sequenzkante (Reserve für Hineinzoomen), gerade Kantenlängen.
pub fn decode_size(asset: &MediaAsset, seq_w: u32, seq_h: u32) -> (u32, u32) {
    let v = asset.info.video.as_ref();
    let (w, h) = v.map_or((seq_w, seq_h), |v| {
        if v.rotation == 90 || v.rotation == 270 {
            (v.height, v.width)
        } else {
            (v.width, v.height)
        }
    });
    let limit = 2 * seq_w.max(seq_h);
    let scale = (limit as f64 / w.max(h) as f64).min(1.0);
    let even = |x: f64| (((x * scale) / 2.0).round() as u32 * 2).max(2);
    (even(w as f64), even(h as f64))
}

/// Liefert die Bilder eines Clips nacheinander als RGBA.
pub struct ClipFrames {
    child: Child,
    stdout: ChildStdout,
    pub width: u32,
    pub height: u32,
    /// Index des nächsten noch nicht gelesenen Bilds.
    next: u64,
    frame: Vec<u8>,
    has_frame: bool,
}

pub struct ClipSource<'a> {
    pub asset: &'a MediaAsset,
    pub source_in: Flicks,
    pub duration: Flicks,
    /// Zeitabbildung des Clips (konstantes Tempo oder Speed Ramp).
    pub time_map: &'a TimeMap,
    pub frames: u64,
    /// Ton: Tonhöhe beim Tempowechsel beibehalten (`rubberband`), sonst wie `playbackRate`.
    pub keep_pitch: bool,
}

impl ClipFrames {
    pub fn open(
        src: &ClipSource,
        rate: FrameRate,
        size: (u32, u32),
    ) -> Result<ClipFrames, ToolError> {
        let (w, h) = size;
        let r = rate.as_rational();
        let fps = format!("{}/{}", r.num(), r.den());
        let mut args: Vec<OsString> = ["-hide_banner", "-loglevel", "error", "-nostdin"]
            .map(OsString::from)
            .to_vec();
        let path = Path::new(&src.asset.path).as_os_str().to_owned();
        let tonemap = src
            .asset
            .info
            .video
            .as_ref()
            .is_some_and(|v| is_hdr_transfer(&v.color.transfer));
        let filter = if src.asset.kind == MediaKind::Image {
            args.extend(["-loop", "1", "-framerate", &fps].map(OsString::from));
            args.extend([OsString::from("-i"), path]);
            format!("scale={w}:{h}:flags=bicubic,format=rgba")
        } else {
            // -ss vor -i: schnell zum Keyframe, danach exakt bis zur gewünschten Stelle decodiert.
            args.extend([
                OsString::from("-ss"),
                secs(src.source_in).into(),
                OsString::from("-i"),
                path,
            ]);
            // Konstantes Tempo: Ausgabezeit = Quellzeit / Tempo, ffmpeg liefert direkt im Sequenztakt.
            // Speed Ramp: Quelle im eigenen Takt (`rate` = Quellrate) – der Export wählt je Ausgabebild
            // das Bild zur Quellzeit aus `resolve()` (exakt dieselbe Abbildung wie die Vorschau).
            let pts = match src.time_map {
                TimeMap::Curve { .. } | TimeMap::Freeze => "setpts=PTS-STARTPTS".to_owned(),
                TimeMap::Constant { speed } => format!("setpts=(PTS-STARTPTS)/{speed}"),
            };
            format!(
                "{}{pts},fps={fps},scale={w}:{h}:flags=bicubic,format=rgba",
                if tonemap { TONEMAP } else { "" },
            )
        };
        args.extend(["-map", "0:v:0", "-an", "-sn", "-vf", &filter].map(OsString::from));
        args.extend([OsString::from("-frames:v"), src.frames.to_string().into()]);
        args.extend(["-f", "rawvideo", "-pix_fmt", "rgba", "pipe:1"].map(OsString::from));

        let mut cmd = Command::new(locate(Tool::Ffmpeg)?);
        cmd.args(&args)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        hide_console(&mut cmd);
        let mut child = cmd.spawn().map_err(|source| ToolError::Spawn {
            tool: "ffmpeg",
            source,
        })?;
        let stdout = child.stdout.take().ok_or_else(|| ToolError::Failed {
            tool: "ffmpeg",
            code: None,
            stderr: "keine Ausgabe".into(),
        })?;
        Ok(ClipFrames {
            child,
            stdout,
            width: w,
            height: h,
            next: 0,
            frame: vec![0; (w * h * 4) as usize],
            has_frame: false,
        })
    }

    /// Bild `index` des Clips. Liest vorwärts; endet der Decoder früher (kurze Quelle),
    /// bleibt das letzte Bild stehen.
    pub fn frame(&mut self, index: u64) -> &[u8] {
        while self.next <= index {
            if self.stdout.read_exact(&mut self.frame).is_err() {
                // Quelle zu Ende → letztes Bild halten (bzw. schwarz, falls nie eines kam).
                self.next = u64::MAX;
                break;
            }
            self.has_frame = true;
            self.next += 1;
        }
        &self.frame
    }

    /// Zuletzt gelesenes Bild (RGBA).
    pub fn current(&self) -> &[u8] {
        &self.frame
    }

    pub fn had_frames(&self) -> bool {
        self.has_frame
    }
}

impl Drop for ClipFrames {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

/// Ton eines Clips als 48-kHz-Stereo-f32 (verschachtelt), Tempo wie in der Vorschau (gleicher Filter,
/// `vx_media::audio::tempo_filter`). Länge genau `duration`.
pub fn decode_clip_audio(src: &ClipSource) -> Result<Vec<f32>, ToolError> {
    let want = ((src.duration.0 as f64 / FLICKS_PER_SECOND as f64) * 48_000.0).round() as usize * 2;
    // Standbild: still (ein eingefrorenes Bild hat keinen Ton).
    if matches!(src.time_map, TimeMap::Freeze) {
        return Ok(vec![0.0; want]);
    }
    let mut args: Vec<OsString> = ["-hide_banner", "-loglevel", "error", "-nostdin", "-ss"]
        .map(OsString::from)
        .to_vec();
    args.push(secs(src.source_in).into());
    args.push("-i".into());
    args.push(Path::new(&src.asset.path).as_os_str().to_owned());
    let channels = src.asset.info.audio.as_ref().map_or(2, |a| a.channels);
    let mut chain: Vec<String> = stereo_filter(channels)
        .map(str::to_owned)
        .into_iter()
        .collect();
    chain.push("aresample=48000".into());
    match src.time_map {
        // Speed Ramp: Tempo läuft mit der Kurve, Tonhöhe bleibt (rubberband mit Befehlen in Quellzeit).
        TimeMap::Curve { .. } => {
            let cmds = timemap::tempo_commands(src.time_map, src.duration, 400);
            let list: Vec<String> = cmds
                .iter()
                .map(|(t, v)| format!("{t:.3} rubberband tempo {v:.4}"))
                .collect();
            chain.push(format!("asendcmd=c='{}'", list.join(";")));
            chain.push("rubberband=tempo=1:pitchq=quality".into());
        }
        TimeMap::Constant { speed } => chain.extend(tempo_filter(*speed, src.keep_pitch)),
        TimeMap::Freeze => {}
    }
    let filter = chain.join(",");
    args.extend(
        [
            "-map", "0:a:0", "-vn", "-af", &filter, "-ac", "2", "-f", "f32le", "pipe:1",
        ]
        .map(OsString::from),
    );

    let mut cmd = Command::new(locate(Tool::Ffmpeg)?);
    cmd.args(&args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    hide_console(&mut cmd);
    let mut child = cmd.spawn().map_err(|source| ToolError::Spawn {
        tool: "ffmpeg",
        source,
    })?;
    let mut bytes = Vec::with_capacity(want * 4);
    if let Some(mut out) = child.stdout.take() {
        // Nur so viel lesen wie gebraucht, dann ffmpeg beenden.
        let _ = out.by_ref().take((want * 4) as u64).read_to_end(&mut bytes);
    }
    let _ = child.kill();
    let _ = child.wait();
    let mut samples: Vec<f32> = bytes
        .as_chunks::<4>()
        .0
        .iter()
        .map(|b| f32::from_le_bytes(*b))
        .collect();
    samples.resize(want, 0.0); // kürzere Quelle → Stille
    Ok(samples)
}

#[cfg(test)]
mod tests {
    use super::*;
    use vx_core::model::{ColorInfo, ColorRange, Fingerprint, MediaInfo, VideoInfo};

    fn asset(w: u32, h: u32, rotation: u16) -> MediaAsset {
        MediaAsset {
            id: "m".into(),
            kind: MediaKind::Video,
            name: "x".into(),
            path: "x".into(),
            relative_path: None,
            fingerprint: Fingerprint {
                size: 0,
                mtime: String::new(),
                partial_hash: String::new(),
            },
            info: MediaInfo {
                duration: Flicks::ZERO,
                video: Some(VideoInfo {
                    width: w,
                    height: h,
                    rotation,
                    frame_rate: FrameRate::FPS_30,
                    vfr: false,
                    codec: "h264".into(),
                    bit_depth: 8,
                    color: ColorInfo {
                        primaries: "bt709".into(),
                        transfer: "bt709".into(),
                        matrix: "bt709".into(),
                        range: ColorRange::Limited,
                    },
                }),
                audio: None,
            },
        }
    }

    #[test]
    fn decode_size_rotates_and_limits() {
        assert_eq!(
            decode_size(&asset(1920, 1080, 90), 1080, 1920),
            (1080, 1920)
        );
        // 8K wird auf das Doppelte der längeren Sequenzkante begrenzt.
        assert_eq!(decode_size(&asset(7680, 4320, 0), 1920, 1080), (3840, 2160));
        // Kleine Quellen werden nicht vergrößert.
        assert_eq!(decode_size(&asset(640, 360, 0), 1080, 1920), (640, 360));
    }
}
