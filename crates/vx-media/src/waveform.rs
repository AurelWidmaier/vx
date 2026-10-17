//! Waveform-Spitzen für die Timeline aus der Vorschau-WAV (48 kHz, 16 bit, Stereo).
//!
//! Format der `.peaks`-Datei: pro Zeitabschnitt (1/`PEAKS_PER_SECOND` s) ein Byte = größter
//! Betrag beider Kanäle, 0..255 linear. Klein (6 KB pro Minute) und schnell zu zeichnen.

use std::fs::File;
use std::io::{BufReader, Read, Seek, SeekFrom};
use std::path::Path;

pub const PEAKS_PER_SECOND: u32 = 100;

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

/// Berechnet die Spitzenwerte einer WAV-Datei.
pub fn compute_peaks(wav: &Path) -> Result<Vec<u8>, WaveformError> {
    let mut r = BufReader::new(File::open(wav)?);
    let fmt = read_header(&mut r)?;
    let frame_bytes = 2 * fmt.channels as usize;
    let per_peak = (fmt.sample_rate / PEAKS_PER_SECOND).max(1) as usize;
    let mut peaks = Vec::with_capacity((fmt.data_len as usize / frame_bytes) / per_peak + 1);
    let mut buf = vec![0u8; per_peak * frame_bytes];
    let mut remaining = fmt.data_len as usize;
    while remaining >= frame_bytes {
        let want = buf.len().min(remaining - remaining % frame_bytes);
        let got = read_fill(&mut r, &mut buf[..want])?;
        if got == 0 {
            break;
        }
        remaining -= got;
        let max = buf[..got - got % 2]
            .as_chunks::<2>()
            .0
            .iter()
            .map(|b| i16::from_le_bytes(*b).unsigned_abs())
            .max()
            .unwrap_or(0);
        // Auf 0..255 runden (kaufmännisch); 32768 ist der größte Betrag eines i16.
        peaks.push(((max as u32 * 255 + 16_384) / 32_768) as u8);
        if got < want {
            break;
        }
    }
    Ok(peaks)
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

/// Schreibt die Spitzen atomar (Temp-Datei + Umbenennen).
pub fn write_peaks(wav: &Path, out: &Path) -> Result<(), WaveformError> {
    let peaks = compute_peaks(wav)?;
    let tmp = out.with_extension("tmp.peaks");
    std::fs::write(&tmp, &peaks)?;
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
        v.extend(1u16.to_le_bytes()); // PCM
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

    #[test]
    fn peaks_per_bucket_from_both_channels() {
        let rate = 48_000;
        let per = (rate / PEAKS_PER_SECOND) as usize; // 480 Frames pro Spitze
        let mut s = vec![(0i16, 0i16); per * 3 + 100];
        s[10] = (16_384, 0); // halbe Aussteuerung links im 1. Abschnitt
        s[per + 5] = (0, -32_768); // volle Aussteuerung rechts im 2.
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("t.wav");
        std::fs::write(&p, wav(&s, rate)).unwrap();
        let peaks = compute_peaks(&p).unwrap();
        assert_eq!(peaks.len(), 4); // 3 volle Abschnitte + Rest
        assert_eq!(peaks[0], 128);
        assert_eq!(peaks[1], 255);
        assert_eq!(peaks[2], 0);
    }

    #[test]
    fn rejects_non_wav() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("x.wav");
        std::fs::write(&p, b"kein wav").unwrap();
        assert!(compute_peaks(&p).is_err());
    }
}
