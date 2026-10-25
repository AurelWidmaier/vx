#![recursion_limit = "512"]
//! Ende-zu-Ende-Export mit echten Dateien (übersprungen ohne ffmpeg oder GPU).

use std::path::Path;
use std::process::Command;
use std::sync::atomic::AtomicBool;
use vx_core::model::ProjectFile;
use vx_export::{Quality, export_project};
use vx_media::probe;
use vx_media::tools::{Tool, locate};

fn ffmpeg(dir: &Path, args: &str) {
    let ok = Command::new(locate(Tool::Ffmpeg).unwrap())
        .current_dir(dir)
        .args(["-hide_banner", "-loglevel", "error", "-y"])
        .args(args.split_whitespace())
        .status()
        .unwrap()
        .success();
    assert!(ok, "ffmpeg {args}");
}

/// Mittelwert-Farbe eines kleinen Bereichs von Bild `t` (Sekunden) einer Videodatei.
fn pixel(video: &Path, t: f64, x: u32, y: u32) -> [u8; 3] {
    let out = Command::new(locate(Tool::Ffmpeg).unwrap())
        .args([
            "-hide_banner",
            "-loglevel",
            "error",
            "-ss",
            &format!("{t}"),
            "-i",
        ])
        .arg(video)
        .args([
            "-frames:v",
            "1",
            "-vf",
            &format!("crop=8:8:{x}:{y},scale=1:1:flags=area"),
            "-f",
            "rawvideo",
            "-pix_fmt",
            "rgb24",
            "-",
        ])
        .output()
        .unwrap();
    [out.stdout[0], out.stdout[1], out.stdout[2]]
}

fn near(a: [u8; 3], b: [u8; 3]) -> bool {
    a.iter()
        .zip(b)
        .all(|(x, y)| (*x as i32 - y as i32).abs() <= 24)
}

