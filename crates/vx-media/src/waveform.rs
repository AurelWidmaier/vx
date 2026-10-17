//! Waveform-Daten für die Timeline aus der Vorschau-WAV (48 kHz, 16 bit).
//!
//! Format `.vxpk` (Version 3) = Peak-Pyramide, Little Endian:
//! ```text
//! "VXPK" | u8 Version=3 | u8 Kanäle | u16 0 | u32 Abtastrate | u32 Frames gesamt | u8 Stufen | 3 × u8 0
//! je Stufe: u32 Samples pro Peak | u32 Anzahl Peaks | u32 Byte-Offset der Daten (ab Dateianfang)
//! Daten je Stufe: je Peak und Kanal i16 Minimum, i16 Maximum
//! ```
//! Die Timeline wählt die Stufe passend zum Zoom und fasst pro Säule neu zusammen (Maximum),
//! statt eine Grafik zu strecken. 16 bit statt 8 bit: leise Passagen bleiben auch in dB-Darstellung
//! fein aufgelöst. Feinste Stufe 64 Samples (750 Peaks/s bei 48 kHz) reicht für den stärksten Zoom
//! auch bei 0,25× Tempo.

use std::fs::File;
use std::io::{BufReader, Read, Seek, SeekFrom};
use std::path::Path;

pub const FORMAT_VERSION: u8 = 3;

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

/// Samples pro Peak je Stufe (jeweils ×4).
pub const LEVELS: [u32; 6] = [64, 256, 1024, 4096, 16_384, 65_536];

