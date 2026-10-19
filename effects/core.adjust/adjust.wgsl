// Anpassen → Einfach. Pässe: weichzeichnen waagerecht, senkrecht (für Klarheit), dann alles in
// einem Pass in fester Reihenfolge: Schärfen → Klarheit → Weißabgleich → Belichtung → Tonwerte
// (in Rec.709-Werten) → Sättigung → Verblassen → Vignette → Körnung.

const TEMPERATURE = 0u;
const TINT = 1u;
const SATURATION = 2u;
const EXPOSURE = 3u;
const CONTRAST = 4u;
const HIGHLIGHTS = 5u;
const SHADOWS = 6u;
const WHITES = 7u;
const BLACKS = 8u;
const BRIGHTNESS = 9u;
const SHARPEN = 10u;
const CLARITY = 11u;
const GRAIN = 12u;
const FADE = 13u;
const VIGNETTE = 14u;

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

@fragment fn fs_adjust(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let uv = uv_of(pos);
  let base = textureSampleLevel(orig, samp, uv, 0.0);
  var c = base.rgb;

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

  // Weißabgleich (Temperatur blau ↔ gelb, Farbton grün ↔ magenta), Helligkeit bleibt etwa gleich.
  let wb = vec3f(1.0 + 0.3 * param(TEMPERATURE), 1.0 - 0.2 * param(TINT), 1.0 - 0.3 * param(TEMPERATURE));
  c = c * wb / max(luma(wb), 1e-4);

  // Belichtung: ±2 Blenden.
  c *= exp2(2.0 * param(EXPOSURE));

  // Tonwerte in Rec.709-Werten (wahrnehmungsnah); Gewichte nach Helligkeit des Bildpunkts.
  var e = linear_to_rec709(c);
  let l = clamp(luma(e), 0.0, 1.0);
  e = (e - 0.41) * (1.0 + 0.7 * param(CONTRAST)) + 0.41;
  e += param(HIGHLIGHTS) * 0.25 * smoothstep(0.45, 1.0, l);
  e += param(SHADOWS) * 0.25 * (1.0 - smoothstep(0.0, 0.55, l));
  e += param(WHITES) * 0.18 * smoothstep(0.7, 1.0, l);
  e += param(BLACKS) * 0.12 * (1.0 - smoothstep(0.0, 0.3, l));
  e = sign(e) * pow(abs(e), vec3f(exp2(-0.8 * param(BRIGHTNESS))));
  let fade = param(FADE);
  e = e * (1.0 - 0.22 * fade) + 0.14 * fade;
  c = rec709_to_linear(e);

  // Sättigung um die Luminanz.
  let y = luma(c);
  c = y + (c - y) * (1.0 + param(SATURATION));

  // Vignette (seitenrichtig rund): > 0 dunkler, < 0 heller zum Rand hin.
  let vignette = param(VIGNETTE);
  if (vignette != 0.0) {
    let d = (uv - 0.5) * vec2f(info.x / info.y, 1.0);
    let r = length(d) / length(vec2f(info.x / info.y, 1.0) * 0.5);
    let f = smoothstep(0.35, 1.0, r);
    c *= max(0.0, 1.0 - vignette * 0.75 * f);
  }

  // Körnung: Rauschen in Rec.709-Werten, in Mitteltönen am stärksten.
  let grain = param(GRAIN);
  if (grain > 0.0) {
    var g = linear_to_rec709(c);
    let m = clamp(luma(g), 0.0, 1.0);
    g += vec3f(grain_noise(uv, info.z) * grain * 0.18 * (0.4 + 0.6 * (1.0 - abs(2.0 * m - 1.0))));
    c = rec709_to_linear(g);
  }

  return vec4f(c, base.a);
}