#[test]
fn exports_video_image_and_audio() {
    if locate(Tool::Ffmpeg).is_err()
        || vx_export::renderer::Renderer::new(16, 16, vx_export::renderer::OutputDepth::Eight)
            .is_err()
    {
        eprintln!("ffmpeg oder GPU fehlt – übersprungen");
        return;
    }
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    ffmpeg(
        d,
        "-f lavfi -i color=c=red:s=1920x1080:r=30 -f lavfi -i sine=frequency=440:sample_rate=48000 -t 2 -c:v libx264 -pix_fmt yuv420p -c:a aac -shortest red.mp4",
    );
    ffmpeg(
        d,
        "-f lavfi -i color=c=blue:s=1080x1920 -frames:v 1 blue.png",
    );
    let red = probe(&d.join("red.mp4")).unwrap();
    let blue = probe(&d.join("blue.png")).unwrap();

    let sec = 705_600_000i64;
    let media = |id: &str, kind: &str, path: &Path, info: &vx_media::ProbeResult| {
        serde_json::json!({
            "id": id, "kind": kind, "name": id, "path": path.to_string_lossy(),
            "fingerprint": { "size": 1, "mtime": "", "partialHash": id },
            "info": serde_json::to_value(&info.info).unwrap()
        })
    };
    let effects_v = |n: u32| {
        serde_json::json!([
            { "id": format!("e{n}a"), "effectId": "core.transform", "effectVersion": 1, "enabled": true,
              "params": { "position": { "value": [0, 0] }, "scale": { "value": 1 }, "rotation": { "value": 0 } } },
            { "id": format!("e{n}b"), "effectId": "core.opacity", "effectVersion": 1, "enabled": true, "params": { "opacity": { "value": 1 } } }
        ])
    };
    let project = serde_json::json!({
        "format": "vx-project", "schemaVersion": 2, "id": "p", "name": "Test",
        "createdAt": "", "modifiedAt": "",
        "media": { "m_red": media("m_red", "video", &d.join("red.mp4"), &red), "m_blue": media("m_blue", "image", &d.join("blue.png"), &blue) },
        "rootSequenceId": "s",
        "sequences": { "s": {
            "id": "s", "name": "S",
            "format": { "width": 1080, "height": 1920, "frameRate": { "num": 30, "den": 1 }, "sampleRate": 48000, "background": [0, 0, 0, 1] },
            "markers": [],
            "tracks": [
                { "id": "v1", "kind": "video", "name": "Video 1", "muted": false, "locked": false, "hidden": false, "transitions": [], "effects": [],
                  "clips": [
                    { "type": "media", "id": "c1", "mediaId": "m_red", "stream": "video", "start": 0, "duration": 2 * sec, "sourceIn": 0, "enabled": true, "linkGroup": "l1", "timeMap": { "kind": "constant", "speed": 1 }, "effects": effects_v(1) },
                    { "type": "media", "id": "c2", "mediaId": "m_blue", "stream": "video", "start": 2 * sec, "duration": sec, "sourceIn": 0, "enabled": true, "timeMap": { "kind": "constant", "speed": 1 }, "effects": effects_v(2) }
                  ] },
                { "id": "a1", "kind": "audio", "name": "Audio 1", "muted": false, "locked": false, "hidden": false, "transitions": [], "effects": [],
                  "clips": [
                    { "type": "media", "id": "c3", "mediaId": "m_red", "stream": "audio", "start": 0, "duration": 2 * sec, "sourceIn": 0, "enabled": true, "linkGroup": "l1", "timeMap": { "kind": "constant", "speed": 1 },
                      "effects": [{ "id": "e3", "effectId": "core.volume", "effectVersion": 1, "enabled": true, "params": { "gainDb": { "value": 0 } } }] }
                  ] }
            ]
        } }
    });
    // Schema 2 von Hand geschrieben: Laden über die Migration (prüft sie gleich mit).
    let mut project: ProjectFile = vx_core::migrate::migrate_to_current(project).unwrap();
    // Titelbild: Bild bei 2,5 s (blau) – muss als Cover in der MP4 landen.
    project.sequences.get_mut("s").unwrap().cover = Some(vx_core::model::Cover::Frame {
        t: vx_core::time::Flicks(5 * sec / 2),
    });
    vx_core::validate::validate(&project).unwrap();

    let out = d.join("export.mp4");
    let mut last = 0.0;
    let started = std::time::Instant::now();
    export_project(
        &project,
        &out,
        Quality::Standard,
        &AtomicBool::new(false),
        |p| last = p,
    )
    .unwrap();
    eprintln!("Export dauerte {:?}", started.elapsed());
    assert_eq!(last, 1.0);
    assert!(!d.join("export.vx-export.tmp.mp4").exists());

    let result = probe(&out).unwrap();
    let v = result.info.video.unwrap();
    assert_eq!((v.codec.as_str(), v.width, v.height), ("h264", 1080, 1920));
    assert_eq!(v.frame_rate, vx_core::time::FrameRate::FPS_30);
    assert_eq!(v.color.primaries, "bt709");
    let secs = result.info.duration.as_seconds_f64();
    assert!((2.95..3.1).contains(&secs), "Dauer {secs}");
    assert_eq!(result.info.audio.unwrap().codec, "aac");

    // Bild bei 1 s: rotes 16:9 in 9:16 → Mitte rot, oben schwarz. Bei 2,5 s: blau.
    assert!(
        near(pixel(&out, 1.0, 536, 956), [255, 0, 0]),
        "Mitte bei 1 s: {:?}",
        pixel(&out, 1.0, 536, 956)
    );
    assert!(
        near(pixel(&out, 1.0, 536, 100), [0, 0, 0]),
        "oben bei 1 s: {:?}",
        pixel(&out, 1.0, 536, 100)
    );
    assert!(
        near(pixel(&out, 2.5, 536, 956), [0, 0, 255]),
        "Mitte bei 2,5 s: {:?}",
        pixel(&out, 2.5, 536, 956)
    );
    // Cover: zweiter Videostrom als Titelbild, Inhalt = Bild bei 2,5 s (blau)
    let streams = Command::new(locate(Tool::Ffprobe).unwrap())
        .args([
            "-v",
            "error",
            "-show_entries",
            "stream=codec_name:stream_disposition=attached_pic",
            "-of",
            "csv=p=0",
        ])
        .arg(&out)
        .output()
        .unwrap();
    let streams = String::from_utf8_lossy(&streams.stdout).to_string();
    assert!(streams.contains("mjpeg,1"), "Ströme: {streams}");
    let cover = Command::new(locate(Tool::Ffmpeg).unwrap())
        .args(["-hide_banner", "-loglevel", "error", "-i"])
        .arg(&out)
        .args([
            "-map",
            "0:v:1",
            "-frames:v",
            "1",
            "-vf",
            "crop=8:8:536:956,scale=1:1:flags=area",
            "-f",
            "rawvideo",
            "-pix_fmt",
            "rgb24",
            "-",
        ])
        .output()
        .unwrap();
    let c = [cover.stdout[0], cover.stdout[1], cover.stdout[2]];
    assert!(near(c, [0, 0, 255]), "Cover-Mitte: {c:?}");

    // Standbild bei 1 s als PNG: Sequenzgröße, Mitte rot, oben schwarz (wie das Exportbild)
    let still = d.join("still.png");
    vx_export::cover::write_still_png(
        &project,
        vx_core::time::Flicks(sec),
        &still,
        &vx_export::Resources::default(),
    )
    .unwrap();
    let s = probe(&still).unwrap().info.video.unwrap();
    assert_eq!((s.width, s.height), (1080, 1920));
    assert!(near(pixel(&still, 0.0, 536, 956), [255, 0, 0]));
    assert!(near(pixel(&still, 0.0, 536, 100), [0, 0, 0]));
}

