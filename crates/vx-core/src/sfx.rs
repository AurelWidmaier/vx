//! Eigene Soundeffekte (docs/PLAN-motion-v2.md, MG7): synthetisch nach den Rezepten der
//! Film-Spezifikation (Abschnitt 6, `sfx.py`), 48 kHz mono, deterministisch (eigener Zufall mit
//! festem Startwert je Sound). EINE Rechnung für die WAV-Datei (Tauri) und das Vorhören (WASM).

use std::f64::consts::PI;

pub const SAMPLE_RATE: u32 = 48_000;
const SR: f64 = SAMPLE_RATE as f64;

/// Ein Sound der Bibliothek „VX“.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct SfxSound {
    /// Kennung ohne Präfix (`whoosh`); in der App `vx.whoosh`.
    pub id: &'static str,
    pub de: &'static str,
    pub en: &'static str,
    /// Länge in Sekunden.
    pub duration: f64,
    /// Spitzenpegel (linear), wie im Film-Mix.
    pub level: f64,
    /// Anteil der Länge, an dem der Sound „sitzt“ (lautester Punkt): Platzierung legt diese Stelle
    /// auf das Ereignis. Whoosh/Riser 0,55, alles mit hartem Anfang 0.
    pub peak: f64,
}

pub const SOUNDS: [SfxSound; 7] = [
    SfxSound {
        id: "whoosh",
        de: "Whoosh",
        en: "Whoosh",
        duration: 0.45,
        level: 0.16,
        peak: 0.55,
    },
    SfxSound {
        id: "whoosh_s",
        de: "Whoosh kurz",
        en: "Whoosh short",
        duration: 0.30,
        level: 0.12,
        peak: 0.55,
    },
    SfxSound {
        id: "pop",
        de: "Pop",
        en: "Pop",
        duration: 0.14,
        level: 0.22,
        peak: 0.0,
    },
    SfxSound {
        id: "click",
        de: "Klick",
        en: "Click",
        duration: 0.035,
        level: 0.10,
        peak: 0.0,
    },
    SfxSound {
        id: "ding",
        de: "Ding",
        en: "Ding",
        duration: 0.9,
        level: 0.13,
        peak: 0.0,
    },
    SfxSound {
        id: "impact",
        de: "Einschlag",
        en: "Impact",
        duration: 0.7,
        level: 0.34,
        peak: 0.0,
    },
    SfxSound {
        id: "riser",
        de: "Riser",
        en: "Riser",
        duration: 0.8,
        level: 0.10,
        peak: 0.55,
    },
];

pub fn sound(id: &str) -> Option<&'static SfxSound> {
    SOUNDS.iter().find(|s| s.id == id)
}

/// Samples des Sounds (mono, 48 kHz, Spitze = `level`). Unbekannt → `None`.
pub fn synth(id: &str) -> Option<Vec<f32>> {
    let s = sound(id)?;
    let mut rng = Rng::new(seed(id));
    let raw = match id {
        "whoosh" => whoosh(&mut rng, s.duration, 500.0, 3500.0),
        "whoosh_s" => whoosh(&mut rng, s.duration, 900.0, 4500.0),
        "pop" => pop(s.duration),
        "click" => click(&mut rng, s.duration),
        "ding" => ding(s.duration),
        "impact" => impact(&mut rng, s.duration),
        "riser" => riser(&mut rng, s.duration),
        _ => return None,
    };
    Some(normalize(&raw, s.level))
}

/// Spitze auf `level` bringen.
fn normalize(x: &[f64], level: f64) -> Vec<f32> {
    let peak = x.iter().fold(0.0f64, |m, v| m.max(v.abs())).max(1e-9);
    x.iter().map(|v| (v / peak * level) as f32).collect()
}

fn seed(id: &str) -> u64 {
    // FNV-1a: fester Startwert je Sound, unabhängig von der Reihenfolge der Aufrufe.
    id.bytes().fold(0xcbf2_9ce4_8422_2325, |h, b| {
        (h ^ u64::from(b)).wrapping_mul(0x100_0000_01b3)
    })
}

/// Kleiner, deterministischer Zufall (SplitMix64) mit Normalverteilung (Box-Muller).
struct Rng(u64);

