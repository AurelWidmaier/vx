//! Titelbild (Cover): EIN Weg für Projektkachel, Cover-Feld der Timeline und Export.
//!
//! - Bild aus dem Video: das Sequenzbild zur Cover-Zeit, gerendert wie der Export (alle Effekte,
//!   Masken, Animationen) – je Ebene wird nur das eine Quellbild decodiert.
//! - Eigenes Bild: ins Sequenzformat eingepasst („contain“, Rand in Hintergrundfarbe).
//!
//! Im Export wird das JPEG als Titelbild (`attached_pic`) in die MP4 gelegt; Player und
//! Dateimanager zeigen es als Vorschaubild.

use crate::decode::{ClipFrames, ClipSource, decode_size, deep_source};
use crate::export::{ExportError, Resources};
use crate::renderer::{LayerImage, OutputDepth, Renderer};
use std::ffi::OsString;
use std::path::Path;
use vx_core::model::{Clip, Cover, MediaKind, ProjectFile, TimeMap};
use vx_core::resolve::resolve;
use vx_core::time::{Flicks, Rounding};
use vx_media::tools::{Tool, run};

/// Sequenzbild zur Zeit `t` (auf das Bildraster gerastet) als RGBA 8 bit in Sequenzgröße.
pub fn render_frame(
    project: &ProjectFile,
    t: Flicks,
    resources: &Resources,
) -> Result<Vec<u8>, ExportError> {
    let seq = &project.sequences[&project.root_sequence_id];
    let rate = seq.format.frame_rate;
    let (w, h) = (seq.format.width, seq.format.height);
    let t = rate.frame_to_flicks(rate.flicks_to_frame(t, Rounding::Floor).max(0));
    let mut renderer = Renderer::new(w, h, OutputDepth::Eight)?;
    renderer.set_lut_dir(resources.lut_dir.clone());
    let Some(mut graph) = resolve(project, &seq.id, t) else {
        return Ok(renderer.render(seq.format.background, &[], &[])?);
    };
    // Ein Standbild: „Mischen“ (Zeitlupe) braucht kein Nachbarbild.
    for l in &mut graph.layers {
        l.blend = None;
    }
    let constant = TimeMap::Constant { speed: 1.0 };
    let mut texts = crate::text::TextCache::with_dirs(
        resources.font_dir.clone(),
        resources.sticker_dir.clone(),
    );
    texts.set_canvas(seq.format.width, seq.format.height);
    texts.prepare(&graph.layers);
    let mut decoded = Vec::new();
    for layer in graph
        .layers
        .iter()
        .filter(|l| !crate::text::TextCache::is_raster(l))
    {
        let Some(asset) = project.media.get(&layer.media_id) else {
            continue;
        };
        // Genau das eine Quellbild der Ebene (Tempo, Kurve, Umkehren hat `resolve()` schon
        // in `source_time` gerechnet).
        let src = ClipSource {
            asset,
            source_in: if asset.kind == MediaKind::Image {
                Flicks::ZERO
            } else {
                layer.source_time
            },
            duration: rate.frame_to_flicks(1),
            time_map: &constant,
            frames: 1,
            keep_pitch: false,
            reversed: false,
        };
        let size = decode_size(asset, w, h);
        let mut frames = ClipFrames::open(&src, rate, size)?;
        frames.frame(0);
        decoded.push((layer, frames, size, deep_source(asset)));
    }
    // In der Reihenfolge der Ebenen: Text und decodierte Bilder gemischt.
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
            let (_, f, size, deep) = decoded
                .iter()
                .find(|(l, f, _, _)| l.clip_id == layer.clip_id && f.had_frames())?;
            Some(LayerImage {
                layer,
                rgba: f.current(),
                next: None,
                width: size.0,
                height: size.1,
                deep: *deep,
            })
        })
        .collect();
    Ok(renderer.render_full(
        graph.background,
        &images,
        &graph.adjustments,
        &graph.transitions,
        &crate::text::backdrops(&texts, &images),
    )?)
}

/// Länge der Sequenz (Ende des letzten Clips).
fn sequence_length(project: &ProjectFile) -> Flicks {
    project.sequences[&project.root_sequence_id]
        .tracks
        .iter()
        .flat_map(|t| t.clips.iter())
        .map(|c: &Clip| c.base().start + c.base().duration)
        .max()
        .unwrap_or(Flicks::ZERO)
}

fn hex(c: f64) -> String {
    format!("{:02x}", (c.clamp(0.0, 1.0) * 255.0).round() as u8)
}

