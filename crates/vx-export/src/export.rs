//! Ablauf eines Exports: Ton mischen → Bild für Bild auflösen, decodieren, auf der GPU
//! zusammensetzen → an den Encoder (ffmpeg) schreiben → atomar umbenennen.

use crate::decode::{
    ClipFrames, ClipSource, ReversedFrames, decode_clip_audio, decode_size, hide_console,
};
use crate::renderer::{LayerImage, OutputDepth, RenderError, Renderer};
use serde::Deserialize;
use std::collections::HashMap;
use std::ffi::OsString;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use thiserror::Error;
use vx_core::model::{Clip, MediaClip, ProjectFile, TimeMap, TrackKind};
use vx_core::resolve::resolve;
use vx_core::time::{FLICKS_PER_SECOND, Flicks, Rounding, flicks_to_sample};
use vx_media::proxy::h264_encoder;
use vx_media::tools::{Tool, ToolError, locate};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Quality {
    /// Für die Weiterverarbeitung / Archiv.
    High,
    /// Gut für Social Media.
    Standard,
    /// Kleine Datei (Vorschau, Messenger).
    Small,
}

#[derive(Debug, Error)]
pub enum ExportError {
    #[error(transparent)]
    Tool(#[from] ToolError),
    #[error(transparent)]
    Render(#[from] RenderError),
    #[error("Datei-Fehler: {0}")]
    Io(#[from] std::io::Error),
    #[error("Die Timeline ist leer – es gibt nichts zu exportieren")]
    Empty,
    #[error("Export abgebrochen")]
    Cancelled,
    #[error("Encoder-Fehler: {0}")]
    Encoder(String),
}

const SAMPLE_RATE: u32 = 48_000;

/// Ton aller hörbaren Clips gemischt (48 kHz Stereo, verschachtelt, Länge = Sequenzdauer).
pub fn mix_audio(
    project: &ProjectFile,
    seq_id: &str,
    length: Flicks,
) -> Result<Vec<f32>, ExportError> {
    let seq = &project.sequences[seq_id];
    let frames = flicks_to_sample(length, SAMPLE_RATE, Rounding::Ceil) as usize;
    let mut mix = vec![0f32; frames * 2];
    for track in seq.tracks.iter().filter(|t| t.kind == TrackKind::Audio) {
        for clip in &track.clips {
            let Clip::Media(m) = clip else { continue };
            if !m.base.enabled || vx_core::resolve::audio_muted(seq, track, m) {
                continue;
            }
            let Some(asset) = project.media.get(&m.media_id) else {
                continue;
            };
            if asset.info.audio.is_none() {
                continue;
            }
            let src = ClipSource {
                asset,
                source_in: m.source_in,
                duration: m.base.duration,
                time_map: &m.time_map,
                frames: 0,
                keep_pitch: vx_core::audio::keep_pitch(m),
                reversed: m.reversed,
            };
            let samples = decode_clip_audio(&src)?;
            // Pegel (Lautstärke-Keyframes, Blenden) nach derselben Regel wie die Wiedergabe.
            let gain_at = |sample: usize| {
                let local =
                    Flicks((sample as f64 / SAMPLE_RATE as f64 * FLICKS_PER_SECOND as f64) as i64);
                vx_core::audio::clip_gain(m, local) as f32
            };
            let offset =
                flicks_to_sample(m.base.start, SAMPLE_RATE, Rounding::Nearest).max(0) as usize;
            // Lautstärke in 10-ms-Blöcken auswerten (genug für Keyframe-Verläufe, schnell).
            const BLOCK: usize = 480;
            for (block, chunk) in samples.chunks(BLOCK * 2).enumerate() {
                let g = gain_at(block * BLOCK);
                let start = (offset + block * BLOCK) * 2;
                for (i, s) in chunk.iter().enumerate() {
                    if let Some(out) = mix.get_mut(start + i) {
                        *out += s * g;
                    }
                }
            }
        }
    }
    Ok(mix)
}

/// Bildquelle eines Clips im Export: vorwärts (ein ffmpeg-Lauf) oder umgekehrt (blockweise).
enum Decoder {
    Forward(ClipFrames),
    // geboxt: hält eine Kopie des Mediums (deutlich größer als der Vorwärts-Decoder)
    Reversed(Box<ReversedFrames>),
}

impl Decoder {
    fn frame(&mut self, index: u64) -> Result<(), ExportError> {
        match self {
            Decoder::Forward(d) => {
                d.frame(index);
                Ok(())
            }
            Decoder::Reversed(d) => d.frame(index).map_err(ExportError::from),
        }
    }

    /// Bild i − 1 (nur vorwärts; für „Mischen“).
    fn previous(&self) -> Option<&[u8]> {
        match self {
            Decoder::Forward(d) => Some(d.previous()),
            Decoder::Reversed(_) => None,
        }
    }

    fn current(&self) -> &[u8] {
        match self {
            Decoder::Forward(d) => d.current(),
            Decoder::Reversed(d) => d.current(),
        }
    }

    fn had_frames(&self) -> bool {
        match self {
            Decoder::Forward(d) => d.had_frames(),
            Decoder::Reversed(d) => d.had_frames(),
        }
    }

    fn deep(&self) -> bool {
        match self {
            Decoder::Forward(d) => d.deep,
            Decoder::Reversed(d) => d.deep(),
        }
    }

    fn size(&self) -> (u32, u32) {
        match self {
            Decoder::Forward(d) => (d.width, d.height),
            Decoder::Reversed(d) => (d.width, d.height),
        }
    }
}

/// Schreibt Stereo-f32 als WAV (IEEE Float). Auch für den Vorschau-Ton von Speed Ramps.
pub fn write_wav(path: &Path, samples: &[f32]) -> std::io::Result<()> {
    let data_len = (samples.len() * 4) as u32;
    let mut out = Vec::with_capacity(44 + data_len as usize);
    out.extend(b"RIFF");
    out.extend((36 + data_len).to_le_bytes());
    out.extend(b"WAVEfmt ");
    out.extend(16u32.to_le_bytes());
    out.extend(3u16.to_le_bytes()); // IEEE Float
    out.extend(2u16.to_le_bytes());
    out.extend(SAMPLE_RATE.to_le_bytes());
    out.extend((SAMPLE_RATE * 8).to_le_bytes());
    out.extend(8u16.to_le_bytes());
    out.extend(32u16.to_le_bytes());
    out.extend(b"data");
    out.extend(data_len.to_le_bytes());
    for s in samples {
        // Übersteuerung hart begrenzen statt umklappen zu lassen.
        out.extend(s.clamp(-1.0, 1.0).to_le_bytes());
    }
    std::fs::write(path, out)
}

fn encoder_args(encoder: &str, quality: Quality, fps: &str) -> Vec<String> {
    let (qsv, crf) = match quality {
        Quality::High => ("18", "17"),
        Quality::Standard => ("22", "20"),
        Quality::Small => ("28", "26"),
    };
    let mut a: Vec<String> = if encoder == "h264_qsv" {
        [
            "-c:v",
            "h264_qsv",
            "-preset",
            "slower",
            "-global_quality",
            qsv,
        ]
        .map(String::from)
        .to_vec()
    } else {
        ["-c:v", "libx264", "-preset", "medium", "-crf", crf]
            .map(String::from)
            .to_vec()
    };
    // Keyframe alle 2 s: gut für Plattformen und Spulen im fertigen Video.
    a.extend(["-g".into(), format!("({fps})*2")]);
    a
}

/// Exportiert die Hauptsequenz nach `out` (MP4, H.264 + AAC).
/// Dateien der App-Bibliothek, die Effekte brauchen (LUTs).
#[derive(Debug, Clone, Default)]
pub struct Resources {
    /// Ordner mit `<kennung>.cube`.
    pub lut_dir: Option<std::path::PathBuf>,
    /// Schriftordner mit `<schrift>/*.ttf` (Fontsource-Kennung).
    pub font_dir: Option<std::path::PathBuf>,
    /// Sticker-Ordner mit `<kennung>.svg`.
    pub sticker_dir: Option<std::path::PathBuf>,
}

pub fn export_project(
    project: &ProjectFile,
    out: &Path,
    quality: Quality,
    cancel: &AtomicBool,
    progress: impl FnMut(f32),
) -> Result<(), ExportError> {
    export_project_with(
        project,
        out,
        quality,
        cancel,
        progress,
        &Resources::default(),
    )
}

/// Export mit Bibliotheksdateien (LUTs) – so ruft die App ihn auf.
pub fn export_project_with(
    project: &ProjectFile,
    out: &Path,
    quality: Quality,
    cancel: &AtomicBool,
    mut progress: impl FnMut(f32),
    resources: &Resources,
) -> Result<(), ExportError> {
    let seq = &project.sequences[&project.root_sequence_id];
    let rate = seq.format.frame_rate;
    let (w, h) = (seq.format.width, seq.format.height);
    let length = seq
        .tracks
        .iter()
        .flat_map(|t| t.clips.iter())
        .map(|c| c.base().start + c.base().duration)
        .max()
        .unwrap_or(Flicks::ZERO);
    let total = rate.flicks_to_frame(length, Rounding::Ceil).max(0) as u64;
    if total == 0 {
        return Err(ExportError::Empty);
    }

    let tmp_video = out.with_extension("vx-export.tmp.mp4");
    let tmp_audio = out.with_extension("vx-export.tmp.wav");
    let cleanup = || {
        let _ = std::fs::remove_file(&tmp_video);
        let _ = std::fs::remove_file(&tmp_audio);
    };

    let result = (|| -> Result<(), ExportError> {
        // 1. Ton (Länge = exakt die Bilddauer).
        let mix = mix_audio(project, &seq.id, rate.frame_to_flicks(total as i64))?;
        write_wav(&tmp_audio, &mix)?;
        progress(0.05);
        if cancel.load(Ordering::Relaxed) {
            return Err(ExportError::Cancelled);
        }

        // 2. Encoder starten: liest RGBA-Bilder von stdin, Ton aus der WAV.
        let r = rate.as_rational();
        let fps = format!("{}/{}", r.num(), r.den());
        let encoder = h264_encoder();
        let pix = if encoder == "h264_qsv" {
            "nv12"
        } else {
            "yuv420p"
        };
        let mut args: Vec<OsString> = vec![];
        for a in [
            "-hide_banner",
            "-loglevel",
            "error",
            "-y",
            "-f",
            "rawvideo",
            "-pix_fmt",
            OutputDepth::Eight.pix_fmt(),
            "-s",
        ] {
            args.push(a.into());
        }
        args.push(format!("{w}x{h}").into());
        args.extend([
            "-framerate".into(),
            OsString::from(&fps),
            "-i".into(),
            "pipe:0".into(),
            "-i".into(),
        ]);
        args.push(tmp_audio.as_os_str().to_owned());
        let vf = format!("scale=out_color_matrix=bt709:out_range=tv,format={pix}");
        for a in ["-map", "0:v:0", "-map", "1:a:0", "-vf", &vf] {
            args.push(a.into());
        }
        args.extend(
            encoder_args(encoder, quality, &fps)
                .into_iter()
                .map(OsString::from),
        );
        for a in [
            "-c:a",
            "aac",
            "-b:a",
            "192k",
            "-colorspace",
            "bt709",
            "-color_primaries",
            "bt709",
            "-color_trc",
            "bt709",
            "-color_range",
            "tv",
            "-movflags",
            "+faststart",
            "-f",
            "mp4",
        ] {
            args.push(a.into());
        }
        args.push(tmp_video.as_os_str().to_owned());

        let mut cmd = Command::new(locate(Tool::Ffmpeg)?);
        cmd.args(&args)
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::piped());
        hide_console(&mut cmd);
        let mut child = cmd.spawn().map_err(|source| ToolError::Spawn {
            tool: "ffmpeg",
            source,
        })?;
        let mut stdin = child
            .stdin
            .take()
            .ok_or_else(|| ExportError::Encoder("kein stdin".into()))?;
        let mut stderr = child.stderr.take();
        let err_reader = std::thread::spawn(move || {
            let mut s = String::new();
            if let Some(e) = stderr.as_mut() {
                let _ = e.read_to_string(&mut s);
            }
            s
        });

        // 3. Bilder.
        // Ausgabe-Codec 8 bit (H.264): gedithert aus dem Float16-Arbeitsraum.
        let mut renderer = Renderer::new(w, h, OutputDepth::Eight)?;
        renderer.set_lut_dir(resources.lut_dir.clone());
        let mut decoders: HashMap<String, Decoder> = HashMap::new();
        let clips: HashMap<&str, &MediaClip> = seq
            .tracks
            .iter()
            .flat_map(|t| t.clips.iter())
            .filter_map(|c| match c {
                Clip::Media(m) => Some((m.base.id.as_str(), m)),
                _ => None,
            })
            .collect();
        // Übergänge: Vor-/Nachlauf je Clip (Quelle über die Schnittkante hinaus), damit der
        // Decoder früher startet bzw. länger läuft – sonst stünde im Übergang ein Standbild.
        let mut handles: HashMap<&str, (Flicks, Flicks)> = HashMap::new();
        for track in seq.tracks.iter().filter(|t| t.kind == TrackKind::Video) {
            for tr in &track.transitions {
                let Some(a) = clips.get(tr.from_clip_id.as_str()) else {
                    continue;
                };
                let cut = a.base.start + a.base.duration;
                let (w0, w1) = vx_core::resolve::transition_window(cut, tr.duration, tr.alignment);
                handles.entry(tr.from_clip_id.as_str()).or_default().1 =
                    (w1 - cut).max(Flicks::ZERO);
                handles.entry(tr.to_clip_id.as_str()).or_default().0 = (cut - w0).max(Flicks::ZERO);
            }
        }
        let mut texts = crate::text::TextCache::with_dirs(
            resources.font_dir.clone(),
            resources.sticker_dir.clone(),
        );
        texts.set_canvas(seq.format.width, seq.format.height);
        // Zeitpunkt (Sequenz), ab dem der Decoder eines Clips Bilder liefert.
        let mut origins: HashMap<String, Flicks> = HashMap::new();
        let frame_result = (|| -> Result<(), ExportError> {
            for f in 0..total {
                if cancel.load(Ordering::Relaxed) {
                    return Err(ExportError::Cancelled);
                }
                let t = rate.frame_to_flicks(f as i64);
                let Some(graph) = resolve(project, &seq.id, t) else {
                    break;
                };
                decoders.retain(|id, _| graph.layers.iter().any(|l| &l.clip_id == id));
                for layer in &graph.layers {
                    let Some(clip) = clips.get(layer.clip_id.as_str()) else {
                        continue;
                    };
                    let Some(asset) = project.media.get(&clip.media_id) else {
                        continue;
                    };
                    // Speed Ramp: Quelle im eigenen Takt decodieren, Bild über die Quellzeit wählen.
                    // Standbild: dasselbe – ein Bild an `source_in`, gehalten.
                    let reversed = clip.reversed && !matches!(clip.time_map, TimeMap::Freeze);
                    // Umgekehrt: ebenso (Blöcke rückwärts aus `ReversedFrames`).
                    let curve = reversed
                        || matches!(clip.time_map, TimeMap::Curve { .. } | TimeMap::Freeze);
                    let decode_rate = match &asset.info.video {
                        Some(v) if curve => v.frame_rate,
                        _ => rate,
                    };
                    if !decoders.contains_key(&layer.clip_id) {
                        // Vorlauf nur so weit, wie die Quelle reicht (Clip ab Quellanfang: keiner).
                        let (pre, post) = handles
                            .get(layer.clip_id.as_str())
                            .copied()
                            .unwrap_or_default();
                        let speed = match clip.time_map {
                            TimeMap::Constant { speed } if !curve => speed,
                            _ => 0.0,
                        };
                        let lead = if speed > 0.0 {
                            pre.min(Flicks((clip.source_in.0 as f64 / speed).floor() as i64))
                        } else {
                            Flicks::ZERO
                        };
                        let post = if speed > 0.0 { post } else { Flicks::ZERO };
                        origins.insert(layer.clip_id.clone(), clip.base.start - lead);
                        let frames = if curve {
                            let span =
                                vx_core::timemap::source_span(&clip.time_map, clip.base.duration);
                            decode_rate.flicks_to_frame(span, Rounding::Ceil) + 1
                        } else {
                            rate.flicks_to_frame(lead + clip.base.duration + post, Rounding::Ceil)
                        };
                        let src = ClipSource {
                            asset,
                            source_in: clip.source_in
                                - Flicks((lead.0 as f64 * speed).round() as i64),
                            duration: clip.base.duration,
                            time_map: &clip.time_map,
                            frames: frames.max(1) as u64,
                            keep_pitch: false, // Bild: kein Ton
                            reversed: false,
                        };
                        let size = decode_size(asset, w, h);
                        let dec = if reversed {
                            Decoder::Reversed(Box::new(ReversedFrames::new(
                                asset,
                                clip.source_in,
                                decode_rate,
                                size,
                            )))
                        } else {
                            Decoder::Forward(ClipFrames::open(&src, decode_rate, size)?)
                        };
                        decoders.insert(layer.clip_id.clone(), dec);
                    }
                    let index = if layer.blend.is_some() {
                        // Mischen: `source_time` liegt genau auf Bild i; Bild i + 1 lesen, i bleibt
                        // als Vorgänger stehen.
                        decode_rate
                            .flicks_to_frame(layer.source_time - clip.source_in, Rounding::Nearest)
                            + 1
                    } else if curve {
                        decode_rate
                            .flicks_to_frame(layer.source_time - clip.source_in, Rounding::Floor)
                    } else {
                        let origin = origins
                            .get(&layer.clip_id)
                            .copied()
                            .unwrap_or(clip.base.start);
                        rate.flicks_to_frame(t - origin, Rounding::Floor)
                    }
                    .max(0) as u64;
                    if let Some(d) = decoders.get_mut(&layer.clip_id) {
                        d.frame(index)?;
                    }
                }
                texts.prepare(&graph.layers);
                let images: Vec<LayerImage> = graph
                    .layers
                    .iter()
                    .filter_map(|layer| {
                        if crate::text::TextCache::is_raster(layer) {
                            let img = texts.image(layer)?;
                            return Some(LayerImage {
                                layer,
                                rgba: &img.rgba,
                                next: None,
                                width: img.width,
                                height: img.height,
                                deep: false,
                            });
                        }
                        let d = decoders.get(&layer.clip_id)?;
                        let previous = layer.blend.as_ref().and(d.previous());
                        d.had_frames().then(|| LayerImage {
                            layer,
                            // Mischen: Bild i (Vorgänger) und Bild i + 1 (aktuell)
                            rgba: previous.unwrap_or(d.current()),
                            next: previous.map(|_| d.current()),
                            width: d.size().0,
                            height: d.size().1,
                            deep: d.deep(),
                        })
                    })
                    .collect();
                let rgba = renderer.render_full(
                    graph.background,
                    &images,
                    &graph.adjustments,
                    &graph.transitions,
                    &crate::text::backdrops(&texts, &images),
                )?;
                stdin.write_all(&rgba).map_err(|e| {
                    ExportError::Encoder(format!("Encoder nimmt keine Daten an: {e}"))
                })?;
                progress(0.05 + 0.95 * (f + 1) as f32 / total as f32);
            }
            Ok(())
        })();
        drop(stdin); // Encoder: Ende der Bilder
        if frame_result.is_err() {
            let _ = child.kill();
        }
        let status = child.wait()?;
        let stderr = err_reader.join().unwrap_or_default();
        frame_result?;
        if !status.success() {
            return Err(ExportError::Encoder(stderr.trim().to_owned()));
        }
        Ok(())
    })();

    // Titelbild: gerendert wie ein Exportbild, ohne Neukodierung in die MP4 gelegt.
    let tmp_cover = out.with_extension("vx-export.cover.tmp.jpg");
    let tmp_with_cover = out.with_extension("vx-export.cover.tmp.mp4");
    let result = result.and_then(|()| {
        if crate::cover::write_cover_jpeg(project, &tmp_cover, resources)? {
            crate::cover::embed_cover(&tmp_video, &tmp_cover, &tmp_with_cover)?;
            std::fs::rename(&tmp_with_cover, &tmp_video)?;
        }
        Ok(())
    });
    let _ = std::fs::remove_file(&tmp_cover);
    let _ = std::fs::remove_file(&tmp_with_cover);
    match result {
        Ok(()) => {
            // Atomar ersetzen: ein vorhandenes Ziel wird erst überschrieben, wenn alles fertig ist.
            std::fs::rename(&tmp_video, out)?;
            let _ = std::fs::remove_file(&tmp_audio);
            progress(1.0);
            Ok(())
        }
        Err(e) => {
            cleanup();
            Err(e)
        }
    }
}

/// Ziel-Pfad mit `.mp4`-Endung (der Speichern-Dialog kann sie weglassen).
pub fn with_mp4_extension(path: &Path) -> PathBuf {
    match path.extension().and_then(|e| e.to_str()) {
        Some(e) if e.eq_ignore_ascii_case("mp4") => path.to_path_buf(),
        _ => path.with_extension("mp4"),
    }
}