#[test]
fn cancel_removes_partial_files() {
    if locate(Tool::Ffmpeg).is_err()
        || vx_export::renderer::Renderer::new(16, 16, vx_export::renderer::OutputDepth::Eight)
            .is_err()
    {
        return;
    }
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    ffmpeg(
        d,
        "-f lavfi -i color=c=green:s=640x360:r=30 -t 3 -c:v libx264 green.mp4",
    );
    let info = probe(&d.join("green.mp4")).unwrap();
    let project: ProjectFile = vx_core::migrate::migrate_to_current(serde_json::json!({
        "format": "vx-project", "schemaVersion": 2, "id": "p", "name": "T", "createdAt": "", "modifiedAt": "",
        "media": { "m": { "id": "m", "kind": "video", "name": "g", "path": d.join("green.mp4").to_string_lossy(),
            "fingerprint": { "size": 1, "mtime": "", "partialHash": "g" }, "info": serde_json::to_value(&info.info).unwrap() } },
        "rootSequenceId": "s",
        "sequences": { "s": { "id": "s", "name": "S",
            "format": { "width": 640, "height": 360, "frameRate": { "num": 30, "den": 1 }, "sampleRate": 48000, "background": [0, 0, 0, 1] },
            "markers": [],
            "tracks": [{ "id": "v", "kind": "video", "name": "V", "muted": false, "locked": false, "hidden": false, "transitions": [], "effects": [],
                "clips": [{ "type": "media", "id": "c", "mediaId": "m", "stream": "video", "start": 0, "duration": 2_116_800_000i64, "sourceIn": 0, "enabled": true, "timeMap": { "kind": "constant", "speed": 1 }, "effects": [] }] }] } }
    }))
    .unwrap();
    let out = d.join("x.mp4");
    let r = export_project(
        &project,
        &out,
        Quality::Small,
        &AtomicBool::new(true),
        |_| {},
    );
    assert!(matches!(r, Err(vx_export::ExportError::Cancelled)));
    let leftovers: Vec<_> = std::fs::read_dir(d)
        .unwrap()
        .filter_map(|e| e.ok())
        .map(|e| e.file_name())
        .collect();
    assert!(
        !out.exists()
            && leftovers
                .iter()
                .all(|n| !n.to_string_lossy().contains("vx-export")),
        "{leftovers:?}"
    );
}

#[test]
fn speed_ramp_exports_picture_and_sound_along_the_curve() {
    if locate(Tool::Ffmpeg).is_err()
        || vx_export::renderer::Renderer::new(16, 16, vx_export::renderer::OutputDepth::Eight)
            .is_err()
    {
        return;
    }
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    ffmpeg(
        d,
        "-f lavfi -i testsrc2=size=320x180:rate=30 -f lavfi -i sine=frequency=1000:sample_rate=48000 -t 4 -c:v libx264 -c:a aac -shortest av.mp4",
    );
    let info = probe(&d.join("av.mp4")).unwrap();
    // Tempo 1× → 3× über die ersten 2 s Quelle, danach 3×: 4 s Quelle dauern ln(3) + 2/3 ≈ 1,765 s,
    // auf ganze Bilder abgerundet 52 Bilder bei 30 fps.
    let frame = 705_600_000i64 / 30;
    let duration = 52 * frame;
    let ramp = serde_json::json!({ "kind": "curve", "keyframes": [
        { "t": 0, "v": 1.0, "interp": "linear" },
        { "t": 2 * 705_600_000i64, "v": 3.0, "interp": "linear" }
    ] });
    let clip = |id: &str, stream: &str| {
        serde_json::json!({
            "type": "media", "id": id, "mediaId": "m", "stream": stream, "start": 0, "duration": duration,
            "sourceIn": 0, "enabled": true, "linkGroup": "l", "timeMap": ramp, "effects": []
        })
    };
    let project: ProjectFile = vx_core::migrate::migrate_to_current(serde_json::json!({
        "format": "vx-project", "schemaVersion": 2, "id": "p", "name": "T", "createdAt": "", "modifiedAt": "",
        "media": { "m": { "id": "m", "kind": "video", "name": "av", "path": d.join("av.mp4").to_string_lossy(),
            "fingerprint": { "size": 1, "mtime": "", "partialHash": "av" }, "info": serde_json::to_value(&info.info).unwrap() } },
        "rootSequenceId": "s",
        "sequences": { "s": { "id": "s", "name": "S",
            "format": { "width": 320, "height": 180, "frameRate": { "num": 30, "den": 1 }, "sampleRate": 48000, "background": [0, 0, 0, 1] },
            "markers": [],
            "tracks": [
                { "id": "v", "kind": "video", "name": "V", "muted": false, "locked": false, "hidden": false, "transitions": [], "effects": [], "clips": [clip("cv", "video")] },
                { "id": "a", "kind": "audio", "name": "A", "muted": false, "locked": false, "hidden": false, "transitions": [], "effects": [], "clips": [clip("ca", "audio")] }
            ] } }
    }))
    .unwrap();
    let out = d.join("ramp.mp4");
    export_project(
        &project,
        &out,
        Quality::Small,
        &AtomicBool::new(false),
        |_| {},
    )
    .unwrap();
    let r = probe(&out).unwrap();
    let secs = r.info.duration.as_seconds_f64();
    assert!(
        (1.70..1.80).contains(&secs),
        "Länge {secs} s statt ≈ 1,73 s"
    );
    assert!(r.info.audio.is_some(), "Ton fehlt");
}

