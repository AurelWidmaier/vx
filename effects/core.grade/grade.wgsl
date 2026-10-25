// Farbkorrektur – eine Grade-Ebene (Farb-Workspace). Pässe: weichzeichnen waagerecht, senkrecht (für
// Klarheit), dann alles in einem Pass in fester Reihenfolge. Die CPU-Referenz `vx_core::grade` rechnet
// dieselbe Mathematik (Tests, Auto, Pipetten) – Änderungen hier immer dort mitziehen.
//
// Verfahren `v2` (Standard): Schwarz-/Weißpunkt → Weißabgleich (Bradford, Matrix aus Rust) →
// Belichtung → Weiß/Schwarz → Kontrast, Lichter, Schatten → Helligkeit → Sättigung → Kreativ.
// Weiß und Schwarz wirken bewusst VOR den übrigen Ton-Reglern, auch wenn sie im Panel weiter unten
// stehen: sie setzen die Pegel, auf die sich Kontrast/Lichter/Schatten beziehen.
// Verfahren `v1`: exakt der frühere Effekt „Anpassen“ (migrierte Projekte sehen unverändert aus).

const MIX = 0u;
const PROCESS = 1u;
const BASIC_ON = 2u;
const TEMPERATURE = 3u;
const TINT = 4u;
const EXPOSURE = 5u;
const CONTRAST = 6u;
const HIGHLIGHTS = 7u;
const SHADOWS = 8u;
const WHITES = 9u;
const BLACKS = 10u;
const BRIGHTNESS = 11u;
const SATURATION = 12u;
const CREATIVE_ON = 13u;
const FADE = 14u;
const SHARPEN = 15u;
const CLARITY = 16u;
const GRAIN = 17u;
const VIGNETTE_ON = 18u;
const VIGNETTE = 19u;
const BLACK_POINT = 20u;
const WHITE_POINT = 24u;
// Abgeleitete Werte (`vx_core::grade::pack`): Weißabgleich-Matrix in linearem Rec.709, Zeilen.
const WB_ROW = 7u;

// Klarheit: Weichzeichner-Radius 1,2 % der Bildhöhe, 9 Abtastungen je Richtung (Gauß).
const BLUR_RADIUS = 0.012;

fn blur(pos: vec4f, dir: vec2f) -> vec4f {
  let uv = uv_of(pos);
  let step = dir * height_px(BLUR_RADIUS) / 4.0 / info.xy;
  let w = array<f32, 5>(0.2270, 0.1945, 0.1216, 0.0540, 0.0162);
  var c = textureSampleLevel(src, samp, uv, 0.0) * w[0];
  for (var i = 1; i < 5; i++) {
    let o = step * f32(i);
    c += (textureSampleLevel(src, samp, uv + o, 0.0) + textureSampleLevel(src, samp, uv - o, 0.0)) * w[i];
  }
  return c;
}

@fragment fn fs_blur_h(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  return blur(pos, vec2f(1.0, 0.0));
}

@fragment fn fs_blur_v(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  return blur(pos, vec2f(0.0, 1.0));
}

// Rauschen in Zellen von 1/600 der Bildhöhe (auflösungsunabhängig), je Bild neu (Startwert aus der
// Quellzeit in ms). Ganzzahl-Hash: bitgenau gleich in Vorschau und Export.
fn grain_noise(uv: vec2f, t: f32) -> f32 {
  let cell = uv * vec2f(info.x / info.y, 1.0) * 600.0;
  let i = floor(cell);
  let f = fract(cell);
  let seed = u32(max(t, 0.0) * 1000.0);
  let a = hash_cell(i, seed);
  let b = hash_cell(i + vec2f(1.0, 0.0), seed);
  let c = hash_cell(i + vec2f(0.0, 1.0), seed);
  let d = hash_cell(i + vec2f(1.0, 1.0), seed);
  let u = f * f * (3.0 - 2.0 * f);
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y) - 0.5;
}

fn on(i: u32) -> bool {
  return param(i) > 0.5;
}

fn color_param(i: u32) -> vec3f {
  return vec3f(param(i), param(i + 1u), param(i + 2u));
}

fn saturate_around_luma(c: vec3f, amount: f32) -> vec3f {
  let y = luma(c);
  return y + (c - y) * (1.0 + amount);
}

fn fade_coded(e: vec3f) -> vec3f {
  let fade = param(FADE);
  return e * (1.0 - 0.22 * fade) + 0.14 * fade;
}

// Früheres „Anpassen“ (v1): Weißabgleich als Kanalverstärkung, alle Ton-Regler mit derselben
// Helligkeitsmaske, Verblassen vor der Sättigung.
fn grade_v1(lin: vec3f) -> vec3f {
  var c = lin;
  if (on(BASIC_ON)) {
    let wb = vec3f(1.0 + 0.3 * param(TEMPERATURE), 1.0 - 0.2 * param(TINT), 1.0 - 0.3 * param(TEMPERATURE));
    c = c * wb / max(luma(wb), 1e-4);
    c *= exp2(param(EXPOSURE));
  }
  var e = linear_to_rec709(c);
  if (on(BASIC_ON)) {
    let l = clamp(luma(e), 0.0, 1.0);
    e = (e - 0.41) * (1.0 + 0.7 * param(CONTRAST)) + 0.41;
    e += param(HIGHLIGHTS) * 0.25 * smoothstep(0.45, 1.0, l);
    e += param(SHADOWS) * 0.25 * (1.0 - smoothstep(0.0, 0.55, l));
    e += param(WHITES) * 0.18 * smoothstep(0.7, 1.0, l);
    e += param(BLACKS) * 0.12 * (1.0 - smoothstep(0.0, 0.3, l));
    e = sign(e) * pow(abs(e), vec3f(exp2(-0.8 * param(BRIGHTNESS))));
  }
  if (on(CREATIVE_ON)) {
    e = fade_coded(e);
  }
  c = rec709_to_linear(e);
  if (on(BASIC_ON)) {
    c = saturate_around_luma(c, param(SATURATION));
  }
  return c;
}