/// Cover der Sequenz als JPEG schreiben. `false`, wenn die Sequenz kein Cover hat.
pub fn write_cover_jpeg(
    project: &ProjectFile,
    out: &Path,
    resources: &Resources,
) -> Result<bool, ExportError> {
    let seq = &project.sequences[&project.root_sequence_id];
    let (w, h) = (seq.format.width, seq.format.height);
    let tmp = out.with_extension("tmp.jpg");
    let mut args: Vec<OsString> = ["-hide_banner", "-loglevel", "error", "-y"]
        .map(OsString::from)
        .to_vec();
    let raw = out.with_extension("tmp.rgba");
    match &seq.cover {
        None => return Ok(false),
        Some(Cover::Frame { t }) => {
            // Nach dem letzten Bild gibt es nichts zu zeigen: letztes Bild nehmen.
            let last = sequence_length(project) - seq.format.frame_rate.frame_to_flicks(1);
            let t = (*t).min(last.max(Flicks::ZERO));
            std::fs::write(&raw, render_frame(project, t, resources)?)?;
            args.extend(["-f", "rawvideo", "-pix_fmt", "rgba", "-s"].map(OsString::from));
            args.push(format!("{w}x{h}").into());
            args.push("-i".into());
            args.push(raw.as_os_str().to_owned());
        }
        Some(Cover::Image { media_id }) => {
            let Some(asset) = project.media.get(media_id) else {
                return Ok(false);
            };
            let [r, g, b, _] = seq.format.background;
            args.push("-i".into());
            args.push(Path::new(&asset.path).as_os_str().to_owned());
            args.push("-vf".into());
            args.push(
                format!(
                    "scale={w}:{h}:force_original_aspect_ratio=decrease,\
                     pad={w}:{h}:(ow-iw)/2:(oh-ih)/2:color=0x{}{}{}",
                    hex(r),
                    hex(g),
                    hex(b)
                )
                .into(),
            );
        }
    }
    args.extend(["-frames:v", "1", "-q:v", "2", "-f", "image2"].map(OsString::from));
    args.push(tmp.as_os_str().to_owned());
    let refs: Vec<&std::ffi::OsStr> = args.iter().map(OsString::as_os_str).collect();
    let result = run(Tool::Ffmpeg, &refs);
    let _ = std::fs::remove_file(&raw);
    match result {
        Ok(_) => {
            std::fs::rename(&tmp, out)?;
            Ok(true)
        }
        Err(e) => {
            let _ = std::fs::remove_file(&tmp);
            Err(e.into())
        }
    }
}

/// Standbild der Sequenz zur Zeit `t` als PNG (verlustfrei, 8 bit) – gleiche Rechnung wie Export.
pub fn write_still_png(
    project: &ProjectFile,
    t: Flicks,
    out: &Path,
    resources: &Resources,
) -> Result<(), ExportError> {
    write_still(project, t, out, resources, "png", &[])
}

/// Verkleinertes Sequenzbild als JPEG (`width` Pixel breit) – z. B. damit Claude das Ergebnis sieht.
pub fn write_preview_jpeg(
    project: &ProjectFile,
    t: Flicks,
    out: &Path,
    resources: &Resources,
    width: u32,
) -> Result<(), ExportError> {
    let scale = format!("scale={width}:-2:flags=bicubic");
    write_still(
        project,
        t,
        out,
        resources,
        "jpg",
        &["-vf", &scale, "-q:v", "3"],
    )
}

fn write_still(
    project: &ProjectFile,
    t: Flicks,
    out: &Path,
    resources: &Resources,
    ext: &str,
    encode: &[&str],
) -> Result<(), ExportError> {
    let seq = &project.sequences[&project.root_sequence_id];
    let (w, h) = (seq.format.width, seq.format.height);
    let raw = out.with_extension("vx-still.tmp.rgba");
    let tmp = out.with_extension(format!("vx-still.tmp.{ext}"));
    std::fs::write(&raw, render_frame(project, t, resources)?)?;
    let mut args: Vec<OsString> = [
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgba",
        "-s",
    ]
    .map(OsString::from)
    .to_vec();
    args.push(format!("{w}x{h}").into());
    args.push("-i".into());
    args.push(raw.as_os_str().to_owned());
    args.extend(encode.iter().map(OsString::from));
    // Deckend speichern: der Hintergrund ist Teil des Bilds (JPEG: Standard-YUV des Encoders).
    let pix = if ext == "png" { "rgb24" } else { "yuvj420p" };
    args.extend(["-frames:v", "1", "-pix_fmt", pix, "-f", "image2"].map(OsString::from));
    args.push(tmp.as_os_str().to_owned());
    let refs: Vec<&std::ffi::OsStr> = args.iter().map(OsString::as_os_str).collect();
    let result = run(Tool::Ffmpeg, &refs);
    let _ = std::fs::remove_file(&raw);
    match result {
        Ok(_) => Ok(std::fs::rename(&tmp, out)?),
        Err(e) => {
            let _ = std::fs::remove_file(&tmp);
            Err(e.into())
        }
    }
}

/// Cover als Titelbild in die MP4 legen (ohne neu zu kodieren): `video` + `cover` → `out`.
pub fn embed_cover(video: &Path, cover: &Path, out: &Path) -> Result<(), ExportError> {
    let mut args: Vec<OsString> = ["-hide_banner", "-loglevel", "error", "-y", "-i"]
        .map(OsString::from)
        .to_vec();
    args.push(video.as_os_str().to_owned());
    args.push("-i".into());
    args.push(cover.as_os_str().to_owned());
    args.extend(
        [
            "-map",
            "0",
            "-map",
            "1",
            "-c",
            "copy",
            "-disposition:v:1",
            "attached_pic",
            "-movflags",
            "+faststart",
            "-f",
            "mp4",
        ]
        .map(OsString::from),
    );
    args.push(out.as_os_str().to_owned());
    let refs: Vec<&std::ffi::OsStr> = args.iter().map(OsString::as_os_str).collect();
    run(Tool::Ffmpeg, &refs)?;
    Ok(())
}
