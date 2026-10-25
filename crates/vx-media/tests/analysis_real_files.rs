//! Szenen-/Pausenanalyse und Einzelbilder mit echten, per ffmpeg erzeugten Dateien.
//! Wird übersprungen, wenn ffmpeg nicht gefunden wird.

use std::process::Command;
use vx_media::analysis::analyze;
use vx_media::thumbnail::frame_jpeg;
use vx_media::tools::{Tool, locate};

#[test]
fn finds_cut_and_pause_and_extracts_frames() {
    let Ok(ffmpeg) = locate(Tool::Ffmpeg) else {
        eprintln!("ffmpeg nicht gefunden – Test übersprungen");
        return;
    };
    let tmp = tempfile::tempdir().unwrap();
    let file = tmp.path().join("cut.mp4");
    // Rot 2 s, dann Blau 2 s (harter Schnitt bei 2 s); Ton mit Pause 1,5–2,5 s.
    let graph = "color=c=red:s=320x240:d=2:r=30[a];color=c=blue:s=320x240:d=2:r=30[b];\
                 [a][b]concat=n=2:v=1:a=0[v];\
                 aevalsrc=if(between(t\\,1.5\\,2.5)\\,0\\,0.5*sin(2*PI*440*t)):d=4:s=48000[au]";
    let ok = Command::new(&ffmpeg)
        .args([
            "-hide_banner",
            "-loglevel",
            "error",
            "-y",
            "-filter_complex",
            graph,
        ])
        .args([
            "-map", "[v]", "-map", "[au]", "-c:v", "libx264", "-pix_fmt", "yuv420p",
        ])
        .args(["-c:a", "aac"])
        .arg(&file)
        .status()
        .unwrap()
        .success();
    assert!(ok, "Testdatei erzeugen");

    let a = analyze(&file, true, true, 4.0).unwrap();
    assert_eq!(a.scenes.len(), 1, "{a:?}");
    assert!((a.scenes[0] - 2.0).abs() <= 0.11, "{a:?}");
    // AAC-Vorlauf verschiebt um wenige ms.
    let pause = a
        .silences
        .iter()
        .find(|[s, e]| *s > 1.0 && *e < 3.0)
        .unwrap_or_else(|| panic!("{a:?}"));
    assert!(
        (pause[0] - 1.5).abs() < 0.1 && (pause[1] - 2.5).abs() < 0.1,
        "{a:?}"
    );

    let jpg = tmp.path().join("f.jpg");
    frame_jpeg(&file, Some(3.0), 160, "bt709", &jpg).unwrap();
    let bytes = std::fs::read(&jpg).unwrap();
    assert_eq!(&bytes[..2], &[0xFF, 0xD8], "JPEG");
}

/// Ohne einen einzigen Szenenwechsel (z. B. eine durchgehende Kameraeinstellung) lief ffmpeg früher
/// mit Exit −22 auf, weil der Bildzweig gar kein Bild lieferte.
#[test]
fn file_without_scene_change() {
    let Ok(ffmpeg) = locate(Tool::Ffmpeg) else {
        eprintln!("ffmpeg nicht gefunden – Test übersprungen");
        return;
    };
    let tmp = tempfile::tempdir().unwrap();
    let file = tmp.path().join("still.mp4");
    let ok = Command::new(&ffmpeg)
        .args(["-hide_banner", "-loglevel", "error", "-y"])
        .args(["-f", "lavfi", "-i", "color=c=gray:s=320x240:d=2:r=25"])
        .args(["-f", "lavfi", "-i", "sine=f=440:d=2"])
        .args([
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            "-shortest",
        ])
        .arg(&file)
        .status()
        .unwrap()
        .success();
    assert!(ok, "Testdatei erzeugen");
    let a = analyze(&file, true, true, 2.0).unwrap();
    assert!(a.scenes.is_empty(), "{a:?}");
}