fn grade_v2(lin: vec3f) -> vec3f {
  var c = lin;
  if (on(BASIC_ON)) {
    // Schwarz-/Weißpunkt je Kanal (linear), dann Weißabgleich und Belichtung.
    let bp = color_param(BLACK_POINT);
    let wp = color_param(WHITE_POINT);
    c = (c - bp) / max(wp - bp, vec3f(1e-4));
    c = vec3f(dot(fx[WB_ROW].xyz, c), dot(fx[WB_ROW + 1u].xyz, c), dot(fx[WB_ROW + 2u].xyz, c));
    c *= exp2(param(EXPOSURE));
    var e = linear_to_rec709(c);
    var l = clamp(luma(e), 0.0, 1.0);
    e += param(WHITES) * 0.18 * smoothstep(0.7, 1.0, l);
    e += param(BLACKS) * 0.12 * (1.0 - smoothstep(0.0, 0.3, l));
    l = clamp(luma(e), 0.0, 1.0);
    e = (e - 0.41) * (1.0 + 0.7 * param(CONTRAST)) + 0.41;
    e += param(HIGHLIGHTS) * 0.25 * smoothstep(0.45, 1.0, l);
    e += param(SHADOWS) * 0.25 * (1.0 - smoothstep(0.0, 0.55, l));
    e = sign(e) * pow(abs(e), vec3f(exp2(-0.8 * param(BRIGHTNESS))));
    c = saturate_around_luma(rec709_to_linear(e), param(SATURATION));
  }
  if (on(CREATIVE_ON) && param(FADE) != 0.0) {
    c = rec709_to_linear(fade_coded(linear_to_rec709(c)));
  }
  return c;
}

@fragment fn fs_grade(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let uv = uv_of(pos);
  let base = textureSampleLevel(orig, samp, uv, 0.0);
  var c = base.rgb;

  if (on(CREATIVE_ON)) {
    // Schärfen: Unscharfmaske mit kleinem Radius (0,08 % der Bildhöhe).
    let sharpen = param(SHARPEN);
    if (sharpen > 0.0) {
      let o = vec2f(height_px(0.0008)) / info.xy;
      let n = (textureSampleLevel(orig, samp, uv + vec2f(o.x, 0.0), 0.0).rgb
        + textureSampleLevel(orig, samp, uv - vec2f(o.x, 0.0), 0.0).rgb
        + textureSampleLevel(orig, samp, uv + vec2f(0.0, o.y), 0.0).rgb
        + textureSampleLevel(orig, samp, uv - vec2f(0.0, o.y), 0.0).rgb) * 0.25;
      c += (c - n) * sharpen * 2.0;
    }
    // Klarheit: lokaler Kontrast (Abstand zum weichgezeichneten Bild), betont in den Mitteltönen.
    let clarity = param(CLARITY);
    if (clarity != 0.0) {
      let blurred = textureSampleLevel(src, samp, uv, 0.0).rgb;
      let m = linear_to_rec709(vec3f(luma(c))).x;
      let mid = 1.0 - abs(2.0 * m - 1.0);
      c += (c - blurred) * clarity * 1.2 * mid;
    }
  }

  if (param(PROCESS) > 0.5) {
    c = grade_v1(c);
  } else {
    c = grade_v2(c);
  }

  // Vignette (seitenrichtig rund): > 0 dunkler, < 0 heller zum Rand hin.
  let vignette = param(VIGNETTE);
  if (on(VIGNETTE_ON) && vignette != 0.0) {
    let d = (uv - 0.5) * vec2f(info.x / info.y, 1.0);
    let r = length(d) / length(vec2f(info.x / info.y, 1.0) * 0.5);
    let f = smoothstep(0.35, 1.0, r);
    c *= max(0.0, 1.0 - vignette * 0.75 * f);
  }

  // Körnung: Rauschen in Rec.709-Werten, in Mitteltönen am stärksten.
  let grain = param(GRAIN);
  if (on(CREATIVE_ON) && grain > 0.0) {
    var g = linear_to_rec709(c);
    let m = clamp(luma(g), 0.0, 1.0);
    g += vec3f(grain_noise(uv, info.z) * grain * 0.18 * (0.4 + 0.6 * (1.0 - abs(2.0 * m - 1.0))));
    c = rec709_to_linear(g);
  }

  // Volle Deckkraft ohne `mix`: a + 1·(b − a) ist nicht bitgenau b.
  let amount = param(MIX);
  if (amount < 1.0) {
    c = mix(base.rgb, c, amount);
  }
  return vec4f(c, base.a);
}