#[test]
fn freeze_frame_holds_one_picture() {
    if locate(Tool::Ffmpeg).is_err()
        || vx_export::renderer::Renderer::new(16, 16, vx_export::renderer::OutputDepth::Eight)
            .is_err()
    {
        return;
    }
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    // 1 s rot, dann 1 s blau
    ffmpeg(
        d,
        "-f lavfi -i color=c=red:s=320x180:r=30:d=1 -f lavfi -i color=c=blue:s=320x180:r=30:d=1 -filter_complex [0:v][1:v]concat=n=2:v=1[o] -map [o] -c:v libx264 -pix_fmt yuv420p rb.mp4",
    );
    let info = probe(&d.join("rb.mp4")).unwrap();
    let sec = 705_600_000i64;
    let clip = |id: &str,
                start: i64,
                duration: i64,
                source_in: i64,
                time_map: serde_json::Value| {
        serde_json::json!({
            "type": "media", "id": id, "mediaId": "m", "stream": "video", "start": start,
            "duration": duration, "sourceIn": source_in, "enabled": true, "timeMap": time_map, "effects": [], "markers": []
        })
    };
    let one = serde_json::json!({ "kind": "constant", "speed": 1 });
    // rot (0–1 s) · Standbild des blauen Bilds bei Quelle 1,5 s (1–3 s) · wieder rot (3–4 s)
    let clips = serde_json::json!([
        clip("c1", 0, sec, 0, one.clone()),
        clip(
            "c2",
            sec,
            2 * sec,
            3 * sec / 2,
            serde_json::json!({ "kind": "freeze" })
        ),
        clip("c3", 3 * sec, sec, 0, one)
    ]);
    let project: ProjectFile = vx_core::migrate::migrate_to_current(serde_json::json!({
        "format": "vx-project", "schemaVersion": 5, "id": "p", "name": "T", "createdAt": "", "modifiedAt": "",
        "media": { "m": { "id": "m", "kind": "video", "name": "rb", "path": d.join("rb.mp4").to_string_lossy(),
            "fingerprint": { "size": 1, "mtime": "", "partialHash": "rb" }, "info": serde_json::to_value(&info.info).unwrap() } },
        "rootSequenceId": "s",
        "sequences": { "s": { "id": "s", "name": "S",
            "format": { "width": 320, "height": 180, "frameRate": { "num": 30, "den": 1 }, "sampleRate": 48000, "background": [0, 0, 0, 1] },
            "markers": [],
            "tracks": [{ "id": "v", "kind": "video", "name": "V", "muted": false, "locked": false, "hidden": false, "transitions": [], "effects": [], "clips": clips }] } }
    }))
    .unwrap();
    vx_core::validate::validate(&project).unwrap();
    let out = d.join("freeze.mp4");
    export_project(
        &project,
        &out,
        Quality::Small,
        &AtomicBool::new(false),
        |_| {},
    )
    .unwrap();
    let secs = probe(&out).unwrap().info.duration.as_seconds_f64();
    assert!((3.95..4.1).contains(&secs), "Länge {secs}");
    for (t, want) in [
        (0.5, [255, 0, 0]),
        (1.2, [0, 0, 255]),
        (2.8, [0, 0, 255]),
        (3.5, [255, 0, 0]),
    ] {
        let got = pixel(&out, t, 156, 86);
        assert!(near(got, want), "bei {t} s: {got:?}");
    }
}

