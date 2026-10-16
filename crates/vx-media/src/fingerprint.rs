//! Fingerabdruck einer Mediendatei: Größe, Änderungszeit, Hash über Anfang und Ende.
//!
//! Dient als Cache-Schlüssel (Thumbnails, Proxys, Waveforms) und zum Wiederfinden verschobener
//! Dateien. Ein Hash über die ganze Datei wäre bei mehreren GB zu langsam; Anfang + Ende + Größe
//! unterscheiden Videodateien in der Praxis zuverlässig (Header und Index liegen dort).

use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};
use vx_core::model::Fingerprint;

const CHUNK: u64 = 1024 * 1024;

pub fn fingerprint(path: &Path) -> std::io::Result<Fingerprint> {
    let mut file = File::open(path)?;
    let meta = file.metadata()?;
    let size = meta.len();

    let mut hasher = blake3::Hasher::new();
    hasher.update(&size.to_le_bytes());
    let mut buf = vec![0; CHUNK as usize];
    let n = read_up_to(&mut file, &mut buf)?;
    hasher.update(&buf[..n]);
    if size > 2 * CHUNK {
        file.seek(SeekFrom::End(-(CHUNK as i64)))?;
        let n = read_up_to(&mut file, &mut buf)?;
        hasher.update(&buf[..n]);
    } else if size > CHUNK {
        let n = read_up_to(&mut file, &mut buf)?; // Rest der Datei
        hasher.update(&buf[..n]);
    }
    // 16 Hex-Zeichen (64 Bit) reichen als Schlüssel neben Größe und Zeitstempel.
    let partial_hash = hasher.finalize().to_hex()[..16].to_owned();

    Ok(Fingerprint {
        size,
        mtime: iso8601_utc(meta.modified()?),
        partial_hash,
    })
}

fn read_up_to(file: &mut File, buf: &mut [u8]) -> std::io::Result<usize> {
    let mut filled = 0;
    while filled < buf.len() {
        match file.read(&mut buf[filled..])? {
            0 => break,
            n => filled += n,
        }
    }
    Ok(filled)
}

/// `SystemTime` → "2026-10-16T08:12:00Z" (UTC, Sekundengenau), ohne Zusatz-Crate.
pub fn iso8601_utc(t: SystemTime) -> String {
    let secs = t
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    let (days, rem) = (secs.div_euclid(86_400), secs.rem_euclid(86_400));
    let (y, m, d) = civil_from_days(days);
    format!(
        "{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}Z",
        rem / 3600,
        rem / 60 % 60,
        rem % 60
    )
}

/// Tage seit 1970-01-01 → (Jahr, Monat, Tag); Algorithmus von Howard Hinnant.
fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (yoe + era * 400 + i64::from(m <= 2), m, d)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn iso_dates() {
        assert_eq!(iso8601_utc(UNIX_EPOCH), "1970-01-01T00:00:00Z");
        assert_eq!(
            iso8601_utc(UNIX_EPOCH + Duration::from_secs(951_782_400)),
            "2000-02-29T00:00:00Z"
        );
        assert_eq!(
            iso8601_utc(UNIX_EPOCH + Duration::from_secs(1_792_141_920)),
            "2026-10-16T09:12:00Z"
        );
    }

    #[test]
    fn fingerprint_depends_on_content_and_is_stable() {
        let dir = tempfile::tempdir().unwrap();
        let a = dir.path().join("a.bin");
        let b = dir.path().join("b.bin");
        let big: Vec<u8> = (0..3 * CHUNK as usize).map(|i| (i % 251) as u8).collect();
        std::fs::write(&a, &big).unwrap();
        let mut changed = big.clone();
        *changed.last_mut().unwrap() ^= 0xff; // nur das letzte Byte anders
        std::fs::write(&b, &changed).unwrap();

        let fa = fingerprint(&a).unwrap();
        assert_eq!(fa.size, 3 * CHUNK);
        assert_eq!(fa.partial_hash.len(), 16);
        assert_eq!(fingerprint(&a).unwrap(), fa);
        assert_ne!(fingerprint(&b).unwrap().partial_hash, fa.partial_hash);
    }

    #[test]
    fn small_files_work() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("tiny.bin");
        std::fs::write(&p, b"abc").unwrap();
        assert_eq!(fingerprint(&p).unwrap().size, 3);
    }
}
