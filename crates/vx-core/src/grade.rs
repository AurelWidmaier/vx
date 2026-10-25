//! Farbkorrektur (`core.grade`, Farb-Workspace): CPU-Referenz derselben Mathematik wie
//! `effects/core.grade/grade.wgsl`. Dient für Tests (GPU gegen CPU), die Pipetten (Weißabgleich,
//! Schwarz-/Weißpunkt), „Auto“ und später den LUT-Export und den Farbabgleich – deshalb rechnet sie
//! wie der Shader in f32 und mit denselben Formeln. Räumliche Teile (Schärfen, Klarheit, Körnung,
//! Vignette) bleiben außen vor: sie hängen von Nachbarpunkten bzw. der Bildposition ab.
//!
//! Weißabgleich (Verfahren v2): Temperatur/Tönung beschreiben das Licht, das die Aufnahme „hatte“.
//! Es wird per Bradford auf D65 angepasst (in XYZ, wie in der Farbwissenschaft üblich) statt Kanäle
//! zu verstärken – so kippen Mischlicht und gesättigte Farben nicht ins Bunte. Temperatur folgt der
//! Planckschen Kurve (Kim et al. 2002), Tönung steht senkrecht dazu (CIE 1960 uv). Bei 0/0 ist das
//! Licht genau D65 und die Matrix die Einheitsmatrix.

use crate::model::ParamValue;

pub const GRADE_EFFECT: &str = "core.grade";

/// Ab hier liegen die abgeleiteten Werte im Uniform-Puffer (`WB_ROW` × 4 im Shader).
pub const DERIVED_OFFSET: usize = 28;

/// Ausgewertete Werte einer Grade-Ebene (Modell-Einheiten wie im Manifest).
#[derive(Debug, Clone, PartialEq)]
pub struct GradeValues {
    pub mix: f32,
    /// `true` = Verfahren v1 (früheres „Anpassen“).
    pub legacy: bool,
    pub basic_on: bool,
    pub temperature: f32,
    pub tint: f32,
    /// Blenden (2^EV).
    pub exposure: f32,
    pub contrast: f32,
    pub highlights: f32,
    pub shadows: f32,
    pub whites: f32,
    pub blacks: f32,
    pub brightness: f32,
    pub saturation: f32,
    pub creative_on: bool,
    pub fade: f32,
    /// Schwarz-/Weißpunkt (linear, je Kanal).
    pub black_point: [f32; 3],
    pub white_point: [f32; 3],
}

impl Default for GradeValues {
    fn default() -> Self {
        Self::from_fn(|_| None)
    }
}

impl GradeValues {
    /// Liest die Werte wie `effects::pack_uniforms` (fehlend = Standard des Manifests).
    pub fn from_fn(value: impl Fn(&str) -> Option<ParamValue>) -> Self {
        let m = crate::effects::manifest(GRADE_EFFECT);
        let get = |name: &str| {
            value(name).or_else(|| {
                m.and_then(|m| m.params.iter().find(|p| p.name == name))
                    .map(|p| p.default.clone())
            })
        };
        let num = |name: &str, fallback: f32| match get(name) {
            Some(ParamValue::Number(n)) => n as f32,
            _ => fallback,
        };
        let flag = |name: &str| !matches!(get(name), Some(ParamValue::Bool(false)));
        let rgb = |name: &str, fallback: f32| match get(name) {
            Some(ParamValue::Color(c)) => [c[0] as f32, c[1] as f32, c[2] as f32],
            _ => [fallback; 3],
        };
        Self {
            mix: num("mix", 1.0),
            legacy: matches!(get("process"), Some(ParamValue::Text(t)) if t == "v1"),
            basic_on: flag("basicOn"),
            temperature: num("temperature", 0.0),
            tint: num("tint", 0.0),
            exposure: num("exposure", 0.0),
            contrast: num("contrast", 0.0),
            highlights: num("highlights", 0.0),
            shadows: num("shadows", 0.0),
            whites: num("whites", 0.0),
            blacks: num("blacks", 0.0),
            brightness: num("brightness", 0.0),
            saturation: num("saturation", 0.0),
            creative_on: flag("creativeOn"),
            fade: num("fade", 0.0),
            black_point: rgb("blackPoint", 0.0),
            white_point: rgb("whitePoint", 1.0),
        }
    }
}

