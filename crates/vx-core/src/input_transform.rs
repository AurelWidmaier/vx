//! Eingabe-Transformation (Effekt `core.colorspace`): bringt Kamera-Log, HDR (HLG/PQ) und sRGB in den
//! Arbeitsraum (lineares Rec.709, Szene: 18 % Grau = 0,18). Drei Teile, alle hier EINMAL gerechnet und
//! im Shader `effects/core.colorspace/colorspace.wgsl` gespiegelt:
//!
//! 1. Linearisierung (inverse Kennlinie des Profils),
//! 2. Gamut-Matrix → Rec.709 (aus den Primärfarben berechnet, alle Profile D65 → keine Adaption),
//! 3. Ausgabe: „Technisch“ (reine Umrechnung, optional Lichter weich abrollen) oder „Standardkurve“
//!    (eigene Filmkurve, 18 % Grau bleibt).
//!
//! Eingang ist der Signalwert `v` aus dem Eingangs-Pass (voller Bereich nach YUV → RGB, also
//! (Code − 64) / 876 bei 10-bit-Videobereich). Die meisten Log-Kennlinien sind auf den normierten
//! 10-bit-Code `cv = Code / 1023` definiert: `cv = v · 876/1023 + 64/1023`.
//!
//! Quellen (Herstellerdokumente; Abweichungen siehe Kommentar je Kennlinie):
//! - Sony: Technical Summary for S-Gamut3.Cine/S-Log3 and S-Gamut3/S-Log3; S-Log2 Technical Paper
//! - Panasonic: VARICAM V-Log/V-Gamut Reference Manual (2014), Abschnitt 3.3 + 4.1
//! - Canon: Input Transform Version 202007 (IDT, Canon Log 2/3 v1.2)
//! - ARRI: ALEXA Log C Curve – Usage in VFX (2012, SUP 3.x, EI 800); ARRI LogC4 Specification (2022) 4.1.2, 4.2
//! - DJI: White Paper on D-Log and D-Gamut (2017)
//! - Fujifilm: F-Log Data Sheet Ver.1.1, F-Log2 Data Sheet Ver.1.0, Abschnitt 2-3
//! - Nikon: N-Log Specification Document 1.0.0 (2018), Abschnitt 2 + 3
//! - Apple: Apple Log Profile White Paper (2023)
//! - ITU-R BT.2100 (HLG, PQ), BT.2408 (Referenzweiß), IEC 61966-2-1 (sRGB), ITU-R BT.1886
//!
//! Geprüft gegen colour-science 0.4.7 (`fixtures/input-transforms.json`, erzeugt mit
//! `scripts/gen-input-transform-fixture.py`).

use crate::model::ParamValue;

pub const INPUT_EFFECT: &str = "core.colorspace";

/// Kennlinie (Index = Wert im Shader, nie umsortieren).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[repr(u32)]
pub enum Curve {
    Rec709 = 0,
    Srgb = 1,
    SLog3 = 2,
    SLog2 = 3,
    VLog = 4,
    CLog2 = 5,
    CLog3 = 6,
    LogC3 = 7,
    LogC4 = 8,
    DLog = 9,
    FLog = 10,
    FLog2 = 11,
    NLog = 12,
    AppleLog = 13,
    Hlg = 14,
    Pq = 15,
}

/// Primärfarben (CIE 1931 xy) R, G, B; Weißpunkt immer D65.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Gamut(pub [[f64; 2]; 3]);

pub const D65: [f64; 2] = [0.3127, 0.3290];
pub const REC709: Gamut = Gamut([[0.64, 0.33], [0.30, 0.60], [0.15, 0.06]]);
pub const REC2020: Gamut = Gamut([[0.708, 0.292], [0.170, 0.797], [0.131, 0.046]]);
/// S-Gamut und S-Gamut3 haben dieselben Primärfarben.
pub const S_GAMUT3: Gamut = Gamut([[0.730, 0.280], [0.140, 0.855], [0.100, -0.050]]);
pub const S_GAMUT3_CINE: Gamut = Gamut([[0.766, 0.275], [0.225, 0.800], [0.089, -0.087]]);
pub const V_GAMUT: Gamut = Gamut([[0.730, 0.280], [0.165, 0.840], [0.100, -0.030]]);
pub const CINEMA_GAMUT: Gamut = Gamut([[0.740, 0.270], [0.170, 1.140], [0.080, -0.100]]);
pub const AWG3: Gamut = Gamut([[0.6840, 0.3130], [0.2210, 0.8480], [0.0861, -0.1020]]);
pub const AWG4: Gamut = Gamut([[0.7347, 0.2653], [0.1424, 0.8576], [0.0991, -0.0308]]);
pub const D_GAMUT: Gamut = Gamut([[0.71, 0.31], [0.21, 0.88], [0.09, -0.08]]);