#[test]
fn reversed_clip_plays_backwards_with_sound() {
    if locate(Tool::Ffmpeg).is_err()
        || vx_export::renderer::Renderer::new(16, 16, vx_export::renderer::OutputDepth::Eight)
            .is_err()
    {
        return;
    }
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    // 1 s rot, dann 1 s blau; Ton: 1 s Sinus, dann 1 s Stille
    ffmpeg(
        d,
        "-f lavfi -i color=c=red:s=320x180:r=30:d=1 -f lavfi -i color=c=blue:s=320x180:r=30:d=1 -f lavfi -i sine=frequency=440:sample_rate=48000:duration=1 -f lavfi -i anullsrc=r=48000:cl=mono:d=1 -filter_complex [0:v][1:v]concat=n=2:v=1[v];[2:a][3:a]concat=n=2:v=0:a=1[a] -map [v] -map [a] -c:v libx264 -pix_fmt yuv420p -c:a pcm_s16le rb.mov",
    );
    let info = probe(&d.join("rb.mov")).unwrap();
    let sec = 705_600_000i64;
    let clip = |id: &str, stream: &str| {
        serde_json::json!({
            "type": "media", "id": id, "mediaId": "m", "stream": stream, "start": 0, "duration": 2 * sec,
            "sourceIn": 0, "enabled": true, "linkGroup": "l", "reversed": true, "markers": [],
            "timeMap": { "kind": "constant", "speed": 1 }, "effects": []
        })
    };
    let project: ProjectFile = vx_core::migrate::migrate_to_current(serde_json::json!({
        "format": "vx-project", "schemaVersion": 6, "id": "p", "name": "T", "createdAt": "", "modifiedAt": "",
        "media": { "m": { "id": "m", "kind": "video", "name": "rb", "path": d.join("rb.mov").to_string_lossy(),
            "fingerprint": { "size": 1, "mtime": "", "partialHash": "rb" }, "info": serde_json::to_value(&info.info).unwrap() } },
        "rootSequenceId": "s",
        "sequences": { "s": { "id": "s", "name": "S",
            "format": { "width": 320, "height": 180, "frameRate": { "num": 30, "den": 1 }, "sampleRate": 48000, "background": [0, 0, 0, 1] },
            "markers": [],
            "tracks": [
                { "id": "v", "kind": "video", "name": "V", "muted": false, "locked": false, "hidden": false, "transitions": [], "effects": [], "clips": [clip("cv", "video")] },
                { "id": "a", "kind": "audio", "name": "A", "muted": false, "locked": false, "hidden": false, "transitions": [], "effects": [], "clips": [clip("ca", "audio")] }
            ] } }
    }))
    .unwrap();
    vx_core::validate::validate(&project).unwrap();
    let out = d.join("rev.mp4");
    export_project(
        &project,
        &out,
        Quality::Small,
        &AtomicBool::new(false),
        |_| {},
    )
    .unwrap();
    let secs = probe(&out).unwrap().info.duration.as_seconds_f64();
    assert!((1.95..2.1).contains(&secs), "Länge {secs}");
    // rückwärts: erst blau, dann rot
    for (t, want) in [
        (0.2, [0, 0, 255]),
        (0.9, [0, 0, 255]),
        (1.1, [255, 0, 0]),
        (1.8, [255, 0, 0]),
    ] {
        let got = pixel(&out, t, 156, 86);
        assert!(near(got, want), "bei {t} s: {got:?}");
    }
    // Ton rückwärts: erst Stille, dann der Sinus
    let level = |from: f64| {
        let o = Command::new(locate(Tool::Ffmpeg).unwrap())
            .args([
                "-hide_banner",
                "-loglevel",
                "error",
                "-ss",
                &format!("{from}"),
                "-t",
                "0.4",
                "-i",
            ])
            .arg(&out)
            .args(["-map", "0:a", "-ac", "1", "-f", "f32le", "-"])
            .output()
            .unwrap()
            .stdout;
        let s: Vec<f32> = o
            .as_chunks::<4>()
            .0
            .iter()
            .map(|b| f32::from_le_bytes(*b))
            .collect();
        (s.iter().map(|v| v * v).sum::<f32>() / s.len().max(1) as f32).sqrt()
    };
    let (quiet, loud) = (level(0.3), level(1.3));
    assert!(
        quiet < 0.01 && loud > 0.1,
        "Pegel vorn {quiet}, hinten {loud}"
    );
}

#[test]
fn mono_audio_is_dual_mono_at_full_level() {
    if locate(Tool::Ffmpeg).is_err() {
        return;
    }
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    // Sinus mit Spitze 0,5 (−6 dBFS), Mono, unkomprimiert.
    ffmpeg(
        d,
        "-f lavfi -i aevalsrc=0.5*sin(2*PI*1000*t):s=48000:d=1 -c:a pcm_s16le mono.wav",
    );
    let info = probe(&d.join("mono.wav")).unwrap();
    assert_eq!(info.info.audio.as_ref().unwrap().channels, 1);
    let asset: vx_core::model::MediaAsset = serde_json::from_value(serde_json::json!({
        "id": "m", "kind": "audio", "name": "m", "path": d.join("mono.wav").to_string_lossy(),
        "fingerprint": { "size": 1, "mtime": "", "partialHash": "m" },
        "info": serde_json::to_value(&info.info).unwrap()
    }))
    .unwrap();
    let samples = vx_export::decode::decode_clip_audio(&vx_export::decode::ClipSource {
        asset: &asset,
        source_in: vx_core::time::Flicks(0),
        duration: vx_core::time::Flicks(705_600_000 / 2),
        time_map: &vx_core::model::TimeMap::Constant { speed: 1.0 },
        frames: 15,
        keep_pitch: true,
        reversed: false,
    })
    .unwrap();
    let peak = |ch: usize| {
        samples
            .iter()
            .skip(ch)
            .step_by(2)
            .fold(0f32, |m, v| m.max(v.abs()))
    };
    // −3 dB (Pan-Gesetz von `-ac 2`) wären ≈ 0,354.
    for ch in 0..2 {
        assert!((peak(ch) - 0.5).abs() < 0.01, "Kanal {ch}: {}", peak(ch));
    }
}

