//! Zeitrechnung von VX.
//!
//! Alle Zeiten im Projektmodell sind **Flicks**: ganze Zahlen mit 1 s = 705 600 000.
//! Jede gängige Bildrate (23,976 / 24 / 25 / 29,97 / 30 / 50 / 59,94 / 60 / 120 fps) und
//! jede gängige Abtastrate (44,1 / 48 / 96 kHz) teilt diese Zahl ohne Rest. Dadurch sind
//! Frame- und Sample-Grenzen exakte Ganzzahlen: kein Fließkomma-Drift, keine Bruchrechnung
//! im Modell. Rechnungen laufen intern in i128, damit auch lange Zeiten nicht überlaufen.
//!
//! In JavaScript sind Flicks bis 2^53 exakt darstellbar, das sind rund 147 Tage.

use serde::{Deserialize, Deserializer, Serialize, Serializer, de};
use std::fmt;
use std::ops::{Add, Neg, Sub};
use thiserror::Error;
use ts_rs::TS;

/// Flicks pro Sekunde (Konstante aus Facebooks „Flicks“-Einheit).
pub const FLICKS_PER_SECOND: i64 = 705_600_000;

/// Zeitpunkt oder Dauer in Flicks.
#[derive(
    Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Default, Serialize, Deserialize, TS,
)]
#[ts(export, type = "number")]
pub struct Flicks(pub i64);

impl Flicks {
    pub const ZERO: Flicks = Flicks(0);

    pub const fn from_seconds(seconds: i64) -> Flicks {
        Flicks(seconds * FLICKS_PER_SECOND)
    }

    /// `ticks * num / den` Sekunden, auf den nächsten Flick gerundet – z. B. Container-Zeitstempel
    /// (`duration_ts` mit `time_base` 1/15360). `den` muss > 0 sein.
    pub fn from_ticks(ticks: i64, num: i64, den: i64) -> Flicks {
        let n = ticks as i128 * num as i128 * FLICKS_PER_SECOND as i128;
        Flicks(div_round(n, den as i128, Rounding::Nearest) as i64)
    }

    /// Nur für Anzeige und Logs. Im Modell nie mit Float-Sekunden rechnen.
    pub fn as_seconds_f64(self) -> f64 {
        self.0 as f64 / FLICKS_PER_SECOND as f64
    }
}

impl Add for Flicks {
    type Output = Flicks;
    fn add(self, rhs: Flicks) -> Flicks {
        Flicks(self.0 + rhs.0)
    }
}

impl Sub for Flicks {
    type Output = Flicks;
    fn sub(self, rhs: Flicks) -> Flicks {
        Flicks(self.0 - rhs.0)
    }
}

impl Neg for Flicks {
    type Output = Flicks;
    fn neg(self) -> Flicks {
        Flicks(-self.0)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Error)]
pub enum TimeError {
    #[error("Nenner darf nicht 0 sein")]
    ZeroDenominator,
    #[error("Bildrate muss positiv sein, war {num}/{den}")]
    NonPositiveRate { num: i64, den: i64 },
}

/// Gekürzter Bruch mit positivem Nenner, z. B. Bildrate 30000/1001.
/// Wird als `{ "num": …, "den": … }` gespeichert und beim Laden geprüft und gekürzt.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, TS)]
#[ts(export)]
pub struct Rational {
    num: i64,
    den: i64,
}

impl<'de> Deserialize<'de> for Rational {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        #[derive(Deserialize)]
        struct Raw {
            num: i64,
            den: i64,
        }
        let raw = Raw::deserialize(deserializer)?;
        Rational::new(raw.num, raw.den).map_err(de::Error::custom)
    }
}

impl Rational {
    pub fn new(num: i64, den: i64) -> Result<Rational, TimeError> {
        if den == 0 {
            return Err(TimeError::ZeroDenominator);
        }
        let sign = if den < 0 { -1 } else { 1 };
        let g = gcd(num.unsigned_abs(), den.unsigned_abs()) as i64;
        Ok(Rational {
            num: sign * num / g,
            den: sign * den / g,
        })
    }

