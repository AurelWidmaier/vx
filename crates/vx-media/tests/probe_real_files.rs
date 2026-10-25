//! Erzeugt echte Testdateien mit ffmpeg und prüft die Analyse.
//! Wird übersprungen, wenn ffmpeg/ffprobe nicht gefunden werden.

use std::path::Path;
use std::process::Command;
use vx_core::model::{ColorRange, MediaKind};
use vx_core::time::{Flicks, FrameRate};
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

fn tools_available() -> bool {
    let ok = locate(Tool::Ffmpeg).is_ok() && locate(Tool::Ffprobe).is_ok();
    if !ok {
        eprintln!("ffmpeg/ffprobe nicht gefunden – Test übersprungen");
    }
    ok
}

#[test]
fn probes_generated_media() {
    if !tools_available() {
        return;
    }
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();

    // 1. Hochkant 9:16, 30 fps, mit Audio, 2 s.
    ffmpeg(
        d,
        "-f lavfi -i testsrc2=size=1080x1920:rate=30 -f lavfi -i sine=sample_rate=48000 -t 2 -c:v libx264 -pix_fmt yuv420p -c:a aac -shortest portrait.mp4",
    );
    let r = probe(&d.join("portrait.mp4")).unwrap();
    assert_eq!(r.kind, MediaKind::Video);
    let v = r.info.video.as_ref().unwrap();
    assert_eq!(
        (v.width, v.height, v.rotation, v.vfr),
        (1080, 1920, 0, false)
    );
    assert_eq!(v.frame_rate, FrameRate::FPS_30);
    // Video exakt 2 s; AAC hat Encoder-Vorlauf, die Gesamtdauer ist das Maximum beider Spuren.
    assert!(r.info.duration >= Flicks::from_seconds(2));
    assert!(
        r.info.duration
            < Flicks::from_seconds(2) + Flicks(FrameRate::FPS_30.frame_duration().0 * 2)
    );
    assert_eq!(r.info.audio.as_ref().unwrap().sample_rate, 48000);

    // 2. Wie ein iPhone-Hochkantvideo: quer gespeichert, Display-Matrix dreht um 90° im Uhrzeigersinn.
    ffmpeg(
        d,
        "-f lavfi -i testsrc2=size=1920x1080:rate=30 -t 1 -c:v libx264 landscape.mp4",
    );
    ffmpeg(
        d,
        "-display_rotation -90 -i landscape.mp4 -c copy rotated.mp4",
    );
    let v = probe(&d.join("rotated.mp4")).unwrap().info.video.unwrap();
    assert_eq!((v.width, v.height, v.rotation), (1920, 1080, 90));

    // 3. Variable Bildrate: erst 30 fps, dann 10 fps.
    ffmpeg(
        d,
        "-f lavfi -i testsrc2=size=640x360:rate=30 -t 4 -vf setpts='if(lt(N,60),N/30,2+(N-60)/10)/TB' -fps_mode vfr -c:v libx264 vfr.mp4",
    );
    let v = probe(&d.join("vfr.mp4")).unwrap().info.video.unwrap();
    assert!(v.vfr);
    assert_eq!(v.frame_rate, FrameRate::FPS_30);

    // 4. 10-bit HLG in 29,97 fps (HDR wie vom iPhone).
    ffmpeg(
        d,
        "-f lavfi -i testsrc2=size=1280x720:rate=30000/1001 -t 1 -c:v libx265 -pix_fmt yuv420p10le -x265-params colorprim=bt2020:transfer=arib-std-b67:colormatrix=bt2020nc:log-level=error -color_primaries bt2020 -color_trc arib-std-b67 -colorspace bt2020nc -tag:v hvc1 hdr.mov",
    );
    let r = probe(&d.join("hdr.mov")).unwrap();
    let v = r.info.video.unwrap();
    assert_eq!(v.frame_rate, FrameRate::FPS_29_97);
    assert!(!v.vfr);
    assert_eq!(v.bit_depth, 10);
    assert_eq!(
        (v.color.primaries.as_str(), v.color.transfer.as_str()),
        ("bt2020", "arib-std-b67")
    );
    assert_eq!(v.color.range, ColorRange::Limited);
    assert_eq!(r.info.duration, FrameRate::FPS_29_97.frame_to_flicks(30));

    // 5. Nur Audio.
    ffmpeg(d, "-f lavfi -i sine=sample_rate=44100 -t 1.5 tone.wav");
    let r = probe(&d.join("tone.wav")).unwrap();
    assert_eq!(r.kind, MediaKind::Audio);
    assert_eq!(r.info.duration, Flicks(705_600_000 * 3 / 2));

    // 6. Standbild.
    ffmpeg(d, "-f lavfi -i testsrc2=size=800x600 -frames:v 1 still.png");
    let r = probe(&d.join("still.png")).unwrap();
    assert_eq!(r.kind, MediaKind::Image);
    assert_eq!(r.info.video.unwrap().width, 800);
}