#[test]
fn frame_blend_mixes_neighbouring_frames_in_slow_motion() {
    if locate(Tool::Ffmpeg).is_err()
        || vx_export::renderer::Renderer::new(16, 16, vx_export::renderer::OutputDepth::Eight)
            .is_err()
    {
        return;
    }
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    // 1 s rot, dann 1 s blau
    ffmpeg(
        d,
        "-f lavfi -i color=c=red:s=320x180:r=30:d=1 -f lavfi -i color=c=blue:s=320x180:r=30:d=1 -filter_complex [0:v][1:v]concat=n=2:v=1[o] -map [o] -c:v libx264 -pix_fmt yuv420p rb.mp4",
    );
    let info = probe(&d.join("rb.mp4")).unwrap();
    let sec = 705_600_000i64;
    // 0,25× über die 2 s Quelle → 8 s; Ausgabebild 118 zeigt Quellbild 29,5 (halb rot, halb blau)
    let clip = |blend: &str| {
        serde_json::json!({
            "type": "media", "id": "c", "mediaId": "m", "stream": "video", "start": 0,
            "duration": 8 * sec, "sourceIn": 0, "enabled": true, "effects": [], "markers": [],
            "reversed": false,
            "timeMap": { "kind": "curve", "frameBlend": blend, "sourceSpan": 2 * sec, "points": [
                { "id": "a", "x": 0.0, "speed": 0.25, "mode": "linear" },
                { "id": "b", "x": 1.0, "speed": 0.25, "mode": "linear" }
            ] }
        })
    };
    let export = |blend: &str, name: &str| {
        let project: ProjectFile = vx_core::migrate::migrate_to_current(serde_json::json!({
            "format": "vx-project", "schemaVersion": 8, "id": "p", "name": "T", "createdAt": "", "modifiedAt": "",
            "media": { "m": { "id": "m", "kind": "video", "name": "rb", "path": d.join("rb.mp4").to_string_lossy(),
                "fingerprint": { "size": 1, "mtime": "", "partialHash": "rb" }, "info": serde_json::to_value(&info.info).unwrap() } },
            "rootSequenceId": "s",
            "sequences": { "s": { "id": "s", "name": "S",
                "format": { "width": 320, "height": 180, "frameRate": { "num": 30, "den": 1 }, "sampleRate": 48000, "background": [0, 0, 0, 1] },
                "markers": [],
                "tracks": [{ "id": "v", "kind": "video", "name": "V", "muted": false, "locked": false, "hidden": false, "transitions": [], "effects": [], "clips": [clip(blend)] }] } }
        }))
        .unwrap();
        vx_core::validate::validate(&project).unwrap();
        let out = d.join(name);
        export_project(
            &project,
            &out,
            Quality::Small,
            &AtomicBool::new(false),
            |_| {},
        )
        .unwrap();
        out
    };
    let blended = export("blend", "blend.mp4");
    let plain = export("none", "none.mp4");
    // `pixel` sucht genau: `-ss` verwirft Bilder vor dem Zeitpunkt → (k − 0,5) / 30 liefert Bild k.
    let frame = |k: f64| (k - 0.5) / 30.0;
    let mixed = pixel(&blended, frame(118.0), 156, 86);
    assert!(
        mixed[0] > 120 && mixed[2] > 120,
        "Zwischenbild erwartet: {mixed:?}"
    );
    assert!(
        near(pixel(&plain, frame(118.0), 156, 86), [255, 0, 0]),
        "ohne Mischen: rot"
    );
    // genau auf einem Quellbild (116 = Quellbild 29): unverändert
    assert!(near(pixel(&blended, frame(116.0), 156, 86), [255, 0, 0]));
    // Anteil wächst: 117 (¼ blau) → 119 (¾ blau)
    let q = pixel(&blended, frame(117.0), 156, 86);
    let t = pixel(&blended, frame(119.0), 156, 86);
    assert!(q[2] < mixed[2] && mixed[2] < t[2], "{q:?} {mixed:?} {t:?}");
}