/// Eingebautes Profil. `id` ist der gespeicherte Wert von `profile` (nie ändern).
#[derive(Debug, Clone, Copy)]
pub struct Profile {
    pub id: &'static str,
    pub curve: Curve,
    pub gamut: Gamut,
    /// Szenenbezogen (Log/HLG/PQ): Standardkurve sinnvoll, ohne Eingabe wirkt das Bild flach.
    pub scene: bool,
}

pub const PROFILES: &[Profile] = &[
    p("rec709", Curve::Rec709, REC709, false),
    p("srgb", Curve::Srgb, REC709, false),
    p("slog3-sgamut3cine", Curve::SLog3, S_GAMUT3_CINE, true),
    p("slog3-sgamut3", Curve::SLog3, S_GAMUT3, true),
    p("slog2-sgamut", Curve::SLog2, S_GAMUT3, true),
    p("vlog-vgamut", Curve::VLog, V_GAMUT, true),
    p("clog2-cinemagamut", Curve::CLog2, CINEMA_GAMUT, true),
    p("clog3-cinemagamut", Curve::CLog3, CINEMA_GAMUT, true),
    p("logc3-awg3", Curve::LogC3, AWG3, true),
    p("logc4-awg4", Curve::LogC4, AWG4, true),
    p("dlog-dgamut", Curve::DLog, D_GAMUT, true),
    p("flog-fgamut", Curve::FLog, REC2020, true),
    p("flog2-fgamut", Curve::FLog2, REC2020, true),
    p("nlog-ngamut", Curve::NLog, REC2020, true),
    p("applelog-rec2020", Curve::AppleLog, REC2020, true),
    p("hlg-rec2020", Curve::Hlg, REC2020, true),
    p("pq-rec2020", Curve::Pq, REC2020, true),
];

const fn p(id: &'static str, curve: Curve, gamut: Gamut, scene: bool) -> Profile {
    Profile {
        id,
        curve,
        gamut,
        scene,
    }
}

pub fn profile(id: &str) -> Option<&'static Profile> {
    PROFILES.iter().find(|p| p.id == id)
}

/// Besondere Werte von `profile` neben den eingebauten IDs.
pub const PROFILE_NONE: &str = "none";
pub const PROFILE_AUTO: &str = "auto";
pub const PROFILE_LUT: &str = "lut";

// ---------------------------------------------------------------------------
// 1. Linearisierung
// ---------------------------------------------------------------------------

fn cv_of(v: f64) -> f64 {
    v * 876.0 / 1023.0 + 64.0 / 1023.0
}

fn pow10(x: f64) -> f64 {
    10f64.powf(x)
}