    pub const fn integer(n: i64) -> Rational {
        Rational { num: n, den: 1 }
    }

    pub const fn num(self) -> i64 {
        self.num
    }

    pub const fn den(self) -> i64 {
        self.den
    }

    pub fn as_f64(self) -> f64 {
        self.num as f64 / self.den as f64
    }
}

impl fmt::Display for Rational {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        if self.den == 1 {
            write!(f, "{}", self.num)
        } else {
            write!(f, "{}/{}", self.num, self.den)
        }
    }
}

fn gcd(mut a: u64, mut b: u64) -> u64 {
    while b != 0 {
        (a, b) = (b, a % b);
    }
    a.max(1)
}

/// Rundungsregel beim Umrechnen von Flicks in Frames.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Rounding {
    /// Frame, in dem der Zeitpunkt liegt (Standard für „welches Bild zeige ich?“).
    Floor,
    /// Nächstgelegene Frame-Grenze (Standard fürs Einrasten beim Bearbeiten).
    Nearest,
    Ceil,
}

/// Bildrate in Bildern pro Sekunde, als Bruch (30000/1001 = 29,97 fps). Immer > 0.
/// JSON-Form wie `Rational`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, TS)]
#[ts(export, as = "Rational")]
pub struct FrameRate(Rational);

impl Serialize for FrameRate {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        self.0.serialize(serializer)
    }
}

impl<'de> Deserialize<'de> for FrameRate {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let r = Rational::deserialize(deserializer)?;
        FrameRate::new(r.num, r.den).map_err(de::Error::custom)
    }
}

impl FrameRate {
    pub const FPS_24: FrameRate = FrameRate(Rational::integer(24));
    pub const FPS_25: FrameRate = FrameRate(Rational::integer(25));
    pub const FPS_30: FrameRate = FrameRate(Rational::integer(30));
    pub const FPS_50: FrameRate = FrameRate(Rational::integer(50));
    pub const FPS_60: FrameRate = FrameRate(Rational::integer(60));
    pub const FPS_23_976: FrameRate = FrameRate(Rational {
        num: 24000,
        den: 1001,
    });
    pub const FPS_29_97: FrameRate = FrameRate(Rational {
        num: 30000,
        den: 1001,
    });
    pub const FPS_59_94: FrameRate = FrameRate(Rational {
        num: 60000,
        den: 1001,
    });

    pub fn new(num: i64, den: i64) -> Result<FrameRate, TimeError> {
        let r = Rational::new(num, den)?;
        if r.num <= 0 {
            return Err(TimeError::NonPositiveRate { num, den });
        }
        Ok(FrameRate(r))
    }

    pub fn as_rational(self) -> Rational {
        self.0
    }

    /// True, wenn jede Frame-Grenze exakt auf einem ganzen Flick liegt.
    /// Gilt für alle Standard-Bildraten; exotische (z. B. gemessene VFR-Mittelwerte) runden.
    pub fn is_flick_exact(self) -> bool {
        (FLICKS_PER_SECOND as i128 * self.0.den as i128) % self.0.num as i128 == 0
    }

    /// Startzeit von Frame `frame`. Für flick-exakte Raten exakt, sonst auf den nächsten Flick gerundet.
    pub fn frame_to_flicks(self, frame: i64) -> Flicks {
        let n = frame as i128 * FLICKS_PER_SECOND as i128 * self.0.den as i128;
        Flicks(div_round(n, self.0.num as i128, Rounding::Nearest) as i64)
    }

    /// Frame-Index zu einem Zeitpunkt.
    pub fn flicks_to_frame(self, t: Flicks, rounding: Rounding) -> i64 {
        let n = t.0 as i128 * self.0.num as i128;
        let d = FLICKS_PER_SECOND as i128 * self.0.den as i128;
        div_round(n, d, rounding) as i64
    }