impl Rng {
    fn new(seed: u64) -> Self {
        Rng(seed)
    }
    fn next_u64(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9e37_79b9_7f4a_7c15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
        z ^ (z >> 31)
    }
    /// Gleichverteilt in (0, 1].
    fn uniform(&mut self) -> f64 {
        ((self.next_u64() >> 11) as f64 + 1.0) / (1u64 << 53) as f64
    }
    fn normal(&mut self) -> f64 {
        (-2.0 * self.uniform().ln()).sqrt() * (2.0 * PI * self.uniform()).cos()
    }
    fn noise(&mut self, n: usize) -> Vec<f64> {
        (0..n).map(|_| self.normal()).collect()
    }
}

fn samples(d: f64) -> usize {
    (d * SR) as usize
}

/// Hüllkurve: quadratischer Anstieg über `attack`, quadratisches Ausklingen über `release` (s).
fn env(n: usize, attack: f64, release: f64) -> Vec<f64> {
    let (a, r) = (samples(attack).min(n), samples(release).min(n));
    let mut e = vec![1.0; n];
    for (i, v) in e.iter_mut().enumerate().take(a) {
        *v = (i as f64 / (a.max(2) - 1) as f64).powi(2);
    }
    for k in 0..r {
        let i = n - r + k;
        e[i] *= (1.0 - k as f64 / (r.max(2) - 1) as f64).powi(2);
    }
    e
}

fn onepole_lp(x: &[f64], fc: f64) -> Vec<f64> {
    let a = (-2.0 * PI * fc / SR).exp();
    let mut acc = 0.0;
    x.iter()
        .map(|&v| {
            acc = (1.0 - a) * v + a * acc;
            acc
        })
        .collect()
}

/// Gleitender Bandpass: Differenz zweier Tiefpässe, Grenzfrequenz geometrisch f0 → f1.
fn bandsweep(noise: &[f64], f0: f64, f1: f64) -> Vec<f64> {
    let n = noise.len();
    let (mut a1, mut a2) = (0.0, 0.0);
    noise
        .iter()
        .enumerate()
        .map(|(i, &x)| {
            let t = if n > 1 {
                i as f64 / (n - 1) as f64
            } else {
                0.0
            };
            let fc = f0 * (f1 / f0).powf(t);
            let k1 = (-2.0 * PI * fc * 1.6 / SR).exp();
            let k2 = (-2.0 * PI * fc * 0.6 / SR).exp();
            a1 = (1.0 - k1) * x + k1 * a1;
            a2 = (1.0 - k2) * x + k2 * a2;
            a1 - a2
        })
        .collect()
}

fn time(n: usize) -> impl Iterator<Item = f64> {
    (0..n).map(|i| i as f64 / SR)
}

fn whoosh(rng: &mut Rng, d: f64, f0: f64, f1: f64) -> Vec<f64> {
    let n = samples(d);
    let x = bandsweep(&rng.noise(n), f0, f1);
    let e = env(n, d * 0.55, d * 0.45);
    x.iter().zip(e).map(|(a, b)| a * b).collect()
}

fn pop(d: f64) -> Vec<f64> {
    let n = samples(d);
    let e = env(n, 0.002, 0.02);
    let mut phase = 0.0;
    time(n)
        .zip(e)
        .map(|(t, e)| {
            phase += 2.0 * PI * (520.0 + 1300.0 * (-34.0 * t).exp()) / SR;
            phase.sin() * (-24.0 * t).exp() * e
        })
        .collect()
}

fn click(rng: &mut Rng, d: f64) -> Vec<f64> {
    let n = samples(d);
    let x: Vec<f64> = time(n).map(|t| rng.normal() * (-260.0 * t).exp()).collect();
    // Den Tick behalten, den Plopp darunter abziehen.
    let low = onepole_lp(&x, 1800.0);
    x.iter().zip(low).map(|(a, b)| a - b).collect()
}

fn ding(d: f64) -> Vec<f64> {
    let n = samples(d);
    let e = env(n, 0.003, 0.05);
    time(n)
        .zip(e)
        .map(|(t, e)| {
            let partial = |f: f64, decay: f64| (2.0 * PI * f * t).sin() * (-decay * t).exp();
            (partial(1568.0, 5.5) + 0.45 * partial(2349.0, 8.0) + 0.2 * partial(3136.0, 11.0)) * e
        })
        .collect()
}