/// Signal `v` → linear (Szene, Reflexion: 0,18 = 18 % Grau).
pub fn decode(curve: Curve, v: f64) -> f64 {
    let cv = cv_of(v);
    match curve {
        Curve::Rec709 => rec709_to_linear(v),
        Curve::Srgb => srgb_to_working(v),
        // Sony S-Log3, Technical Summary: Code → Reflexion.
        Curve::SLog3 => {
            if cv >= 171.210_294_692_9 / 1023.0 {
                pow10((cv * 1023.0 - 420.0) / 261.5) * (0.18 + 0.01) - 0.01
            } else {
                (cv * 1023.0 - 95.0) * 0.01125 / (171.210_294_692_9 - 95.0)
            }
        }
        // Sony S-Log2: S-Log auf vollem Bereich (= v), Reflexion · 0,9, Skalierung 219/155.
        Curve::SLog2 => {
            let x = if v >= 0.030_001_222_851_889_303 {
                pow10((v - 0.616_596 - 0.03) / 0.432_699) - 0.037_584
            } else {
                (v - 0.030_001_222_851_889_303) / 5.0
            };
            x * 0.9 * 219.0 / 155.0
        }
        // Panasonic V-Log 3.3: in = Code/1023.
        Curve::VLog => {
            if cv < 0.181 {
                (cv - 0.125) / 5.6
            } else {
                pow10((cv - 0.598_206) / 0.241_514) - 0.008_73
            }
        }
        // Canon Log 2 (IDT v1.2), Reflexion = IRE · 0,9.
        Curve::CLog2 => {
            let k = 0.092_864_125;
            let x = if cv < k {
                -(pow10((k - cv) / 0.241_360_77) - 1.0) / 87.099_375_46
            } else {
                (pow10((cv - k) / 0.241_360_77) - 1.0) / 87.099_375_46
            };
            x * 0.9
        }
        // Canon Log 3 (IDT v1.2).
        Curve::CLog3 => {
            let x = if cv < 0.097_465_473 {
                -(pow10((0.127_839_01 - cv) / 0.367_268_45) - 1.0) / 14.983_25
            } else if cv <= 0.152_778_91 {
                (cv - 0.125_122_19) / 1.975_479_8
            } else {
                (pow10((cv - 0.122_405_37) / 0.367_268_45) - 1.0) / 14.983_25
            };
            x * 0.9
        }
        // ARRI LogC3, SUP 3.x, EI 800, „Linear Scene Exposure Factor“.
        Curve::LogC3 => {
            let (cut, a, b, c, d, e, f) = (
                0.010_591, 5.555_556, 0.052_272, 0.247_19, 0.385_537, 5.367_655, 0.092_809,
            );
            if cv > e * cut + f {
                (pow10((cv - d) / c) - b) / a
            } else {
                (cv - f) / e
            }
        }
        // ARRI LogC4 Specification 4.1.2 (Konstanten aus 2a–2c, Anhang A).
        Curve::LogC4 => {
            let a = (2f64.powi(18) - 16.0) / 117.45;
            let b = (1023.0 - 95.0) / 1023.0;
            let c = 95.0 / 1023.0;
            let s = (7.0 * 2f64.ln() * 2f64.powf(7.0 - 14.0 * c / b)) / (a * b);
            let t = (2f64.powf(14.0 * (-c / b) + 6.0) - 64.0) / a;
            if cv < 0.0 {
                cv * s + t
            } else {
                (2f64.powf(14.0 * (cv - c) / b + 6.0) - 64.0) / a
            }
        }
        // DJI D-Log White Paper: Rückwandlung.
        Curve::DLog => {
            if cv <= 0.14 {
                (cv - 0.0929) / 6.025
            } else {
                (pow10(3.896_16 * cv - 2.277_52) - 0.0108) / 0.9892
            }
        }
        // Fujifilm F-Log Data Sheet 1.1, 2-3.
        Curve::FLog => {
            let (a, b, c, d, e, f) = (
                0.555_556, 0.009_468, 0.344_676, 0.790_453, 8.735_631, 0.092_864,
            );
            if cv >= 0.100_537_775_223_865 {
                pow10((cv - d) / c) / a - b / a
            } else {
                (cv - f) / e
            }
        }
        // Fujifilm F-Log2 Data Sheet 1.0, 2-3.
        Curve::FLog2 => {
            let (a, b, c, d, e, f) = (
                5.555_556, 0.064_829, 0.245_281, 0.384_316, 8.799_461, 0.092_864,
            );
            if cv >= 0.100_686_685_370_811 {
                pow10((cv - d) / c) / a - b / a
            } else {
                (cv - f) / e
            }
        }
        // Nikon N-Log 2: x = 10-bit-Code.
        Curve::NLog => {
            let x = cv * 1023.0;
            if x < 452.0 {
                (x / 650.0).powi(3) - 0.0075
            } else {
                ((x - 619.0) / 150.0).exp()
            }
        }
        // Apple Log Profile: auf dem Signal (Videobereich normiert).
        Curve::AppleLog => {
            let (r0, rt, sigma, beta, gamma, delta) = (
                -0.056_410_88,
                0.01,
                47.287_112_36,
                0.009_640_52,
                0.085_504_79,
                0.693_369_45,
            );
            let pt = sigma * (rt - r0) * (rt - r0);
            if v >= pt {
                2f64.powf((v - delta) / gamma) - beta
            } else if v >= 0.0 {
                (v / sigma).sqrt() + r0
            } else {
                r0
            }
        }
        // BT.2100 HLG, inverse OETF (Szenenlicht, keine OOTF); 75 % Signal = Referenzweiß
        // (BT.2408) → Reflexion 1,0, damit 18 % Grau wie bei Log bei 0,18 liegt.
        Curve::Hlg => hlg_inverse_oetf(v) / hlg_inverse_oetf(0.75),
        // BT.2100 PQ (ST 2084), Anzeigelicht in cd/m²; Referenzweiß 203 cd/m² (BT.2408) → 1,0.
        Curve::Pq => pq_eotf(v) / 203.0,
    }
}