#[test]
fn transition_crossfades_with_handles() {
    if locate(Tool::Ffmpeg).is_err()
        || vx_export::renderer::Renderer::new(16, 16, vx_export::renderer::OutputDepth::Eight)
            .is_err()
    {
        eprintln!("ffmpeg oder GPU fehlt – übersprungen");
        return;
    }
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    ffmpeg(
        d,
        "-f lavfi -i color=c=red:s=320x180:r=30 -t 3 -c:v libx264 -pix_fmt yuv420p red.mp4",
    );
    ffmpeg(
        d,
        "-f lavfi -i color=c=blue:s=320x180:r=30 -t 3 -c:v libx264 -pix_fmt yuv420p blue.mp4",
    );
    let red = probe(&d.join("red.mp4")).unwrap();
    let blue = probe(&d.join("blue.mp4")).unwrap();
    let sec = 705_600_000i64;
    let media = |id: &str, path: &Path, info: &vx_media::ProbeResult| {
        serde_json::json!({
            "id": id, "kind": "video", "name": id, "path": path.to_string_lossy(),
            "fingerprint": { "size": 1, "mtime": "", "partialHash": id },
            "info": serde_json::to_value(&info.info).unwrap()
        })
    };
    let fx = |n: &str| {
        serde_json::json!([
            { "id": format!("{n}t"), "effectId": "core.transform", "effectVersion": 3, "enabled": true, "params": {} },
            { "id": format!("{n}o"), "effectId": "core.opacity", "effectVersion": 1, "enabled": true, "params": { "opacity": { "value": 1 } } }
        ])
    };
    let project = serde_json::json!({
        "format": "vx-project", "schemaVersion": 9, "id": "p", "name": "T",
        "createdAt": "", "modifiedAt": "", "colorManagement": false,
        "media": { "r": media("r", &d.join("red.mp4"), &red), "b": media("b", &d.join("blue.mp4"), &blue) },
        "rootSequenceId": "s",
        "sequences": { "s": {
            "id": "s", "name": "S",
            "format": { "width": 320, "height": 180, "frameRate": { "num": 30, "den": 1 }, "sampleRate": 48000, "background": [0, 0, 0, 1] },
            "markers": [],
            "tracks": [{ "id": "v", "kind": "video", "name": "V", "muted": false, "locked": false, "hidden": false, "effects": [],
                "clips": [
                    { "type": "media", "id": "A", "mediaId": "r", "stream": "video", "start": 0, "duration": 2 * sec, "sourceIn": 0, "enabled": true, "timeMap": { "kind": "constant", "speed": 1 }, "effects": fx("a"), "markers": [] },
                    { "type": "media", "id": "B", "mediaId": "b", "stream": "video", "start": 2 * sec, "duration": 2 * sec, "sourceIn": sec, "enabled": true, "timeMap": { "kind": "constant", "speed": 1 }, "effects": fx("b"), "markers": [] }
                ],
                "transitions": [{ "id": "tr", "fromClipId": "A", "toClipId": "B", "duration": sec, "alignment": "center",
                    "effect": { "id": "trfx", "effectId": "gl.fade", "effectVersion": 1, "enabled": true, "params": {} } }]
            }]
        } }
    });
    let project: ProjectFile = vx_core::migrate::migrate_to_current(project).unwrap();
    vx_core::validate::validate(&project).unwrap();
    let out = d.join("tr.mp4");
    export_project(
        &project,
        &out,
        Quality::Standard,
        &AtomicBool::new(false),
        |_| {},
    )
    .unwrap();
    // vor dem Fenster rot, in der Mitte gemischt, danach blau
    let before = pixel(&out, 1.2, 156, 86);
    let mid = pixel(&out, 2.0, 156, 86);
    let after = pixel(&out, 2.8, 156, 86);
    assert!(near(before, [255, 0, 0]), "vorher {before:?}");
    assert!(near(after, [0, 0, 255]), "nachher {after:?}");
    assert!(
        mid[0] > 80 && mid[0] < 180 && mid[2] > 80 && mid[2] < 180,
        "Mitte gemischt: {mid:?}"
    );
}

#[test]
fn text_clips_are_rendered_over_video() {
    if locate(Tool::Ffmpeg).is_err()
        || vx_export::renderer::Renderer::new(16, 16, vx_export::renderer::OutputDepth::Eight)
            .is_err()
    {
        eprintln!("ffmpeg oder GPU fehlt – übersprungen");
        return;
    }
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    ffmpeg(
        d,
        "-f lavfi -i color=c=red:s=320x180:r=30 -t 1 -c:v libx264 -pix_fmt yuv420p red.mp4",
    );
    let red = probe(&d.join("red.mp4")).unwrap();
    let sec = 705_600_000i64;
    let fx = |n: &str| {
        serde_json::json!([
            { "id": format!("{n}t"), "effectId": "core.transform", "effectVersion": 3, "enabled": true, "params": {} },
            { "id": format!("{n}o"), "effectId": "core.opacity", "effectVersion": 1, "enabled": true, "params": { "opacity": { "value": 1 } } }
        ])
    };
    let project = serde_json::json!({
        "format": "vx-project", "schemaVersion": 9, "id": "p", "name": "T",
        "createdAt": "", "modifiedAt": "", "colorManagement": false,
        "media": { "r": {
            "id": "r", "kind": "video", "name": "r", "path": d.join("red.mp4").to_string_lossy(),
            "fingerprint": { "size": 1, "mtime": "", "partialHash": "r" },
            "info": serde_json::to_value(&red.info).unwrap() } },
        "rootSequenceId": "s",
        "sequences": { "s": {
            "id": "s", "name": "S",
            "format": { "width": 320, "height": 180, "frameRate": { "num": 30, "den": 1 }, "sampleRate": 48000, "background": [0, 0, 0, 1] },
            "markers": [],
            "tracks": [
                { "id": "v1", "kind": "video", "name": "V1", "muted": false, "locked": false, "hidden": false, "effects": [], "transitions": [],
                  "clips": [{ "type": "media", "id": "A", "mediaId": "r", "stream": "video", "start": 0, "duration": sec, "sourceIn": 0, "enabled": true, "timeMap": { "kind": "constant", "speed": 1 }, "effects": fx("a"), "markers": [] }] },
                { "id": "v2", "kind": "video", "name": "V2", "muted": false, "locked": false, "hidden": false, "effects": [], "transitions": [],
                  "clips": [{ "type": "generator", "id": "T", "generatorId": "core.text", "start": 0, "duration": sec, "enabled": true, "effects": fx("t"), "markers": [],
                    "params": {
                        "text": { "value": "Hallo" }, "size": { "value": 120 },
                        "color": { "value": [0, 1, 0, 1] },
                        "background": { "value": 1 }, "backgroundColor": { "value": [0, 1, 0, 1] }
                    } }] }
            ]
        } }
    });
    let project: ProjectFile = vx_core::migrate::migrate_to_current(project).unwrap();
    vx_core::validate::validate(&project).unwrap();
    let out = d.join("text.mp4");
    export_project(
        &project,
        &out,
        Quality::Standard,
        &AtomicBool::new(false),
        |_| {},
    )
    .unwrap();
    let center = pixel(&out, 0.5, 156, 86);
    let corner = pixel(&out, 0.5, 4, 4);
    assert!(near(center, [0, 255, 0]), "Mitte (Text): {center:?}");
    assert!(near(corner, [255, 0, 0]), "Ecke (Video): {corner:?}");
}