/// Uniforms einer Grade-Ebene: Parameter in Manifest-Reihenfolge, ab `DERIVED_OFFSET` die
/// Weißabgleich-Matrix (3 Zeilen à vec4).
pub fn pack(
    m: &crate::effects::EffectManifest,
    value: impl Fn(&str) -> Option<ParamValue> + Copy,
) -> Vec<f32> {
    let mut out = crate::effects::pack_params(m, value);
    out.resize(DERIVED_OFFSET, 0.0);
    let v = GradeValues::from_fn(value);
    for row in white_balance_matrix(v.temperature, v.tint) {
        out.extend([row[0], row[1], row[2], 0.0]);
    }
    out
}

// ---------------------------------------------------------------------------
// Bildpunkt-Rechnung (wie der Shader)
// ---------------------------------------------------------------------------

pub fn rec709_to_linear(v: f32) -> f32 {
    if v < 0.081 {
        v / 4.5
    } else {
        ((v.max(0.0) + 0.099) / 1.099).powf(1.0 / 0.45)
    }
}

pub fn linear_to_rec709(l: f32) -> f32 {
    if l < 0.018 {
        l * 4.5
    } else {
        1.099 * l.max(0.0).powf(0.45) - 0.099
    }
}

fn map3(c: [f32; 3], f: impl Fn(f32) -> f32) -> [f32; 3] {
    [f(c[0]), f(c[1]), f(c[2])]
}

pub fn luma(c: [f32; 3]) -> f32 {
    0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
}