fn hlg_inverse_oetf(e: f64) -> f64 {
    let a: f64 = 0.178_832_77;
    let b = 1.0 - 4.0 * a;
    let c = 0.5 - a * (4.0 * a).ln();
    if e <= 0.5 {
        e * e / 3.0
    } else {
        (((e - c) / a).exp() + b) / 12.0
    }
}

fn pq_eotf(e: f64) -> f64 {
    let m1 = 2610.0 / 16384.0;
    let m2 = 2523.0 / 4096.0 * 128.0;
    let c1 = 3424.0 / 4096.0;
    let c2 = 2413.0 / 4096.0 * 32.0;
    let c3 = 2392.0 / 4096.0 * 32.0;
    let p = e.max(0.0).powf(1.0 / m2);
    10000.0 * ((p - c1).max(0.0) / (c2 - c3 * p)).powf(1.0 / m1)
}

/// sRGB ist anzeigebezogen wie Rec.709: Umrechnung auf gleiche Anzeige (IEC 61966-2-1 EOTF →
/// BT.1886 Gamma 2,4 invers), dann in den Arbeitsraum wie jedes Rec.709-Signal.
fn srgb_to_working(v: f64) -> f64 {
    let display = if v <= 0.040_45 {
        v / 12.92
    } else {
        ((v.max(0.0) + 0.055) / 1.055).powf(2.4)
    };
    rec709_to_linear(display.powf(1.0 / 2.4))
}

/// Gleich wie `shaders/common.wgsl` (Eingangs-/Ausgabe-Pass).
pub fn rec709_to_linear(v: f64) -> f64 {
    if v < 0.081 {
        v / 4.5
    } else {
        ((v.max(0.0) + 0.099) / 1.099).powf(1.0 / 0.45)
    }
}

pub fn linear_to_rec709(l: f64) -> f64 {
    if l < 0.018 {
        l * 4.5
    } else {
        1.099 * l.max(0.0).powf(0.45) - 0.099
    }
}

// ---------------------------------------------------------------------------
// 2. Gamut
// ---------------------------------------------------------------------------

type M3 = [[f64; 3]; 3];

fn xyz_of(xy: [f64; 2]) -> [f64; 3] {
    [xy[0] / xy[1], 1.0, (1.0 - xy[0] - xy[1]) / xy[1]]
}

fn mul(a: &M3, b: &M3) -> M3 {
    let mut o = [[0.0; 3]; 3];
    for (i, row) in o.iter_mut().enumerate() {
        for (j, cell) in row.iter_mut().enumerate() {
            *cell = (0..3).map(|k| a[i][k] * b[k][j]).sum();
        }
    }
    o
}

fn invert(m: &M3) -> M3 {
    let [[a, b, c], [d, e, f], [g, h, i]] = *m;
    let det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
    let s = 1.0 / det;
    [
        [
            (e * i - f * h) * s,
            (c * h - b * i) * s,
            (b * f - c * e) * s,
        ],
        [
            (f * g - d * i) * s,
            (a * i - c * g) * s,
            (c * d - a * f) * s,
        ],
        [
            (d * h - e * g) * s,
            (b * g - a * h) * s,
            (a * e - b * d) * s,
        ],
    ]
}

