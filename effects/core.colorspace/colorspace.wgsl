// Eingangsfarbraum (Farbmanagement): Log-Material der Kamera → lineares Rec.709, dann Belichtung und
// Lichter-Abrollung in den Anzeigebereich. Läuft als erster Effekt eines Clips; alle Werkzeuge danach
// (Anpassen, Farbräder, Kurven, HSL, LUT als Look) arbeiten auf korrekt umgerechneten Werten.
//
// Formeln und Matrizen nach den Herstellerangaben (gegengeprüft mit colour-science 0.4.7):
//   v  = Rec.709-codierter Wert aus dem Eingangs-Pass = voller Bereich (0..1) nach YUV → RGB
//   cv = v · 876/1023 + 64/1023 – normierter 10-bit-Codewert im Videobereich, darauf beziehen sich
//        S-Log3, V-Log, C-Log3 und F-Log2. S-Log2 und Apple Log rechnen direkt mit v.
// Werte: 0 Profil (Index in `options`), 1 Belichtung (Blenden), 2 Lichter (0 weich abrollen, 1 aus:
// Werte über 1 bleiben für spätere Korrekturen erhalten, abgeschnitten wird erst bei der Ausgabe).

fn pow10(x: vec3f) -> vec3f {
  return exp2(x * 3.321928094887362);
}

fn decode_slog3(cv: vec3f) -> vec3f {
  let hi = pow10((cv * 1023.0 - 420.0) / 261.5) * 0.19 - 0.01;
  let lo = (cv * 1023.0 - 95.0) * 0.01125 / (171.2102946929 - 95.0);
  return select(lo, hi, cv >= vec3f(171.2102946929 / 1023.0));
}

fn decode_slog2(v: vec3f) -> vec3f {
  let hi = pow10((v - 0.616596 - 0.03) / 0.432699) - 0.037584;
  let lo = (v - 0.030001222851889303) / 5.0;
  return select(lo, hi, v >= vec3f(0.030001222851889303)) * (0.9 * 219.0 / 155.0);
}

fn decode_vlog(cv: vec3f) -> vec3f {
  let hi = pow10((cv - 0.598206) / 0.241514) - 0.00873;
  let lo = (cv - 0.125) / 5.6;
  return select(hi, lo, cv < vec3f(0.181));
}

fn decode_clog3(cv: vec3f) -> vec3f {
  let low = -(pow10((0.12783901 - cv) / 0.36726845) - 1.0) / 14.98325;
  let mid = (cv - 0.12512219) / 1.9754798;
  let high = (pow10((cv - 0.12240537) / 0.36726845) - 1.0) / 14.98325;
  return select(select(high, mid, cv <= vec3f(0.15277891)), low, cv < vec3f(0.097465473)) * 0.9;
}

fn decode_applelog(p: vec3f) -> vec3f {
  let r0 = -0.05641088;
  let pt = 47.28711236 * (0.01 - r0) * (0.01 - r0);
  let hi = exp2((p - 0.69336945) / 0.08550479) - 0.00964052;
  let mid = sqrt(max(p, vec3f(0.0)) / 47.28711236) + r0;
  return select(select(vec3f(r0), mid, p >= vec3f(0.0)), hi, p >= vec3f(pt));
}

fn decode_flog2(cv: vec3f) -> vec3f {
  let hi = pow10((cv - 0.384316) / 0.245281) / 5.555556 - 0.064829 / 5.555556;
  let lo = (cv - 0.092864) / 8.799461;
  return select(hi, lo, cv < vec3f(0.100686685370811));
}

// Kamera-Farbraum → Rec.709 (linear, beide D65): Zeilen der Matrix, M · c.
fn to_rec709(c: vec3f, m: array<vec3f, 3>) -> vec3f {
  return vec3f(dot(c, m[0]), dot(c, m[1]), dot(c, m[2]));
}

const SGAMUT3_CINE = array<vec3f, 3>(
  vec3f(1.62694741, -0.54013854, -0.08680887),
  vec3f(-0.17851553, 1.41794093, -0.2394254),
  vec3f(-0.04443611, -0.19591997, 1.24035608),
);
const SGAMUT3 = array<vec3f, 3>(
  vec3f(1.87791513, -0.79416876, -0.08374637),
  vec3f(-0.17680698, 1.35099962, -0.17419264),
  vec3f(-0.02620113, -0.14842226, 1.17462339),
);
const VGAMUT = array<vec3f, 3>(
  vec3f(1.80657357, -0.69569813, -0.11087857),
  vec3f(-0.17008904, 1.30595477, -0.13586482),
  vec3f(-0.02520569, -0.15446776, 1.17967367),
);
const CINEMA_GAMUT = array<vec3f, 3>(
  vec3f(1.9238613, -0.79876066, -0.12510063),
  vec3f(-0.20431085, 1.49589851, -0.29158766),
  vec3f(-0.02368502, -0.42012701, 1.44381203),
);
// Rec.2020 (Apple Log) und F-Gamut (F-Log2) haben dieselben Primärfarben.
const REC2020 = array<vec3f, 3>(
  vec3f(1.660491, -0.58764114, -0.07284986),
  vec3f(-0.12455047, 1.1328999, -0.00834942),
  vec3f(-0.01815076, -0.1005789, 1.11872966),
);

// Szene → Anzeige: bis 0,8 unverändert, darüber weich gegen 1 (je Kanal – sehr helle Farben laufen
// wie bei Film ins Weiße statt hart abzuschneiden).
fn roll_off(x: vec3f) -> vec3f {
  let k = 0.8;
  let soft = k + (1.0 - k) * (1.0 - exp(-(x - k) / (1.0 - k)));
  return select(x, soft, x > vec3f(k));
}

@fragment fn fs_effect(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let c = textureSampleLevel(src, samp, uv_of(pos), 0.0);
  let v = linear_to_rec709(c.rgb);
  let cv = v * (876.0 / 1023.0) + 64.0 / 1023.0;
  let profile = u32(round(param(0u)));
  var lin = c.rgb;
  switch profile {
    case 1u: { lin = to_rec709(decode_slog3(cv), SGAMUT3_CINE); }
    case 2u: { lin = to_rec709(decode_slog3(cv), SGAMUT3); }
    case 3u: { lin = to_rec709(decode_slog2(v), SGAMUT3); }
    case 4u: { lin = to_rec709(decode_vlog(cv), VGAMUT); }
    case 5u: { lin = to_rec709(decode_clog3(cv), CINEMA_GAMUT); }
    case 6u: { lin = to_rec709(decode_applelog(v), REC2020); }
    case 7u: { lin = to_rec709(decode_flog2(cv), REC2020); }
    default: {}
  }
  lin = max(lin * exp2(param(1u)), vec3f(0.0));
  if (param(2u) < 0.5) {
    lin = roll_off(lin);
  }
  return vec4f(lin, c.a);
}