/// Berechnet die Waveform-Datei (Kopf + Pyramide) einer WAV-Datei.
pub fn compute_waveform(wav: &Path) -> Result<Vec<u8>, WaveformError> {
    let mut r = BufReader::new(File::open(wav)?);
    let fmt = read_header(&mut r)?;
    let ch = fmt.channels as usize;
    let frame_bytes = 2 * ch;
    let per_peak = LEVELS[0] as usize;
    let total_frames = fmt.data_len as usize / frame_bytes;

    // Feinste Stufe direkt aus den Samples: [min, max] je Kanal.
    let mut base: Vec<[i16; 2]> = Vec::with_capacity(total_frames.div_ceil(per_peak) * ch);
    let mut buf = vec![0u8; per_peak * frame_bytes * 256];
    let mut remaining = total_frames * frame_bytes;
    let mut frames_read = 0usize;
    while remaining > 0 {
        let want = buf.len().min(remaining);
        let got = read_fill(&mut r, &mut buf[..want])?;
        let got = got - got % frame_bytes;
        if got == 0 {
            break;
        }
        remaining -= got;
        frames_read += got / frame_bytes;
        for chunk in buf[..got].chunks(per_peak * frame_bytes) {
            let frames = chunk.len() / frame_bytes;
            for c in 0..ch {
                let (mut min, mut max) = (i16::MAX, i16::MIN);
                for f in 0..frames {
                    let o = f * frame_bytes + c * 2;
                    let v = i16::from_le_bytes([chunk[o], chunk[o + 1]]);
                    min = min.min(v);
                    max = max.max(v);
                }
                base.push([min, max]);
            }
        }
    }

    // Gröbere Stufen: je 4 Peaks der vorigen Stufe zusammenfassen.
    let mut levels: Vec<Vec<[i16; 2]>> = vec![base];
    for _ in 1..LEVELS.len() {
        let prev = levels.last().map_or(&[][..], Vec::as_slice);
        let count = (prev.len() / ch).div_ceil(4);
        let mut next = Vec::with_capacity(count * ch);
        for p in 0..count {
            for c in 0..ch {
                let mut v = [i16::MAX, i16::MIN];
                for q in p * 4..((p + 1) * 4).min(prev.len() / ch) {
                    let [lo, hi] = prev[q * ch + c];
                    v = [v[0].min(lo), v[1].max(hi)];
                }
                next.push(v);
            }
        }
        levels.push(next);
    }

    let table_len = 20 + 12 * LEVELS.len();
    let data_len: usize = levels.iter().map(|l| l.len() * 4).sum();
    let mut out = Vec::with_capacity(table_len + data_len);
    out.extend(b"VXPK");
    out.push(FORMAT_VERSION);
    out.push(ch as u8);
    out.extend(0u16.to_le_bytes());
    out.extend(fmt.sample_rate.to_le_bytes());
    out.extend((frames_read as u32).to_le_bytes());
    out.push(LEVELS.len() as u8);
    out.extend([0u8; 3]);
    let mut offset = table_len;
    for (spp, level) in LEVELS.iter().zip(&levels) {
        out.extend(spp.to_le_bytes());
        out.extend(((level.len() / ch.max(1)) as u32).to_le_bytes());
        out.extend((offset as u32).to_le_bytes());
        offset += level.len() * 4;
    }
    for level in &levels {
        for [lo, hi] in level {
            out.extend(lo.to_le_bytes());
            out.extend(hi.to_le_bytes());
        }
    }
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

    fn u32_at(w: &[u8], o: usize) -> u32 {
        u32::from_le_bytes([w[o], w[o + 1], w[o + 2], w[o + 3]])
    }

    /// (Samples pro Peak, Anzahl, Offset) der Stufe `l`.
    fn level(w: &[u8], l: usize) -> (u32, u32, usize) {
        let o = 20 + l * 12;
        (u32_at(w, o), u32_at(w, o + 4), u32_at(w, o + 8) as usize)
    }

    fn peak(w: &[u8], l: usize, index: usize, ch: usize) -> (i16, i16) {
        let o = level(w, l).2 + (index * 2 + ch) * 4;
        (
            i16::from_le_bytes([w[o], w[o + 1]]),
            i16::from_le_bytes([w[o + 2], w[o + 3]]),
        )
    }

    #[test]
    fn header_and_pyramid_counts() {
        let w = compute(&vec![(0, 0); 64 * 9 + 10]);
        assert_eq!(&w[0..4], b"VXPK");
        assert_eq!((w[4], w[5]), (3, 2));
        assert_eq!(u32_at(&w, 8), 48_000);
        assert_eq!(u32_at(&w, 12), 64 * 9 + 10);
        assert_eq!(w[16] as usize, LEVELS.len());
        assert_eq!(level(&w, 0).0, 64);
        assert_eq!(level(&w, 0).1, 10); // 9 volle + 1 angefangener Peak
        assert_eq!(level(&w, 1).1, 3); // ceil(10 / 4)
        assert_eq!(level(&w, 5).1, 1);
        let (_, count, offset) = level(&w, 5);
        assert_eq!(w.len(), offset + count as usize * 2 * 4);
    }

    #[test]
    fn min_max_per_channel_and_level() {
        let mut s = vec![(0i16, 0i16); 64 * 8];
        // Peak 0: links asymmetrisch, rechts still
        s[3] = (16_384, 0);
        s[4] = (-8_192, 0);
        // Peak 5: rechts volle Aussteuerung
        s[64 * 5 + 1].1 = 32_767;
        s[64 * 5 + 2].1 = -32_768;
        let w = compute(&s);
        assert_eq!(peak(&w, 0, 0, 0), (-8_192, 16_384));
        assert_eq!(peak(&w, 0, 0, 1), (0, 0));
        assert_eq!(peak(&w, 0, 5, 1), (-32_768, 32_767));
        // Stufe 1 fasst Peaks 0–3 bzw. 4–7 zusammen.
        assert_eq!(peak(&w, 1, 0, 0), (-8_192, 16_384));
        assert_eq!(peak(&w, 1, 1, 1), (-32_768, 32_767));
        assert_eq!(peak(&w, 1, 1, 0), (0, 0));
    }

    #[test]
    fn rejects_non_wav() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("x.wav");
        std::fs::write(&p, b"kein wav").unwrap();
        assert!(compute_waveform(&p).is_err());
    }
}