    /// Dauer eines Frames. Nur bei flick-exakten Raten wirklich konstant.
    pub fn frame_duration(self) -> Flicks {
        self.frame_to_flicks(1)
    }

    /// Rastet einen Zeitpunkt auf die nächste Frame-Grenze ein.
    pub fn snap(self, t: Flicks) -> Flicks {
        self.frame_to_flicks(self.flicks_to_frame(t, Rounding::Nearest))
    }

    /// Nominelle Ganzzahl-Bildrate für Timecodes (29,97 → 30, 23,976 → 24).
    pub fn timecode_base(self) -> i64 {
        div_round(self.0.num as i128, self.0.den as i128, Rounding::Nearest) as i64
    }

    /// Drop-Frame-Timecode ist nur für 29,97 und 59,94 definiert.
    pub fn supports_drop_frame(self) -> bool {
        self.0.den == 1001 && matches!(self.0.num, 30000 | 60000)
    }

    /// Formatiert Frame-Index als SMPTE-Timecode `HH:MM:SS:FF` bzw. `HH:MM:SS;FF` (Drop-Frame).
    /// Drop-Frame wird ignoriert, wenn die Rate es nicht unterstützt.
    pub fn format_timecode(self, frame: i64, drop_frame: bool) -> String {
        let base = self.timecode_base();
        let (sign, frame) = if frame < 0 {
            ("-", -frame)
        } else {
            ("", frame)
        };
        let drop = drop_frame && self.supports_drop_frame();
        let frame = if drop {
            drop_frame_display_number(frame, base)
        } else {
            frame
        };
        let ff = frame % base;
        let total_seconds = frame / base;
        let (hh, mm, ss) = (
            total_seconds / 3600,
            (total_seconds / 60) % 60,
            total_seconds % 60,
        );
        let sep = if drop { ';' } else { ':' };
        format!("{sign}{hh:02}:{mm:02}:{ss:02}{sep}{ff:02}")
    }
}

impl fmt::Display for FrameRate {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{} fps", self.0)
    }
}

/// Startzeit von Sample `sample` bei `sample_rate` Hz. Exakt für 44,1/48/88,2/96/192 kHz.
pub fn sample_to_flicks(sample: i64, sample_rate: u32) -> Flicks {
    let n = sample as i128 * FLICKS_PER_SECOND as i128;
    Flicks(div_round(n, sample_rate as i128, Rounding::Nearest) as i64)
}

pub fn flicks_to_sample(t: Flicks, sample_rate: u32, rounding: Rounding) -> i64 {
    div_round(
        t.0 as i128 * sample_rate as i128,
        FLICKS_PER_SECOND as i128,
        rounding,
    ) as i64
}

/// Ganzzahl-Division mit wählbarer Rundung, korrekt auch für negative Zähler. `d` muss > 0 sein.
fn div_round(n: i128, d: i128, rounding: Rounding) -> i128 {
    debug_assert!(d > 0);
    match rounding {
        Rounding::Floor => n.div_euclid(d),
        Rounding::Ceil => -(-n).div_euclid(d),
        // Halbe Werte runden nach oben (+∞), damit das Ergebnis vorzeichenunabhängig stabil ist.
        Rounding::Nearest => (2 * n + d).div_euclid(2 * d),
    }
}

/// Wandelt einen tatsächlichen Frame-Index in die angezeigte Drop-Frame-Nummer um:
/// pro Minute werden die ersten 2 (bzw. 4 bei 59,94) Nummern übersprungen, außer jede 10. Minute.
fn drop_frame_display_number(frame: i64, base: i64) -> i64 {
    let drop = base / 15; // 30 → 2, 60 → 4
    let frames_per_10_min = base * 600 - drop * 9;
    let frames_per_min = base * 60 - drop;
    let tens = frame / frames_per_10_min;
    let rem = frame % frames_per_10_min;
    let extra = if rem < drop {
        0
    } else {
        (rem - drop) / frames_per_min
    };
    frame + drop * 9 * tens + drop * extra
}