#[test]
fn reports_unreadable_files() {
    if !tools_available() {
        return;
    }
    let tmp = tempfile::tempdir().unwrap();
    let path = tmp.path().join("kaputt.mp4");
    std::fs::write(&path, b"kein video").unwrap();
    match probe(&path) {
        Err(vx_media::ProbeError::Unreadable(detail)) => {
            assert!(
                !detail.contains("kaputt.mp4"),
                "Pfad soll nicht im Detail stehen: {detail}"
            );
        }
        other => panic!("erwartet Unreadable, war {other:?}"),
    }
    assert!(matches!(
        probe(&tmp.path().join("fehlt.mp4")),
        Err(vx_media::ProbeError::FileNotFound(_))
    ));
}

#[test]
fn creates_rotated_and_tonemapped_thumbnails() {
    use vx_media::thumbnail::{ThumbnailRequest, create_thumbnail};
    if !tools_available() {
        return;
    }
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    ffmpeg(
        d,
        "-f lavfi -i testsrc2=size=1920x1080:rate=30 -t 2 -c:v libx264 landscape.mp4",
    );
    ffmpeg(
        d,
        "-display_rotation -90 -i landscape.mp4 -c copy rotated.mp4",
    );
    ffmpeg(
        d,
        "-f lavfi -i testsrc2=size=1280x720:rate=30 -t 1 -c:v libx265 -pix_fmt yuv420p10le -x265-params colorprim=bt2020:transfer=arib-std-b67:colormatrix=bt2020nc:log-level=error -tag:v hvc1 hlg.mov",
    );

    let size = |p: &Path| {
        let out = Command::new(locate(Tool::Ffprobe).unwrap())
            .args([
                "-v",
                "error",
                "-show_entries",
                "stream=width,height",
                "-of",
                "csv=p=0",
            ])
            .arg(p)
            .output()
            .unwrap();
        String::from_utf8(out.stdout).unwrap().trim().to_owned()
    };

    for (src, transfer, expected) in [
        ("rotated.mp4", "bt709", "320,568"),
        ("hlg.mov", "arib-std-b67", "320,180"),
    ] {
        let source = d.join(src);
        let duration = probe(&source).unwrap().info.duration;
        let out = d.join(format!("{src}.jpg"));
        create_thumbnail(
            &ThumbnailRequest {
                source: &source,
                duration,
                transfer,
            },
            &out,
        )
        .unwrap();
        assert_eq!(size(&out), expected, "{src}");
        assert!(!d.join(format!("{src}.tmp.jpg")).exists());
    }
}

