// Wackeln – eigener Effekt (VX Studio). Vertrag: shaders/effect.wgsl. Größen in Anteilen der
// Bildhöhe, Zufall nur per Ganzzahl-Hash (`hash_cell`): gleich in Vorschau und Export.

// Anzeigerichtung: Clip-Effekte sehen das Quellbild vor der Drehung (`info.w`, Grad im
// Uhrzeigersinn). Gerechnet wird in Anzeige-Koordinaten, damit „waagerecht“ auch bei gedrehten
// Handyvideos waagerecht ist. Effekt-Clips haben Drehung 0.
fn turned() -> bool {
  return (info.w > 45.0 && info.w < 135.0) || (info.w >= 225.0 && info.w < 315.0);
}

/// Bildgröße in Anzeigerichtung (Bildpunkte).
fn dsize() -> vec2f {
  return select(info.xy, info.yx, turned());
}

/// Anteil der Bildhöhe (Anzeigerichtung) in Bildpunkten.
fn dheight_px(fraction: f32) -> f32 {
  return fraction * dsize().y;
}

/// Anzeige-Koordinate (0..1) dieses Bildpunkts.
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

/// Bild an einer Anzeige-Koordinate abtasten.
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

const AMOUNT = 0u;
const SPEED = 1u;

// Weiches Zufallssignal −0,5…0,5 über die Zeit (Stützstellen per Ganzzahl-Hash).
fn wander(t: f32, k: f32) -> f32 {
  let i = floor(t);
  let f = fract(t);
  let u = f * f * (3.0 - 2.0 * f);
  return mix(hash_cell(vec2f(i, k), 7u), hash_cell(vec2f(i + 1.0, k), 7u), u) - 0.5;
}

@fragment fn fs_effect(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let k = param(AMOUNT);
  let t = max(info.z, 0.0) * param(SPEED);
  let aspect = dsize().x / dsize().y;
  // In Höhen-Einheiten rechnen, damit Drehen nicht verzerrt; leicht vergrößern, damit kein Rand sichtbar wird.
  var p = (duv(pos) - 0.5) * vec2f(aspect, 1.0);
  let zoom = 1.0 + 0.1 * k;
  let a = wander(t, 2.0) * 0.06 * k;
  p = mat2x2f(cos(a), sin(a), -sin(a), cos(a)) * (p / zoom);
  p += vec2f(wander(t, 0.0), wander(t, 1.0)) * 0.08 * k;
  return fx_sample(p / vec2f(aspect, 1.0) + 0.5);
}