fn smoothstep(a: f32, b: f32, x: f32) -> f32 {
    let t = ((x - a) / (b - a)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

fn saturate_around_luma(c: [f32; 3], amount: f32) -> [f32; 3] {
    let y = luma(c);
    map3(c, |v| y + (v - y) * (1.0 + amount))
}

fn fade_coded(e: [f32; 3], fade: f32) -> [f32; 3] {
    map3(e, |v| v * (1.0 - 0.22 * fade) + 0.14 * fade)
}

fn gamma(e: [f32; 3], brightness: f32) -> [f32; 3] {
    let p = (-0.8 * brightness).exp2();
    map3(e, |v| v.signum() * v.abs().powf(p))
}

fn tone(e: [f32; 3], v: &GradeValues, l: f32) -> [f32; 3] {
    let mut e = map3(e, |x| (x - 0.41) * (1.0 + 0.7 * v.contrast) + 0.41);
    let add = v.highlights * 0.25 * smoothstep(0.45, 1.0, l)
        + v.shadows * 0.25 * (1.0 - smoothstep(0.0, 0.55, l));
    e = map3(e, |x| x + add);
    e
}

fn whites_blacks(e: [f32; 3], v: &GradeValues, l: f32) -> [f32; 3] {
    let add = v.whites * 0.18 * smoothstep(0.7, 1.0, l)
        + v.blacks * 0.12 * (1.0 - smoothstep(0.0, 0.3, l));
    map3(e, |x| x + add)
}

/// Schwarz-/Weißpunkt je Kanal (linear).
pub fn levels(c: [f32; 3], black: [f32; 3], white: [f32; 3]) -> [f32; 3] {
    [0, 1, 2].map(|i| (c[i] - black[i]) / (white[i] - black[i]).max(1e-4))
}

fn mat_mul(m: &[[f32; 3]; 3], c: [f32; 3]) -> [f32; 3] {
    [0, 1, 2].map(|i| m[i][0] * c[0] + m[i][1] * c[1] + m[i][2] * c[2])
}

/// Farbteil einer Grade-Ebene für einen linearen Bildpunkt (ohne Schärfen/Klarheit/Körnung/Vignette).
pub fn apply(v: &GradeValues, lin: [f32; 3]) -> [f32; 3] {
    let c = if v.legacy {
        apply_v1(v, lin)
    } else {
        apply_v2(v, lin)
    };
    if v.mix < 1.0 {
        [0, 1, 2].map(|i| lin[i] + (c[i] - lin[i]) * v.mix)
    } else {
        c
    }
}

fn apply_v1(v: &GradeValues, lin: [f32; 3]) -> [f32; 3] {
    let mut c = lin;
    if v.basic_on {
        let wb = [
            1.0 + 0.3 * v.temperature,
            1.0 - 0.2 * v.tint,
            1.0 - 0.3 * v.temperature,
        ];
        let n = luma(wb).max(1e-4);
        c = [0, 1, 2].map(|i| c[i] * wb[i] / n);
        let k = v.exposure.exp2();
        c = map3(c, |x| x * k);
    }
    let mut e = map3(c, linear_to_rec709);
    if v.basic_on {
        let l = luma(e).clamp(0.0, 1.0);
        e = whites_blacks(tone(e, v, l), v, l);
        e = gamma(e, v.brightness);
    }
    if v.creative_on {
        e = fade_coded(e, v.fade);
    }
    c = map3(e, rec709_to_linear);
    if v.basic_on {
        c = saturate_around_luma(c, v.saturation);
    }
    c
}

fn apply_v2(v: &GradeValues, lin: [f32; 3]) -> [f32; 3] {
    let mut c = lin;
    if v.basic_on {
        c = levels(c, v.black_point, v.white_point);
        c = mat_mul(&white_balance_matrix(v.temperature, v.tint), c);
        let k = v.exposure.exp2();
        c = map3(c, |x| x * k);
        let mut e = map3(c, linear_to_rec709);
        let l = luma(e).clamp(0.0, 1.0);
        e = whites_blacks(e, v, l);
        let l = luma(e).clamp(0.0, 1.0);
        e = gamma(tone(e, v, l), v.brightness);
        c = saturate_around_luma(map3(e, rec709_to_linear), v.saturation);
    }
    if v.creative_on && v.fade != 0.0 {
        c = map3(
            fade_coded(map3(c, linear_to_rec709), v.fade),
            rec709_to_linear,
        );
    }
    c
}

// ---------------------------------------------------------------------------
// Weißabgleich
// ---------------------------------------------------------------------------

const RGB_TO_XYZ: [[f64; 3]; 3] = [
    [0.412_456_4, 0.357_576_1, 0.180_437_5],
    [0.212_672_9, 0.715_152_2, 0.072_175_0],
    [0.019_333_9, 0.119_192_0, 0.950_304_1],
];
const BRADFORD: [[f64; 3]; 3] = [
    [0.8951, 0.2664, -0.1614],
    [-0.7502, 1.7135, 0.0367],
    [0.0389, -0.0685, 1.0296],
];
const D65_XY: [f64; 2] = [0.3127, 0.3290];
/// D65 in Mired (1e6 / 6504 K).
const MIRED_D65: f64 = 1e6 / 6504.0;
/// Temperatur ±1 = Faktor 2^∓1,1 in Mired (≈ 3030 K … 13 950 K angenommenes Licht).
const MIRED_OCTAVES: f64 = 1.1;
/// Tönung ±1 = so weit senkrecht zur Planckschen Kurve (CIE 1960 uv).
const TINT_DUV: f64 = 0.02;

fn mul3(a: &[[f64; 3]; 3], b: &[[f64; 3]; 3]) -> [[f64; 3]; 3] {
    let mut out = [[0.0; 3]; 3];
    for (i, row) in out.iter_mut().enumerate() {
        for (j, cell) in row.iter_mut().enumerate() {
            *cell = (0..3).map(|k| a[i][k] * b[k][j]).sum();
        }
    }
    out
}

fn mul_vec(a: &[[f64; 3]; 3], v: [f64; 3]) -> [f64; 3] {
    [0, 1, 2].map(|i| a[i][0] * v[0] + a[i][1] * v[1] + a[i][2] * v[2])
}

fn invert(m: &[[f64; 3]; 3]) -> [[f64; 3]; 3] {
    let [[a, b, c], [d, e, f], [g, h, i]] = *m;
    let det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
    let k = 1.0 / det;
    [
        [
            (e * i - f * h) * k,
            (c * h - b * i) * k,
            (b * f - c * e) * k,
        ],
        [
            (f * g - d * i) * k,
            (a * i - c * g) * k,
            (c * d - a * f) * k,
        ],
        [
            (d * h - e * g) * k,
            (b * g - a * h) * k,
            (a * e - b * d) * k,
        ],
    ]
}

/// Planck-Kurve (Kim et al. 2002), gültig 1667 … 25 000 K.
fn planck_xy(kelvin: f64) -> [f64; 2] {
    let t = kelvin.clamp(1667.0, 25_000.0);
    let (t2, t3) = (t * t, t * t * t);
    let x = if t <= 4000.0 {
        -0.266_123_9e9 / t3 - 0.234_358_9e6 / t2 + 0.877_695_6e3 / t + 0.179_910
    } else {
        -3.025_846_9e9 / t3 + 2.107_037_9e6 / t2 + 0.222_634_7e3 / t + 0.240_390
    };
    let (x2, x3) = (x * x, x * x * x);
    let y = if t <= 2222.0 {
        -1.106_381_4 * x3 - 1.348_110_20 * x2 + 2.185_558_32 * x - 0.202_196_83
    } else if t <= 4000.0 {
        -0.954_947_6 * x3 - 1.374_185_93 * x2 + 2.091_370_15 * x - 0.167_488_67
    } else {
        3.081_758_0 * x3 - 5.873_386_70 * x2 + 3.751_129_97 * x - 0.370_014_83
    };
    [x, y]
}

fn xy_to_uv([x, y]: [f64; 2]) -> [f64; 2] {
    let d = -2.0 * x + 12.0 * y + 3.0;
    [4.0 * x / d, 6.0 * y / d]
}

fn uv_to_xy([u, v]: [f64; 2]) -> [f64; 2] {
    let d = 2.0 * u - 8.0 * v + 4.0;
    [3.0 * u / d, 2.0 * v / d]
}

fn mired_of(temperature: f64) -> f64 {
    MIRED_D65 * (-MIRED_OCTAVES * temperature).exp2()
}

/// Punkt auf der Kurve (uv) und Einheitsnormale zur grünen Seite.
fn locus(mired: f64) -> ([f64; 2], [f64; 2], [f64; 2]) {
    let p = xy_to_uv(planck_xy(1e6 / mired));
    let q = xy_to_uv(planck_xy(1e6 / (mired + 0.5)));
    let tangent = [q[0] - p[0], q[1] - p[1]];
    let len = tangent[0].hypot(tangent[1]).max(1e-12);
    let t = [tangent[0] / len, tangent[1] / len];
    let mut n = [-t[1], t[0]];
    if n[1] < 0.0 {
        n = [-n[0], -n[1]];
    }
    (p, t, n)
}

/// Angenommenes Licht der Aufnahme (uv): D65, verschoben wie die Plancksche Kurve und senkrecht dazu.
fn source_white_uv(temperature: f64, tint: f64) -> [f64; 2] {
    let d65 = xy_to_uv(D65_XY);
    let (p65, _, _) = locus(MIRED_D65);
    let (p, _, n) = locus(mired_of(temperature));
    let s = tint * TINT_DUV;
    [
        d65[0] + p[0] - p65[0] + n[0] * s,
        d65[1] + p[1] - p65[1] + n[1] * s,
    ]
}

fn white_xyz(xy: [f64; 2]) -> [f64; 3] {
    [xy[0] / xy[1], 1.0, (1.0 - xy[0] - xy[1]) / xy[1]]
}

/// Weißabgleich als Matrix in linearem Rec.709 (Zeilen). 0/0 = Einheitsmatrix.
pub fn white_balance_matrix(temperature: f32, tint: f32) -> [[f32; 3]; 3] {
    if temperature == 0.0 && tint == 0.0 {
        return [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]];
    }
    let src = white_xyz(uv_to_xy(source_white_uv(
        f64::from(temperature),
        f64::from(tint),
    )));
    let dst = white_xyz(D65_XY);
    let ls = mul_vec(&BRADFORD, src);
    let ld = mul_vec(&BRADFORD, dst);
    let scale = [
        [ld[0] / ls[0], 0.0, 0.0],
        [0.0, ld[1] / ls[1], 0.0],
        [0.0, 0.0, ld[2] / ls[2]],
    ];
    let adapt = mul3(&invert(&BRADFORD), &mul3(&scale, &BRADFORD));
    let m = mul3(&invert(&RGB_TO_XYZ), &mul3(&adapt, &RGB_TO_XYZ));
    m.map(|row| row.map(|v| v as f32))
}

/// Temperatur/Tönung, die einen linearen Bildpunkt neutral (grau) machen – Pipette „Weißabgleich“.
/// Begrenzt auf −1 … 1. `None`, wenn der Punkt schwarz ist oder keine Farbe hat, die ein Licht
/// erklären könnte.
pub fn white_balance_for(rgb: [f32; 3]) -> Option<(f32, f32)> {
    let xyz = mul_vec(&RGB_TO_XYZ, rgb.map(f64::from));
    let sum = xyz[0] + xyz[1] + xyz[2];
    if xyz[1] <= 1e-6 || sum <= 1e-6 || rgb.iter().any(|v| *v < 0.0) {
        return None;
    }
    let s = xy_to_uv([xyz[0] / sum, xyz[1] / sum]);
    // Feinsuche über die Temperatur: Abstand zur verschobenen Kurve entlang der Tangente → 0.
    let along = |temperature: f64| {
        let base = source_white_uv(temperature, 0.0);
        let (_, t, n) = locus(mired_of(temperature));
        let d = [s[0] - base[0], s[1] - base[1]];
        (d[0] * t[0] + d[1] * t[1], d[0] * n[0] + d[1] * n[1])
    };
    let mut best = (f64::INFINITY, 0.0, 0.0);
    let mut temperature = -1.5;
    while temperature <= 1.5 {
        let (a, n) = along(temperature);
        if a.abs() < best.0 {
            best = (a.abs(), temperature, n);
        }
        temperature += 0.0005;
    }
    let (_, temperature, n) = best;
    Some((
        temperature.clamp(-1.0, 1.0) as f32,
        (n / TINT_DUV).clamp(-1.0, 1.0) as f32,
    ))
}

// ---------------------------------------------------------------------------
// Auto (einmaliger Vorschlag)
// ---------------------------------------------------------------------------

/// Vorschlag von „Auto“: Weißabgleich, Belichtung, Weiß, Schwarz. Alles andere bleibt.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct AutoSuggestion {
    pub temperature: f32,
    pub tint: f32,
    pub exposure: f32,
    pub whites: f32,
    pub blacks: f32,
}