#[cfg(test)]
mod tests {
    use super::*;

    const STANDARD_RATES: [FrameRate; 8] = [
        FrameRate::FPS_23_976,
        FrameRate::FPS_24,
        FrameRate::FPS_25,
        FrameRate::FPS_29_97,
        FrameRate::FPS_30,
        FrameRate::FPS_50,
        FrameRate::FPS_59_94,
        FrameRate::FPS_60,
    ];

    #[test]
    fn rational_is_normalized() {
        let r = Rational::new(60000, -2002).unwrap();
        assert_eq!((r.num(), r.den()), (-30000, 1001));
        assert_eq!(Rational::new(1, 0), Err(TimeError::ZeroDenominator));
    }

    #[test]
    fn frame_rate_rejects_non_positive() {
        assert!(FrameRate::new(0, 1).is_err());
        assert!(FrameRate::new(-30, 1).is_err());
        assert_eq!(FrameRate::new(60000, 2002).unwrap(), FrameRate::FPS_29_97);
    }

    #[test]
    fn all_standard_rates_are_flick_exact() {
        for rate in STANDARD_RATES
            .into_iter()
            .chain([FrameRate::new(120, 1).unwrap()])
        {
            assert!(rate.is_flick_exact(), "{rate}");
        }
        for sr in [44_100, 48_000, 88_200, 96_000, 192_000] {
            assert_eq!(FLICKS_PER_SECOND % sr, 0, "{sr} Hz");
        }
    }

    #[test]
    fn frame_duration_29_97() {
        // 705_600_000 * 1001 / 30000
        assert_eq!(FrameRate::FPS_29_97.frame_duration(), Flicks(23_543_520));
    }

    #[test]
    fn no_drift_over_one_hour_at_29_97() {
        let rate = FrameRate::FPS_29_97;
        let frames_in_hour = rate.flicks_to_frame(Flicks::from_seconds(3600), Rounding::Floor);
        assert_eq!(frames_in_hour, 107_892); // 3600 * 30000 / 1001 = 107892,1…

        // Aufsummierte Frame-Dauern == direkt berechnete Position: kein akkumulierter Fehler.
        let mut t = Flicks::ZERO;
        for frame in 0..frames_in_hour {
            assert_eq!(t, rate.frame_to_flicks(frame));
            t = t + rate.frame_duration();
        }
    }

    #[test]
    fn frame_roundtrip_is_exact_for_all_standard_rates() {
        for rate in STANDARD_RATES {
            for frame in (-1000..1000).chain([1_000_000, 10_000_000]) {
                let t = rate.frame_to_flicks(frame);
                for rounding in [Rounding::Floor, Rounding::Nearest, Rounding::Ceil] {
                    assert_eq!(
                        rate.flicks_to_frame(t, rounding),
                        frame,
                        "{rate} frame {frame}"
                    );
                }
            }
        }
    }

    #[test]
    fn rounding_inside_a_frame() {
        let rate = FrameRate::FPS_30;
        let d = rate.frame_duration().0;
        let t = Flicks(10 * d + d / 4);
        assert_eq!(rate.flicks_to_frame(t, Rounding::Floor), 10);
        assert_eq!(rate.flicks_to_frame(t, Rounding::Nearest), 10);
        assert_eq!(rate.flicks_to_frame(t, Rounding::Ceil), 11);
        assert_eq!(
            rate.flicks_to_frame(Flicks(10 * d + 3 * d / 4), Rounding::Nearest),
            11
        );
        // Negative Zeiten (z. B. Clip vor 0 verschoben) runden konsistent.
        assert_eq!(rate.flicks_to_frame(Flicks(-d / 4), Rounding::Floor), -1);
        assert_eq!(rate.flicks_to_frame(Flicks(-d / 4), Rounding::Ceil), 0);
    }

