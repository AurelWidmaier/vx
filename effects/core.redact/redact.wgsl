// Unkenntlich machen (Datenschutz) – eigener Effekt (VX Studio). Vertrag: shaders/effect.wgsl.
// Weichgezeichnete, getönte Fläche mit runden Ecken auf dem Quellbild. Läuft in der Kette vor
// `core.zoom`, zoomt also mit. Größen in Anteilen der Bildhöhe (Anzeigerichtung).

fn turned() -> bool {
  return (info.w > 45.0 && info.w < 135.0) || (info.w >= 225.0 && info.w < 315.0);
}

fn dsize() -> vec2f {
  return select(info.xy, info.yx, turned());
}

fn duv(pos: vec4f) -> vec2f {
  let u = uv_of(pos);
  if (info.w > 45.0 && info.w < 135.0) {
    return vec2f(1.0 - u.y, u.x);
  }
  if (info.w >= 135.0 && info.w < 225.0) {
    return 1.0 - u;
  }
  if (info.w >= 225.0 && info.w < 315.0) {
    return vec2f(u.y, 1.0 - u.x);
  }
  return u;
}

fn fx_sample(d: vec2f) -> vec4f {
  var u = d;
  if (info.w > 45.0 && info.w < 135.0) {
    u = vec2f(d.y, 1.0 - d.x);
  } else if (info.w >= 135.0 && info.w < 225.0) {
    u = 1.0 - d;
  } else if (info.w >= 225.0 && info.w < 315.0) {
    u = vec2f(1.0 - d.y, d.x);
  }
  return textureSampleLevel(src, samp, u, 0.0);
}

const CENTER = 0u;
const SIZE = 2u;
const BLUR = 4u;
const TINT = 5u;
const RADIUS = 9u;
/// Abtastpunkte je Achse (gerade Zahl → symmetrisch um den Bildpunkt).
const TAPS = 12;

fn round_box(p: vec2f, half: vec2f, r: f32) -> f32 {
  let q = abs(p) - half + vec2f(r);
  return length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0) - r;
}

@fragment fn fs_effect(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let d = duv(pos);
  let col = fx_sample(d);
  let size = dsize();
  let half = vec2f(param(SIZE), param(SIZE + 1u)) * 0.5 * size;
  let p = (d - vec2f(param(CENTER), param(CENTER + 1u))) * size;
  let r = min(param(RADIUS) * size.y, min(half.x, half.y));
  let inside = clamp(0.5 - round_box(p, half, r), 0.0, 1.0);
  if (inside <= 0.0) {
    return col;
  }
  // Gauß-artig über ein festes Raster (Spannweite ±2σ), gleich in Vorschau und Export.
  let sigma = max(param(BLUR) * size.y, 0.0);
  var sum = vec4f(0.0);
  var weight = 0.0;
  for (var j = 0; j < TAPS; j++) {
    for (var i = 0; i < TAPS; i++) {
      let o = (vec2f(f32(i), f32(j)) - f32(TAPS - 1) * 0.5) / f32(TAPS - 1) * 4.0 * sigma;
      let w = exp(-dot(o, o) / max(2.0 * sigma * sigma, 1e-6));
      sum += fx_sample(d + o / size) * w;
      weight += w;
    }
  }
  let blurred = sum / max(weight, 1e-6);
  let tint = vec4f(param(TINT), param(TINT + 1u), param(TINT + 2u), param(TINT + 3u));
  let shaded = mix(blurred.rgb, rec709_to_linear(tint.rgb), tint.a);
  return vec4f(mix(col.rgb, shaded, inside), col.a);
}