/// Transparente Medien (WebM VP9 Alpha, ProRes 4444, PNG) liegen halbdurchsichtig über dem Video.
#[test]
fn alpha_media_blend_over_lower_tracks() {
    if locate(Tool::Ffmpeg).is_err()
        || vx_export::renderer::Renderer::new(16, 16, vx_export::renderer::OutputDepth::Eight)
            .is_err()
    {
        eprintln!("ffmpeg oder GPU fehlt – übersprungen");
        return;
    }
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    ffmpeg(
        d,
        "-f lavfi -i color=c=blue:s=320x180:r=30 -t 3 -c:v libx264 -pix_fmt yuv420p blue.mp4",
    );
    // Rot mit 50 % Deckkraft
    let red = "color=c=red@0.5:s=320x180:r=30,format=rgba";
    ffmpeg(
        d,
        &format!("-f lavfi -i {red} -t 1 -c:v libvpx-vp9 -pix_fmt yuva420p -auto-alt-ref 0 a.webm"),
    );
    ffmpeg(
        d,
        &format!(
            "-f lavfi -i {red} -t 1 -c:v prores_ks -profile:v 4444 -pix_fmt yuva444p10le a.mov"
        ),
    );
    ffmpeg(d, &format!("-f lavfi -i {red} -frames:v 1 a.png"));
    let sec = 705_600_000i64;
    let mut media = serde_json::Map::new();
    for (id, file, kind) in [
        ("b", "blue.mp4", "video"),
        ("w", "a.webm", "video"),
        ("m", "a.mov", "video"),
        ("i", "a.png", "image"),
    ] {
        let info = probe(&d.join(file)).unwrap();
        if id != "b" {
            assert!(
                info.info.video.as_ref().unwrap().alpha,
                "{file}: Alpha erkannt"
            );
        }
        media.insert(
            id.into(),
            serde_json::json!({
                "id": id, "kind": kind, "name": id, "path": d.join(file).to_string_lossy(),
                "fingerprint": { "size": 1, "mtime": "", "partialHash": id },
                "info": serde_json::to_value(&info.info).unwrap()
            }),
        );
    }
    let fx = |n: &str| {
        serde_json::json!([
            { "id": format!("{n}t"), "effectId": "core.transform", "effectVersion": 3, "enabled": true, "params": {} },
            { "id": format!("{n}o"), "effectId": "core.opacity", "effectVersion": 1, "enabled": true, "params": { "opacity": { "value": 1 } } }
        ])
    };
    let clip = |id: &str, media: &str, start: i64| {
        serde_json::json!({ "type": "media", "id": id, "mediaId": media, "stream": "video",
            "start": start, "duration": sec, "sourceIn": 0, "enabled": true,
            "timeMap": { "kind": "constant", "speed": 1 }, "effects": fx(id), "markers": [] })
    };
    let project = serde_json::json!({
        "format": "vx-project", "schemaVersion": 10, "id": "p", "name": "T",
        "createdAt": "", "modifiedAt": "", "colorManagement": false,
        "media": media,
        "rootSequenceId": "s",
        "sequences": { "s": {
            "id": "s", "name": "S",
            "format": { "width": 320, "height": 180, "frameRate": { "num": 30, "den": 1 }, "sampleRate": 48000, "background": [0, 0, 0, 1] },
            "markers": [],
            "tracks": [
                { "id": "v", "kind": "video", "name": "V", "muted": false, "locked": false, "hidden": false, "effects": [],
                  "clips": [{ "type": "media", "id": "B", "mediaId": "b", "stream": "video", "start": 0, "duration": 3 * sec,
                      "sourceIn": 0, "enabled": true, "timeMap": { "kind": "constant", "speed": 1 }, "effects": fx("B"), "markers": [] }], "transitions": [] },
                { "id": "o", "kind": "video", "name": "O", "muted": false, "locked": false, "hidden": false, "effects": [],
                  "clips": [clip("W", "w", 0), clip("M", "m", sec), clip("P", "i", 2 * sec)], "transitions": [] }
            ]
        } }
    });
    let project: ProjectFile = vx_core::migrate::migrate_to_current(project).unwrap();
    vx_core::validate::validate(&project).unwrap();
    let out = d.join("alpha.mp4");
    export_project(
        &project,
        &out,
        Quality::Standard,
        &AtomicBool::new(false),
        |_| {},
    )
    .unwrap();
    // Rot zu 50 % über Blau (gemischt in codierten Werten wie in der Vorschau) → etwa (128, 0, 128).
    for t in [0.5, 1.5, 2.5] {
        let p = pixel(&out, t, 156, 86);
        assert!(near(p, [128, 0, 128]), "bei {t} s: {p:?}");
    }
}
