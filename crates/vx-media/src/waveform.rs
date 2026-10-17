//! Waveform-Daten für die Timeline aus der Vorschau-WAV (48 kHz, 16 bit).
//!
//! Format `.vxpk` (Version 2), Little Endian:
//! ```text
//! "VXPK" | u8 Version=2 | u8 Kanäle | u16 Abschnitte pro Sekunde | u32 Anzahl Abschnitte
//! danach je Abschnitt und Kanal: i8 Minimum, i8 Maximum, u8 RMS
//! ```
//! Minimum/Maximum zeigen die echte (auch asymmetrische) Form, RMS die gefühlte Lautheit.
//! Werte sind auf ±127 bzw. 0..255 skaliert (Vollaussteuerung = 127 bzw. 255).
//! 400 Abschnitte/s reichen bis zur stärksten Timeline-Zoomstufe (~2 px pro Abschnitt).

use std::fs::File;
use std::io::{BufReader, Read, Seek, SeekFrom};
use std::path::Path;

pub const BUCKETS_PER_SECOND: u16 = 400;
pub const FORMAT_VERSION: u8 = 2;
const HEADER_LEN: usize = 12;

#[derive(Debug, thiserror::Error)]
pub enum WaveformError {
    #[error("Datei-Fehler: {0}")]
    Io(#[from] std::io::Error),
    #[error("Keine gültige 16-bit-WAV-Datei")]
    NotWav,
}

struct WavFormat {
    channels: u16,
    sample_rate: u32,
    data_len: u64,
}

/// Liest den WAV-Kopf bis zum Beginn der Sample-Daten.
fn read_header(r: &mut (impl Read + Seek)) -> Result<WavFormat, WaveformError> {
    let mut riff = [0u8; 12];
    r.read_exact(&mut riff)?;
    if &riff[0..4] != b"RIFF" || &riff[8..12] != b"WAVE" {
        return Err(WaveformError::NotWav);
    }
    let mut format: Option<(u16, u32, u16)> = None;
    loop {
        let mut chunk = [0u8; 8];
        r.read_exact(&mut chunk)?;
        let size = u32::from_le_bytes([chunk[4], chunk[5], chunk[6], chunk[7]]) as u64;
        match &chunk[0..4] {
            b"fmt " => {
                let mut fmt = vec![0u8; size as usize];
                r.read_exact(&mut fmt)?;
                if fmt.len() < 16 {
                    return Err(WaveformError::NotWav);
                }
                let channels = u16::from_le_bytes([fmt[2], fmt[3]]);
                let rate = u32::from_le_bytes([fmt[4], fmt[5], fmt[6], fmt[7]]);
                let bits = u16::from_le_bytes([fmt[14], fmt[15]]);
                format = Some((channels, rate, bits));
            }
            b"data" => {
                let (channels, sample_rate, bits) = format.ok_or(WaveformError::NotWav)?;
                if bits != 16 || channels == 0 || sample_rate == 0 {
                    return Err(WaveformError::NotWav);
                }
                return Ok(WavFormat {
                    channels,
                    sample_rate,
                    data_len: size,
                });
            }
            // Unbekannte Blöcke (LIST, …) überspringen; Blockgrößen sind auf gerade Bytes aufgefüllt.
            _ => {
                r.seek(SeekFrom::Current((size + (size & 1)) as i64))?;
            }
        }
    }
}

/// i16 → ±127 (gerundet, symmetrisch).
fn to_i8(v: i32) -> i8 {
    ((v * 127 + if v >= 0 { 16_383 } else { -16_383 }) / 32_767).clamp(-127, 127) as i8
}

/// Berechnet die Waveform-Datei (Kopf + Daten) einer WAV-Datei.
pub fn compute_waveform(wav: &Path) -> Result<Vec<u8>, WaveformError> {
    let mut r = BufReader::new(File::open(wav)?);
    let fmt = read_header(&mut r)?;
    let ch = fmt.channels as usize;
    let frame_bytes = 2 * ch;
    let per_bucket = (fmt.sample_rate / BUCKETS_PER_SECOND as u32).max(1) as usize;
    let total_frames = fmt.data_len as usize / frame_bytes;
    let buckets = total_frames.div_ceil(per_bucket);

    let mut out = Vec::with_capacity(HEADER_LEN + buckets * ch * 3);
    out.extend(b"VXPK");
    out.push(FORMAT_VERSION);
    out.push(ch as u8);
    out.extend(BUCKETS_PER_SECOND.to_le_bytes());
    out.extend((buckets as u32).to_le_bytes());

    let mut buf = vec![0u8; per_bucket * frame_bytes];
    let mut remaining = total_frames * frame_bytes;
    let mut written = 0;
    while remaining > 0 && written < buckets {
        let want = buf.len().min(remaining);
        let got = read_fill(&mut r, &mut buf[..want])?;
        let got = got - got % frame_bytes;
        if got == 0 {
            break;
        }
        remaining -= got;
        let frames = got / frame_bytes;
        for c in 0..ch {
            let (mut min, mut max, mut sum_sq) = (i32::MAX, i32::MIN, 0f64);
            for f in 0..frames {
                let o = f * frame_bytes + c * 2;
                let v = i16::from_le_bytes([buf[o], buf[o + 1]]) as i32;
                min = min.min(v);
                max = max.max(v);
                sum_sq += (v as f64) * (v as f64);
            }
            let rms = (sum_sq / frames as f64).sqrt() / 32_768.0;
            out.push(to_i8(min) as u8);
            out.push(to_i8(max) as u8);
            out.push((rms * 255.0).round().clamp(0.0, 255.0) as u8);
        }
        written += 1;
    }
    // Falls die WAV kürzer war als angegeben: Anzahl im Kopf korrigieren.
    out[8..12].copy_from_slice(&(written as u32).to_le_bytes());
    out.truncate(HEADER_LEN + written * ch * 3);
    Ok(out)
}

fn read_fill(r: &mut impl Read, buf: &mut [u8]) -> std::io::Result<usize> {
    let mut filled = 0;
    while filled < buf.len() {
        match r.read(&mut buf[filled..])? {
            0 => break,
            n => filled += n,
        }
    }
    Ok(filled)
}

/// Schreibt die Waveform-Datei atomar (Temp-Datei + Umbenennen).
pub fn write_waveform(wav: &Path, out: &Path) -> Result<(), WaveformError> {
    let data = compute_waveform(wav)?;
    let tmp = out.with_extension("tmp");
    std::fs::write(&tmp, &data)?;
    std::fs::rename(&tmp, out)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Minimale 16-bit-Stereo-WAV mit einem LIST-Block vor den Daten (wie ffmpeg sie schreibt).
    fn wav(samples: &[(i16, i16)], rate: u32) -> Vec<u8> {
        let data: Vec<u8> = samples
            .iter()
            .flat_map(|(l, r)| [l.to_le_bytes(), r.to_le_bytes()].concat())
            .collect();
        let mut v = Vec::new();
        v.extend(b"RIFF");
        v.extend(((36 + 12 + data.len()) as u32).to_le_bytes());
        v.extend(b"WAVEfmt ");
        v.extend(16u32.to_le_bytes());
        v.extend(1u16.to_le_bytes());
        v.extend(2u16.to_le_bytes());
        v.extend(rate.to_le_bytes());
        v.extend((rate * 4).to_le_bytes());
        v.extend(4u16.to_le_bytes());
        v.extend(16u16.to_le_bytes());
        v.extend(b"LIST");
        v.extend(4u32.to_le_bytes());
        v.extend(b"INFO");
        v.extend(b"data");
        v.extend((data.len() as u32).to_le_bytes());
        v.extend(data);
        v
    }

    fn compute(samples: &[(i16, i16)]) -> Vec<u8> {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("t.wav");
        std::fs::write(&p, wav(samples, 48_000)).unwrap();
        compute_waveform(&p).unwrap()
    }

    #[test]
    fn header_and_bucket_count() {
        let per = 48_000 / BUCKETS_PER_SECOND as usize; // 120 Frames
        let w = compute(&vec![(0, 0); per * 3 + 10]);
        assert_eq!(&w[0..4], b"VXPK");
        assert_eq!((w[4], w[5]), (2, 2));
        assert_eq!(u16::from_le_bytes([w[6], w[7]]), 400);
        assert_eq!(u32::from_le_bytes([w[8], w[9], w[10], w[11]]), 4);
        assert_eq!(w.len(), 12 + 4 * 2 * 3);
    }

    #[test]
    fn min_max_rms_per_channel() {
        let per = 48_000 / BUCKETS_PER_SECOND as usize;
        let mut s = vec![(0i16, 0i16); per * 2];
        // Abschnitt 0: links asymmetrisch (+16384 / -8192), rechts still
        s[3] = (16_384, 0);
        s[4] = (-8_192, 0);
        // Abschnitt 1: rechts Rechteck mit voller Aussteuerung → RMS = 255
        for (i, item) in s.iter_mut().enumerate().skip(per) {
            item.1 = if i % 2 == 0 { 32_767 } else { -32_768 };
        }
        let w = compute(&s);
        let b = |bucket: usize, ch: usize| {
            let o = 12 + (bucket * 2 + ch) * 3;
            (w[o] as i8, w[o + 1] as i8, w[o + 2])
        };
        assert_eq!((b(0, 0).0, b(0, 0).1), (-32, 64)); // -8192 → -32, +16384 → 64
        assert_eq!(b(0, 1), (0, 0, 0));
        assert_eq!((b(1, 1).0, b(1, 1).1, b(1, 1).2), (-127, 127, 255));
    }

    #[test]
    fn rejects_non_wav() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("x.wav");
        std::fs::write(&p, b"kein wav").unwrap();
        assert!(compute_waveform(&p).is_err());
    }
}