    #[test]
    fn snap_to_frame() {
        let rate = FrameRate::FPS_25;
        let d = rate.frame_duration();
        assert_eq!(rate.snap(Flicks(d.0 * 7 + 1)), Flicks(d.0 * 7));
        assert_eq!(rate.snap(Flicks(d.0 * 7 - 1)), Flicks(d.0 * 7));
    }

    #[test]
    fn from_ticks_uses_container_time_base() {
        assert_eq!(
            Flicks::from_ticks(30_720, 1, 15_360),
            Flicks::from_seconds(2)
        );
        assert_eq!(
            Flicks::from_ticks(30_030, 1, 30_000),
            FrameRate::FPS_29_97.frame_to_flicks(30)
        );
        assert_eq!(Flicks::from_ticks(1, 1, 3), Flicks(235_200_000));
    }

    #[test]
    fn samples_are_exact() {
        assert_eq!(sample_to_flicks(48_000, 48_000), Flicks::from_seconds(1));
        assert_eq!(sample_to_flicks(1, 44_100), Flicks(16_000));
        let t = Flicks::from_seconds(3600) + Flicks(16_000 * 5);
        assert_eq!(
            flicks_to_sample(t, 44_100, Rounding::Floor),
            3600 * 44_100 + 5
        );
    }

    #[test]
    fn non_drop_timecode() {
        let rate = FrameRate::FPS_30;
        assert_eq!(rate.format_timecode(0, false), "00:00:00:00");
        assert_eq!(rate.format_timecode(29, false), "00:00:00:29");
        assert_eq!(rate.format_timecode(30 * 3661 + 5, false), "01:01:01:05");
        assert_eq!(rate.format_timecode(-1, false), "-00:00:00:01");
        // 29,97 ohne Drop-Frame zählt nominell mit 30.
        assert_eq!(
            FrameRate::FPS_29_97.format_timecode(1800, false),
            "00:01:00:00"
        );
    }

    #[test]
    fn drop_frame_timecode_29_97() {
        let rate = FrameRate::FPS_29_97;
        assert_eq!(rate.format_timecode(1799, true), "00:00:59;29");
        assert_eq!(rate.format_timecode(1800, true), "00:01:00;02"); // ;00 und ;01 übersprungen
        assert_eq!(rate.format_timecode(17_982, true), "00:10:00;00"); // jede 10. Minute nicht
        assert_eq!(rate.format_timecode(107_892, true), "01:00:00;00"); // DF-Timecode == Uhrzeit
        // Drop-Frame bei 25 fps gibt es nicht: fällt auf Non-Drop zurück.
        assert_eq!(FrameRate::FPS_25.format_timecode(25, true), "00:00:01:00");
    }

    #[test]
    fn drop_frame_timecode_59_94() {
        let rate = FrameRate::FPS_59_94;
        assert_eq!(rate.format_timecode(3600, true), "00:01:00;04");
        assert_eq!(rate.format_timecode(215_784, true), "01:00:00;00");
    }

    #[test]
    fn serde_formats() {
        assert_eq!(serde_json::to_string(&Flicks(42)).unwrap(), "42");
        assert_eq!(
            serde_json::to_string(&FrameRate::FPS_29_97).unwrap(),
            r#"{"num":30000,"den":1001}"#
        );
        let r: FrameRate = serde_json::from_str(r#"{"num":60000,"den":2002}"#).unwrap();
        assert_eq!(r, FrameRate::FPS_29_97);
        assert!(serde_json::from_str::<Rational>(r#"{"num":1,"den":0}"#).is_err());
        assert!(serde_json::from_str::<FrameRate>(r#"{"num":-30,"den":1}"#).is_err());
    }
}