fn percentile(sorted: &[f32], p: f32) -> f32 {
    let i = ((sorted.len() - 1) as f32 * p).round() as usize;
    sorted[i.min(sorted.len() - 1)]
}

/// Sucht `x` in [−1, 1], bei dem `f` (steigend) `target` erreicht.
fn solve(f: impl Fn(f32) -> f32, target: f32) -> f32 {
    let (mut lo, mut hi) = (-1.0f32, 1.0f32);
    if f(lo) >= target {
        return lo;
    }
    if f(hi) <= target {
        return hi;
    }
    for _ in 0..30 {
        let mid = 0.5 * (lo + hi);
        if f(mid) < target {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    0.5 * (lo + hi)
}

fn round2(v: f32) -> f32 {
    (v * 100.0).round() / 100.0
}

/// „Auto“: Graue-Welt-Weißabgleich über die Mitteltöne, Belichtung zum mittleren Grau (gedämpft),
/// dann Schwarz/Weiß so, dass 0,5 % bzw. 99,5 % der Bildpunkte knapp an den Rand kommen.
/// `samples` = lineare Bildpunkte VOR der Ebene; `current` liefert Verfahren und Pegel.
pub fn auto_suggest(samples: &[[f32; 3]], current: &GradeValues) -> Option<AutoSuggestion> {
    if samples.is_empty() {
        return None;
    }
    let leveled: Vec<[f32; 3]> = samples
        .iter()
        .map(|c| levels(*c, current.black_point, current.white_point))
        .collect();
    let mids: Vec<&[f32; 3]> = leveled
        .iter()
        .filter(|c| (0.02..0.9).contains(&luma(**c)))
        .collect();
    let (temperature, tint) = if mids.len() >= 16 {
        let n = mids.len() as f32;
        let avg = [0, 1, 2].map(|i| mids.iter().map(|c| c[i]).sum::<f32>() / n);
        white_balance_for(avg).unwrap_or((0.0, 0.0))
    } else {
        (current.temperature, current.tint)
    };
    let (temperature, tint) = (round2(temperature), round2(tint));
    let wb = white_balance_matrix(temperature, tint);
    let mut lumas: Vec<f32> = leveled.iter().map(|c| luma(mat_mul(&wb, *c))).collect();
    lumas.sort_by(f32::total_cmp);
    let median = percentile(&lumas, 0.5).max(1e-4);
    let exposure = round2(((0.18 / median).log2() * 0.7).clamp(-2.0, 2.0));
    // Ton nur mit Belichtung, Weiß und Schwarz – an einem grauen Bildpunkt der Perzentil-Helligkeit.
    let probe = |whites: f32, blacks: f32, lin: f32| {
        let v = GradeValues {
            legacy: false,
            basic_on: true,
            temperature: 0.0,
            tint: 0.0,
            exposure,
            contrast: 0.0,
            highlights: 0.0,
            shadows: 0.0,
            whites,
            blacks,
            brightness: 0.0,
            saturation: 0.0,
            creative_on: false,
            fade: 0.0,
            mix: 1.0,
            black_point: [0.0; 3],
            white_point: [1.0; 3],
        };
        linear_to_rec709(apply(&v, [lin; 3])[1])
    };
    let lo = percentile(&lumas, 0.005);
    let hi = percentile(&lumas, 0.995);
    let blacks = round2(solve(|b| probe(0.0, b, lo), 0.03));
    let whites = round2(solve(|w| probe(w, blacks, hi), 0.97));
    Some(AutoSuggestion {
        temperature,
        tint,
        exposure,
        whites,
        blacks,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn values(f: impl Fn(&mut GradeValues)) -> GradeValues {
        let mut v = GradeValues::default();
        f(&mut v);
        v
    }

    #[test]
    fn defaults_are_identity() {
        let v = GradeValues::default();
        assert!(!v.legacy);
        for c in [[0.0, 0.0, 0.0], [0.18, 0.18, 0.18], [0.9, 0.2, 0.05]] {
            let out = apply(&v, c);
            for i in 0..3 {
                assert!((out[i] - c[i]).abs() < 1e-5, "{c:?} → {out:?}");
            }
        }
        assert_eq!(white_balance_matrix(0.0, 0.0)[1], [0.0, 1.0, 0.0]);
    }

    #[test]
    fn exposure_is_stops() {
        let v = values(|v| v.exposure = 1.0);
        assert!((apply(&v, [0.1; 3])[1] - 0.2).abs() < 1e-5);
        let v1 = values(|v| {
            v.exposure = 1.0;
            v.legacy = true;
        });
        assert!((apply(&v1, [0.1; 3])[1] - 0.2).abs() < 1e-5);
    }

    #[test]
    fn white_balance_keeps_white_luminance_and_warms() {
        let m = white_balance_matrix(0.5, 0.0);
        let white = mat_mul(&m, [1.0; 3]);
        assert!((luma(white) - 1.0).abs() < 0.02, "{white:?}");
        // wärmer: mehr Rot als Blau
        assert!(white[0] > white[2], "{white:?}");
        let tint = mat_mul(&white_balance_matrix(0.0, 0.5), [1.0; 3]);
        // Tönung +: magenta (weniger Grün)
        assert!(tint[1] < tint[0] && tint[1] < tint[2], "{tint:?}");
    }

    #[test]
    fn pipette_round_trip_neutralizes() {
        for (t, n) in [(0.4f32, 0.0f32), (-0.6, 0.2), (0.2, -0.5), (0.0, 0.0)] {
            // Bildpunkt, der unter der Korrektur (t, n) neutral würde: Umkehrung der Matrix auf Grau.
            let m = white_balance_matrix(t, n).map(|r| r.map(f64::from));
            let grey = mul_vec(&invert(&m), [0.3; 3]).map(|v| v as f32);
            let (t2, n2) = white_balance_for(grey).unwrap();
            assert!(
                (t2 - t).abs() < 0.01 && (n2 - n).abs() < 0.01,
                "{t},{n} → {t2},{n2}"
            );
            let out = mat_mul(&white_balance_matrix(t2, n2), grey);
            assert!(
                (out[0] - out[1]).abs() < 0.004 && (out[2] - out[1]).abs() < 0.004,
                "{out:?}"
            );
        }
        assert_eq!(white_balance_for([0.0; 3]), None);
    }

    #[test]
    fn whites_and_blacks_act_before_other_tone_controls() {
        // v2: Schwarz hebt zuerst, dann misst der Schatten-Regler am gehobenen Wert – anders als v1.
        let make = |legacy| {
            values(move |v| {
                v.legacy = legacy;
                v.blacks = 1.0;
                v.shadows = 1.0;
            })
        };
        let dark = [0.01f32; 3];
        let v2 = apply(&make(false), dark)[1];
        let v1 = apply(&make(true), dark)[1];
        assert!((v2 - v1).abs() > 1e-4, "{v1} {v2}");
        // Reihenfolge v2 nachgerechnet: Weiß/Schwarz mit Helligkeit vor dem Ton.
        let e = linear_to_rec709(0.01);
        let e1 = e + 0.12 * (1.0 - smoothstep(0.0, 0.3, e));
        let e2 = e1 + 0.25 * (1.0 - smoothstep(0.0, 0.55, e1));
        assert!((linear_to_rec709(v2) - e2).abs() < 1e-5);
    }

    #[test]
    fn levels_map_points_to_black_and_white() {
        let v = values(|v| {
            v.black_point = [0.02, 0.03, 0.01];
            v.white_point = [0.8, 0.7, 0.9];
        });
        let b = apply(&v, [0.02, 0.03, 0.01]);
        let w = apply(&v, [0.8, 0.7, 0.9]);
        assert!(b.iter().all(|x| x.abs() < 1e-4), "{b:?}");
        assert!(w.iter().all(|x| (x - 1.0).abs() < 1e-3), "{w:?}");
    }

    #[test]
    fn auto_brightens_dark_and_neutralizes_cast() {
        // dunkles, bläuliches Bild
        let samples: Vec<[f32; 3]> = (0..400)
            .map(|i| {
                let l = 0.005 + 0.06 * (i as f32 / 400.0);
                [l * 0.8, l, l * 1.3]
            })
            .collect();
        let s = auto_suggest(&samples, &GradeValues::default()).unwrap();
        assert!(s.exposure > 0.5, "{s:?}");
        assert!(s.temperature > 0.05, "zu blau → wärmer: {s:?}");
    }

    #[test]
    fn manifest_layout_matches_shader_constants() {
        let m = crate::effects::manifest(GRADE_EFFECT).unwrap();
        let packed = crate::effects::pack_params(m, |_| None);
        // Zahl/Schalter je 1, zwei Farben je 4, Name/Verfahren: Verfahren 1 (Auswahl), Name 0.
        assert_eq!(
            packed.len(),
            DERIVED_OFFSET,
            "Layout in grade.wgsl anpassen"
        );
        let full = pack(m, |_| None);
        assert_eq!(full.len(), DERIVED_OFFSET + 12);
        assert_eq!(&full[DERIVED_OFFSET..DERIVED_OFFSET + 3], &[1.0, 0.0, 0.0]);
    }
}