/// RGB → XYZ aus Primärfarben und Weißpunkt (SMPTE RP 177).
pub fn rgb_to_xyz(g: &Gamut, white: [f64; 2]) -> M3 {
    let [r, gg, b] = g.0.map(xyz_of);
    let p = [
        [r[0], gg[0], b[0]],
        [r[1], gg[1], b[1]],
        [r[2], gg[2], b[2]],
    ];
    let w = xyz_of(white);
    let inv = invert(&p);
    let s: [f64; 3] = std::array::from_fn(|i| (0..3).map(|k| inv[i][k] * w[k]).sum());
    std::array::from_fn(|i| std::array::from_fn(|j| p[i][j] * s[j]))
}

/// Matrix (Zeilen) Kamera-RGB → lineares Rec.709, beide D65.
pub fn to_rec709(g: &Gamut) -> M3 {
    mul(&invert(&rgb_to_xyz(&REC709, D65)), &rgb_to_xyz(g, D65))
}

// ---------------------------------------------------------------------------
// 3. Ausgabe
// ---------------------------------------------------------------------------

/// Steilheit der Standardkurve im Grau-Bereich (Kontrast leicht über „technisch“).
const FILM_SLOPE: f64 = 1.1;

/// Standardkurve (eigene Filmkurve) je Kanal in Blenden um 18 % Grau: darunter Potenz
/// (Schatten etwas satter), darüber tanh-Schulter, die gegen 1,0 (= voller Ausgabewert) läuft und
/// nie hart abschneidet. Stetig differenzierbar bei Grau, monoton, 0,18 bleibt 0,18.
pub fn film_curve(l: f64) -> f64 {
    if l <= 0.0 {
        return 0.0;
    }
    let x = (l / 0.18).log2();
    let f = if x < 0.0 {
        FILM_SLOPE * x
    } else {
        let w = (1.0 / 0.18f64).log2();
        w * (FILM_SLOPE * x / w).tanh()
    };
    0.18 * 2f64.powf(f)
}

/// Technisch mit weichen Lichtern: bis 0,8 unverändert, darüber weich gegen 1 (wie bisher).
pub fn roll_off(x: f64) -> f64 {
    let k = 0.8;
    if x > k {
        k + (1.0 - k) * (1.0 - (-(x - k) / (1.0 - k)).exp())
    } else {
        x
    }
}

// ---------------------------------------------------------------------------
// Parameter → Uniforms und Bildpunkt-Rechnung (wie der Shader)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mode {
    /// Keine Umrechnung (Keine, Rec.709, Auto ohne Interpretation).
    Off = 0,
    Profile = 1,
    /// Eigene LUT (Datei als Ressource, tetraedrisch).
    Lut = 2,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct InputParams {
    pub mode: Mode,
    pub curve: Curve,
    pub matrix: M3,
    pub film: bool,
    pub intensity: f64,
    pub exposure: f64,
    pub soft: bool,
}

impl InputParams {
    /// Aus den Effekt-Parametern; `profile` muss schon aufgelöst sein (kein „auto“, siehe
    /// `resolve::input_effects`).
    pub fn from_fn(value: impl Fn(&str) -> Option<ParamValue>) -> Self {
        let text = |n: &str, d: &str| match value(n) {
            Some(ParamValue::Text(t)) => t,
            _ => d.to_string(),
        };
        let num = |n: &str, d: f64| match value(n) {
            Some(ParamValue::Number(x)) => x,
            _ => d,
        };
        let id = text("profile", PROFILE_NONE);
        let (mode, curve, gamut) = match profile(&id) {
            Some(p) if p.curve == Curve::Rec709 => (Mode::Off, Curve::Rec709, REC709),
            Some(p) => (Mode::Profile, p.curve, p.gamut),
            None if id == PROFILE_LUT => (Mode::Lut, Curve::Rec709, REC709),
            None => (Mode::Off, Curve::Rec709, REC709),
        };
        Self {
            mode,
            curve,
            matrix: to_rec709(&gamut),
            film: text("variant", "neutral") == "film",
            intensity: num("intensity", 1.0).clamp(0.0, 1.0),
            exposure: num("exposure", 0.0),
            soft: text("highlights", "soft") == "soft",
        }
    }

    /// Wirkt die Transformation überhaupt? (Sonst entfällt der Pass.)
    pub fn is_neutral(&self) -> bool {
        self.mode == Mode::Off || self.intensity <= 0.0
    }

