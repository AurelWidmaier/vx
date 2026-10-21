// Lichteinfall – eigener Effekt (VX Studio). Vertrag: shaders/effect.wgsl. Größen in Anteilen der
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
const COLOR = 2u;

@fragment fn fs_effect(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let base = fx_sample(duv(pos));
  let aspect = dsize().x / dsize().y;
  let p = duv(pos) * vec2f(aspect, 1.0);
  let t = max(info.z, 0.0) * param(SPEED);
  // Zwei weiche Lichtflecken wandern über den Rand.
  let c1 = vec2f(aspect * (0.15 + 0.25 * sin(t * 1.3)), 0.2 + 0.3 * cos(t));
  let c2 = vec2f(aspect * (0.9 + 0.2 * cos(t * 0.7)), 0.75 + 0.25 * sin(t * 1.1));
  let g = exp(-dot(p - c1, p - c1) * 4.0) + 0.6 * exp(-dot(p - c2, p - c2) * 6.0);
  let tint = rec709_to_linear(vec3f(param(COLOR), param(COLOR + 1u), param(COLOR + 2u)));
  let leak = clamp(tint * g * param(AMOUNT) * 1.5, vec3f(0.0), vec3f(1.0));
  // „Negativ multiplizieren“: hellt auf, ohne auszubrennen.
  return vec4f(1.0 - (1.0 - clamp(base.rgb, vec3f(0.0), vec3f(1.0))) * (1.0 - leak), base.a);
}