#[test]
fn extracts_preview_audio_as_48k_stereo_wav() {
    use vx_media::audio::extract_preview_wav;
    if !tools_available() {
        return;
    }
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    ffmpeg(
        d,
        "-f lavfi -i sine=sample_rate=44100 -t 1.5 -ac 1 mono.mp3",
    );
    let out = d.join("mono.wav");
    extract_preview_wav(&d.join("mono.mp3"), &out, 1.0).unwrap();
    let r = probe(&out).unwrap();
    let a = r.info.audio.unwrap();
    assert_eq!(
        (a.sample_rate, a.channels, a.codec.as_str()),
        (48_000, 2, "pcm_s16le")
    );
    // MP3 hat Encoder-Vorlauf; die Länge bleibt aber im Bereich von 1,5 s.
    let secs = r.info.duration.as_seconds_f64();
    assert!((1.45..1.6).contains(&secs), "{secs}");

    // Mono liegt mit vollem Pegel auf beiden Kanälen (Dual-Mono), nicht mit −3 dB.
    ffmpeg(
        d,
        "-f lavfi -i aevalsrc=0.5*sin(2*PI*1000*t):s=48000:d=1 -c:a pcm_s16le level.wav",
    );
    let out = d.join("level-preview.wav");
    extract_preview_wav(&d.join("level.wav"), &out, 1.0).unwrap();
    let bytes = std::fs::read(&out).unwrap();
    let data = bytes.windows(4).position(|w| w == b"data").unwrap() + 8;
    let mut peak = [0i32; 2];
    for (i, s) in bytes[data..].as_chunks::<2>().0.iter().enumerate() {
        let v = i16::from_le_bytes(*s) as i32;
        peak[i % 2] = peak[i % 2].max(v.abs());
    }
    for p in peak {
        assert!(
            (p - 16384).abs() < 200,
            "Spitze {p} statt ≈ 16384 (−3 dB wären ≈ 11585)"
        );
    }

    // Tempo 2 mit beibehaltener Tonhöhe: halb so lang, Frequenz bleibt 1 kHz (Nulldurchgänge zählen).
    let fast = d.join("level-2x.wav");
    extract_preview_wav(&d.join("level.wav"), &fast, 2.0).unwrap();
    let bytes = std::fs::read(&fast).unwrap();
    let data = bytes.windows(4).position(|w| w == b"data").unwrap() + 8;
    let left: Vec<i32> = bytes[data..]
        .as_chunks::<2>()
        .0
        .iter()
        .step_by(2)
        .map(|s| i16::from_le_bytes(*s) as i32)
        .collect();
    let secs = left.len() as f64 / 48_000.0;
    assert!((0.45..0.56).contains(&secs), "Länge {secs} s statt ≈ 0,5 s");
    let mid = &left[left.len() / 5..left.len() * 4 / 5];
    let crossings = mid.windows(2).filter(|w| (w[0] < 0) != (w[1] < 0)).count();
    let hz = crossings as f64 / 2.0 / (mid.len() as f64 / 48_000.0);
    assert!(
        (950.0..1050.0).contains(&hz),
        "Frequenz {hz} Hz statt ≈ 1000 Hz"
    );

    // Video ohne Ton → Fehler statt leerer Datei.
    ffmpeg(
        d,
        "-f lavfi -i testsrc2=size=320x240 -t 1 -c:v libx264 silent.mp4",
    );
    assert!(extract_preview_wav(&d.join("silent.mp4"), &d.join("silent.wav"), 1.0).is_err());
    assert!(!d.join("silent.tmp.wav").exists());
}