    /// Uniforms des Shaders: 0 Modus, 1 Kennlinie, 2 Standardkurve, 3 Intensität, 4 Belichtung (EV),
    /// 5 Lichter weich, 6–7 frei, 8–19 Matrix-Zeilen (je vec4).
    pub fn pack(&self) -> Vec<f32> {
        let mut out = vec![
            self.mode as u32 as f32,
            self.curve as u32 as f32,
            f32::from(u8::from(self.film)),
            self.intensity as f32,
            self.exposure as f32,
            f32::from(u8::from(self.soft)),
            0.0,
            0.0,
        ];
        for row in self.matrix {
            out.extend([row[0] as f32, row[1] as f32, row[2] as f32, 0.0]);
        }
        out
    }

    /// Ein Bildpunkt im Arbeitsraum (linear) → Arbeitsraum. Ohne LUT (die rechnet `lut::sample_tetra`).
    pub fn apply(&self, c: [f64; 3]) -> [f64; 3] {
        if self.mode != Mode::Profile {
            return c;
        }
        let v = c.map(linear_to_rec709);
        let cam = v.map(|x| decode(self.curve, x));
        let m = &self.matrix;
        let lin: [f64; 3] =
            std::array::from_fn(|i| m[i][0] * cam[0] + m[i][1] * cam[1] + m[i][2] * cam[2]);
        let gain = 2f64.powf(self.exposure);
        let out = lin.map(|x| self.output((x * gain).max(0.0)));
        std::array::from_fn(|i| c[i] + (out[i] - c[i]) * self.intensity)
    }

    fn output(&self, x: f64) -> f64 {
        if self.film {
            film_curve(x)
        } else if self.soft {
            roll_off(x)
        } else {
            x
        }
    }
}