fn impact(rng: &mut Rng, d: f64) -> Vec<f64> {
    let n = samples(d);
    let mut phase = 0.0;
    let body: Vec<f64> = time(n)
        .map(|t| {
            phase += 2.0 * PI * (46.0 + 110.0 * (-18.0 * t).exp()) / SR;
            phase.sin() * (-5.0 * t).exp()
        })
        .collect();
    let burst: Vec<f64> = time(n).map(|t| rng.normal() * (-40.0 * t).exp()).collect();
    let burst = onepole_lp(&burst, 2500.0);
    let peak = burst.iter().fold(0.0f64, |m, v| m.max(v.abs())).max(1e-9);
    let e = env(n, 0.001, 0.08);
    body.iter()
        .zip(&burst)
        .zip(e)
        .map(|((b, r), e)| (b + 0.6 * r / peak) * e)
        .collect()
}

fn riser(rng: &mut Rng, d: f64) -> Vec<f64> {
    let n = samples(d);
    let x = bandsweep(&rng.noise(n), 300.0, 6000.0);
    let e = env(n, 0.01, 0.04);
    x.iter()
        .zip(e)
        .enumerate()
        .map(|(i, (v, e))| v * (i as f64 / (n.max(2) - 1) as f64).powf(2.2) * e)
        .collect()
}

/// WAV-Datei (48 kHz, Stereo, 24 bit PCM) aus Mono-Samples – Dual-Mono wie überall in VX.
pub fn wav_bytes(samples: &[f32]) -> Vec<u8> {
    let frames = samples.len() as u32;
    let data_len = frames * 2 * 3;
    let mut out = Vec::with_capacity(44 + data_len as usize);
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&(36 + data_len).to_le_bytes());
    out.extend_from_slice(b"WAVEfmt ");
    out.extend_from_slice(&16u32.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes()); // PCM
    out.extend_from_slice(&2u16.to_le_bytes()); // Kanäle
    out.extend_from_slice(&SAMPLE_RATE.to_le_bytes());
    out.extend_from_slice(&(SAMPLE_RATE * 2 * 3).to_le_bytes());
    out.extend_from_slice(&6u16.to_le_bytes()); // Bytes je Bild
    out.extend_from_slice(&24u16.to_le_bytes());
    out.extend_from_slice(b"data");
    out.extend_from_slice(&data_len.to_le_bytes());
    for &s in samples {
        let v = (f64::from(s).clamp(-1.0, 1.0) * 8_388_607.0).round() as i32;
        let b = v.to_le_bytes();
        out.extend_from_slice(&b[..3]);
        out.extend_from_slice(&b[..3]);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_sound_has_its_length_and_level() {
        for s in SOUNDS {
            let x = synth(s.id).unwrap();
            assert_eq!(x.len(), samples(s.duration), "{}", s.id);
            let peak = x.iter().fold(0.0f32, |m, v| m.max(v.abs()));
            assert!((f64::from(peak) - s.level).abs() < 1e-6, "{}: {peak}", s.id);
            assert!(x.iter().all(|v| v.is_finite()));
        }
        assert_eq!(synth("nope"), None);
    }

    #[test]
    fn synthesis_is_deterministic() {
        assert_eq!(synth("whoosh"), synth("whoosh"));
        assert_ne!(
            synth("whoosh"),
            synth("riser").map(|mut v| {
                v.truncate(samples(0.45));
                v
            })
        );
    }

    #[test]
    fn whoosh_is_loudest_near_its_peak_mark_and_pop_starts_hard() {
        // Lautheit in 20-ms-Fenstern: das lauteste liegt bei ~55 % der Länge.
        let loudest = |x: &[f32]| {
            let w = samples(0.02);
            let rms: Vec<f32> = x
                .chunks(w)
                .map(|c| c.iter().map(|v| v * v).sum::<f32>())
                .collect();
            let i = rms
                .iter()
                .enumerate()
                .fold(0, |b, (i, v)| if *v > rms[b] { i } else { b });
            (i * w + w / 2) as f64 / x.len() as f64
        };
        let w = synth("whoosh").unwrap();
        assert!((loudest(&w) - 0.55).abs() < 0.12, "{}", loudest(&w));
        let p = synth("pop").unwrap();
        assert!(loudest(&p) < 0.2, "{}", loudest(&p));
    }

    #[test]
    fn wav_header_and_size() {
        let wav = wav_bytes(&[0.0, 0.5, -1.0]);
        assert_eq!(&wav[..4], b"RIFF");
        assert_eq!(&wav[8..16], b"WAVEfmt ");
        assert_eq!(wav.len(), 44 + 3 * 6);
        // -1.0 → kleinster 24-bit-Wert (+1), in beiden Kanälen
        assert_eq!(&wav[44 + 12..44 + 15], &(-8_388_607i32).to_le_bytes()[..3]);
    }
}