#[test]
fn creates_playable_proxies_and_can_cancel() {
    use std::sync::atomic::AtomicBool;
    use vx_media::proxy::{ProxyRequest, create_proxy, h264_encoder};
    if !tools_available() {
        return;
    }
    eprintln!("Proxy-Encoder: {}", h264_encoder());
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    // ProRes in MOV (vom Player nicht abspielbar), 3840x2160 → wird auf 1920 verkleinert.
    ffmpeg(
        d,
        "-f lavfi -i testsrc2=size=3840x2160:rate=25 -t 2 -c:v prores_ks -profile:v 0 prores.mov",
    );
    // Gedrehtes Handyvideo → Proxy ist hochkant ohne Rotations-Metadaten.
    ffmpeg(
        d,
        "-f lavfi -i testsrc2=size=1920x1080:rate=30 -t 1 -c:v libx264 landscape.mp4",
    );
    ffmpeg(
        d,
        "-display_rotation -90 -i landscape.mp4 -c copy rotated.mp4",
    );

    for (src, expect_w, expect_h) in [("prores.mov", 1920, 1080), ("rotated.mp4", 1080, 1920)] {
        let source = d.join(src);
        let info = probe(&source).unwrap().info;
        let out = d.join(format!("{src}.proxy.mp4"));
        let mut last = 0.0f32;
        let cancel = AtomicBool::new(false);
        create_proxy(
            &ProxyRequest {
                source: &source,
                duration: info.duration,
                transfer: "bt709",
                alpha: false,
                codec: "h264",
            },
            &out,
            &cancel,
            |p| last = p,
        )
        .unwrap();
        assert_eq!(last, 1.0);
        let proxy = probe(&out).unwrap();
        let v = proxy.info.video.unwrap();
        assert_eq!(
            (v.codec.as_str(), v.width, v.height, v.rotation),
            ("h264", expect_w, expect_h, 0),
            "{src}"
        );
        // Dauer bleibt bildgenau erhalten (± 1 Bild).
        let diff = (proxy.info.duration.0 - info.duration.0).abs();
        assert!(diff <= v.frame_rate.frame_duration().0, "{src}: {diff}");
    }

    // Abbruch: sofort abgebrochen → Fehler, keine Datei.
    let cancel = AtomicBool::new(true);
    let out = d.join("cancelled.mp4");
    let r = create_proxy(
        &ProxyRequest {
            source: &d.join("prores.mov"),
            duration: Flicks::from_seconds(2),
            transfer: "bt709",
            alpha: false,
            codec: "prores",
        },
        &out,
        &cancel,
        |_| {},
    );
    assert!(r.is_err());
    assert!(!out.exists() && !d.join("cancelled.tmp.mp4").exists());
}

#[test]
fn filmstrip_has_one_tile_per_interval() {
    use std::sync::atomic::AtomicBool;
    use vx_media::filmstrip::{Detail, FilmstripRequest, create_filmstrip, read_meta};
    if !tools_available() {
        return;
    }
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    ffmpeg(
        d,
        "-f lavfi -i testsrc2=size=1080x1920:rate=30 -t 7.5 -g 30 -c:v libx264 -pix_fmt yuv420p clip.mp4",
    );
    let info = probe(&d.join("clip.mp4")).unwrap();
    for detail in [Detail::Coarse, Detail::Fine] {
        let out = d.join(format!("strip-{detail:?}.jpg"));
        let req = FilmstripRequest {
            source: &d.join("clip.mp4"),
            duration: info.info.duration,
            transfer: "bt709",
            detail,
        };
        let meta = create_filmstrip(&req, &out, &AtomicBool::new(false)).unwrap();
        // 0, 1, …, 7 s → 8 Bilder; nur Keyframes („grob“) kann das letzte auslassen. Die Anzahl
        // im Raster ist immer die tatsächlich geschriebene.
        let range = if detail == Detail::Fine { 8..=8 } else { 7..=8 };
        assert!(range.contains(&meta.count), "{detail:?}: {}", meta.count);
        assert_eq!(meta.interval, 1.0);
        // Immer 5:4 (cover), auch bei Hochkant-Quellen.
        assert_eq!((meta.tile_width, meta.tile_height), (100, 80));
        assert_eq!(read_meta(&out), Some(meta.clone()));
        let sprite = probe(&out).unwrap().info.video.unwrap();
        assert_eq!((sprite.width, sprite.height), (100 * meta.columns, 80));
        assert!(!d.join(format!("strip-{detail:?}.tmp.jpg")).exists());
    }

    // Abgebrochen → Fehler, keine (halben) Dateien.
    let out = d.join("cancelled.jpg");
    let req = FilmstripRequest {
        source: &d.join("clip.mp4"),
        duration: info.info.duration,
        transfer: "bt709",
        detail: Detail::Fine,
    };
    assert!(create_filmstrip(&req, &out, &AtomicBool::new(true)).is_err());
    assert!(!out.exists() && !d.join("cancelled.tmp.jpg").exists());
    assert!(read_meta(&out).is_none());
}