/// Effekt-Uniforms (`effects::pack_uniforms`).
pub fn pack(value: impl Fn(&str) -> Option<ParamValue>) -> Vec<f32> {
    InputParams::from_fn(value).pack()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Fixture {
        profiles: Vec<FixtureProfile>,
    }

    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct FixtureProfile {
        id: String,
        domain: String,
        primaries: [[f64; 2]; 3],
        to_rec709: [[f64; 3]; 3],
        samples: Vec<[f64; 2]>,
    }

    fn fixture() -> Fixture {
        serde_json::from_str(include_str!("../fixtures/input-transforms.json")).unwrap()
    }

    /// Fixture-Eingang (Code/1023 bzw. Signal) → Signal v.
    fn signal(domain: &str, x: f64) -> f64 {
        if domain == "code" {
            (x * 1023.0 - 64.0) / 876.0
        } else {
            x
        }
    }

    #[test]
    fn curves_match_reference() {
        for fp in fixture().profiles {
            let p = profile(&fp.id).unwrap_or_else(|| panic!("Profil {} fehlt", fp.id));
            for [x, y] in &fp.samples {
                let got = decode(p.curve, signal(&fp.domain, *x));
                // Absolut 1e-4, bei großen Werten (PQ bis 49) relativ.
                let tol = 1e-4 * y.abs().max(1.0);
                assert!((got - y).abs() <= tol, "{} bei {x}: {got} statt {y}", fp.id);
            }
        }
    }

    #[test]
    fn gamuts_match_reference() {
        for fp in fixture().profiles {
            let p = profile(&fp.id).unwrap();
            assert_eq!(p.gamut.0, fp.primaries, "{}", fp.id);
            // colour-science nimmt bei V-Gamut, AWG3 und D-Gamut die gerundeten Matrizen der
            // Hersteller (D-Gamut: 4 Stellen); wir rechnen aus den Primärfarben, damit Weiß exakt
            // Weiß bleibt. Abweichung höchstens 2e-4.
            let m = to_rec709(&p.gamut);
            for (got, want) in m.iter().flatten().zip(fp.to_rec709.iter().flatten()) {
                assert!((got - want).abs() < 2.5e-4, "{}: {got} statt {want}", fp.id);
            }
        }
    }

    /// Stützwerte aus den Herstellerdokumenten (10-bit-Code ↔ Reflexion).
    #[test]
    fn manufacturer_anchor_points() {
        let at = |c: Curve, code: f64| decode(c, (code - 64.0) / 876.0);
        let cases = [
            (Curve::SLog3, 420.0, 0.18),
            (Curve::SLog3, 95.0, 0.0),
            (Curve::VLog, 433.0, 0.18),
            (Curve::VLog, 128.0, 0.0),
            (Curve::DLog, 408.0, 0.18),
            (Curve::DLog, 95.0, 0.0),
            (Curve::FLog, 470.0, 0.18),
            (Curve::FLog, 95.0, 0.0),
            (Curve::FLog2, 400.0, 0.18),
            (Curve::FLog2, 95.0, 0.0),
            (Curve::LogC3, 400.0, 0.18),
        ];
        for (c, code, refl) in cases {
            // Die Dokumente nennen ganze Codes – der Rest ist Rundung (< ½ Code).
            let got = at(c, code);
            let step = (at(c, code + 0.5) - at(c, code - 0.5)).abs();
            assert!(
                (got - refl).abs() <= step,
                "{c:?} Code {code}: {got} statt {refl}"
            );
        }
        // N-Log: 18 % Grau liegt im kubischen Teil (y < 0,328); LogC4: Formel 2 vorwärts.
        assert!((at(Curve::NLog, 650.0 * (0.18f64 + 0.0075).cbrt()) - 0.18).abs() < 1e-9);
        let logc4_grey = ((2f64.powi(18) - 16.0) / 117.45 * 0.18 + 64.0).log2() - 6.0;
        let cv = logc4_grey / 14.0 * (1023.0 - 95.0) / 1023.0 + 95.0 / 1023.0;
        assert!((decode(Curve::LogC4, (cv * 1023.0 - 64.0) / 876.0) - 0.18).abs() < 1e-9);
    }

    #[test]
    fn slog3_round_trip() {
        // Sony-Vorwärtsformel (Reflexion → Code) gegen unsere Rückwandlung.
        let encode = |x: f64| {
            if x >= 0.011_250_00 {
                (420.0 + ((x + 0.01) / (0.18 + 0.01)).log10() * 261.5) / 1023.0
            } else {
                (x * (171.210_294_692_9 - 95.0) / 0.01125 + 95.0) / 1023.0
            }
        };
        for i in 0..200 {
            let x = -0.01 + i as f64 * 0.1;
            let cv = encode(x);
            let back = decode(Curve::SLog3, (cv * 1023.0 - 64.0) / 876.0);
            assert!((back - x).abs() < 1e-9 * x.abs().max(1.0), "{x} → {back}");
        }
    }

    #[test]
    fn matrices_keep_white() {
        for p in PROFILES {
            let m = to_rec709(&p.gamut);
            for row in m {
                assert!((row.iter().sum::<f64>() - 1.0).abs() < 1e-12, "{}", p.id);
            }
        }
    }

    #[test]
    fn rec709_is_identity_and_grey_stays_neutral() {
        let off =
            InputParams::from_fn(|n| (n == "profile").then(|| ParamValue::Text("rec709".into())));
        assert!(off.is_neutral());
        for p in PROFILES.iter().filter(|p| p.scene) {
            let ip = InputParams::from_fn(|n| match n {
                "profile" => Some(ParamValue::Text(p.id.into())),
                "variant" => Some(ParamValue::Text("film".into())),
                _ => None,
            });
            for g in [0.02, 0.1, 0.18, 0.4, 0.9] {
                let o = ip.apply([g; 3]);
                assert!(
                    (o[0] - o[1]).abs() < 1e-6 && (o[1] - o[2]).abs() < 1e-6,
                    "{}: Grau {g} → {o:?}",
                    p.id
                );
            }
        }
    }

    #[test]
    fn film_curve_keeps_grey_and_rolls_off() {
        assert!((film_curve(0.18) - 0.18).abs() < 1e-12);
        let mut last = 0.0;
        for i in 1..2000 {
            let y = film_curve(i as f64 * 0.01);
            assert!(y > last && y < 1.0);
            last = y;
        }
        assert!(film_curve(0.18 * 64.0) > 0.97);
    }

    #[test]
    fn srgb_matches_display() {
        // sRGB-Signal 0,5 → nach Rec.709-Ausgabe derselbe Anzeigewert bei Gamma 2,4.
        let w = srgb_to_working(0.5);
        let code = linear_to_rec709(w);
        let srgb_display = ((0.5 + 0.055) / 1.055f64).powf(2.4);
        assert!((code.powf(2.4) - srgb_display).abs() < 1e-9);
    }
}