#[test]
fn measures_loudness_of_a_source_range() {
    use vx_media::loudness::measure;
    if !tools_available() {
        return;
    }
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    // 2 s leise, dann 2 s laut (Sinus, Mono)
    ffmpeg(
        d,
        "-f lavfi -i sine=frequency=1000:sample_rate=48000 -t 4 -af volume=enable='lt(t,2)':volume=0.05 -ac 1 -c:a pcm_s16le tone.wav",
    );
    let quiet = measure(&d.join("tone.wav"), 0.0, 2.0, 1).unwrap();
    let loud = measure(&d.join("tone.wav"), 2.0, 2.0, 1).unwrap();
    // Faktor 0,05 = −26 dB Unterschied
    let diff = loud.integrated_lufs - quiet.integrated_lufs;
    assert!((diff - 26.0).abs() < 0.5, "{quiet:?} {loud:?}");
    // `sine` von ffmpeg hat die Amplitude 1/8 → Spitze bei −18 dBTP
    assert!((loud.true_peak_db + 18.1).abs() < 0.5, "{loud:?}");
}

/// Video mit Alphakanal (WebM VP9): Proxy doppelt hoch, oben die Farbe, unten Alpha als Grau.
#[test]
fn alpha_proxy_stacks_color_over_alpha() {
    use std::sync::atomic::AtomicBool;
    use vx_media::proxy::{ProxyRequest, create_proxy};
    if !tools_available() {
        return;
    }
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    ffmpeg(
        d,
        "-f lavfi -i color=c=red@0.5:s=320x240:r=25,format=rgba -t 1 -c:v libvpx-vp9 \
         -pix_fmt yuva420p -auto-alt-ref 0 a.webm",
    );
    let info = probe(&d.join("a.webm")).unwrap();
    let v = info.info.video.as_ref().unwrap();
    assert!(v.alpha, "Alpha erkannt");
    let out = d.join("proxy.mp4");
    create_proxy(
        &ProxyRequest {
            source: &d.join("a.webm"),
            duration: info.info.duration,
            transfer: "bt709",
            alpha: true,
            codec: &v.codec,
        },
        &out,
        &AtomicBool::new(false),
        |_| {},
    )
    .unwrap();
    let proxy = probe(&out).unwrap();
    let pv = proxy.info.video.unwrap();
    assert_eq!((pv.width, pv.height), (320, 480));
    // Mitte der oberen Hälfte rot, Mitte der unteren Hälfte Grau ≈ 50 %.
    let px = |y: u32| {
        let o = Command::new(locate(Tool::Ffmpeg).unwrap())
            .args(["-hide_banner", "-loglevel", "error", "-i"])
            .arg(&out)
            .args(["-frames:v", "1", "-vf"])
            .arg(format!("crop=8:8:156:{y},scale=1:1:flags=area"))
            .args(["-f", "rawvideo", "-pix_fmt", "rgb24", "-"])
            .output()
            .unwrap();
        [o.stdout[0], o.stdout[1], o.stdout[2]]
    };
    let top = px(116);
    let bottom = px(356);
    assert!(top[0] > 220 && top[1] < 40 && top[2] < 40, "Farbe {top:?}");
    assert!(
        bottom.iter().all(|&c| (115..=140).contains(&c)),
        "Alpha {bottom:?}"
    );
}
