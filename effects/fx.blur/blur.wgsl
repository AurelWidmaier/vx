// Weichzeichnen – eigener Effekt (VX Studio). Vertrag: shaders/effect.wgsl. Größen in Anteilen der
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

const RADIUS = 0u;

// Gauß mit 13 Abtastungen je Richtung, Radius bis 4 % der Bildhöhe.
fn gauss(pos: vec4f, dir: vec2f) -> vec4f {
  let uv = uv_of(pos);
  let step = dir * (dheight_px(param(RADIUS) * 0.04) / 6.0) / info.xy;
  let w = array<f32, 7>(0.1356, 0.1284, 0.1091, 0.0832, 0.0569, 0.0350, 0.0193);
  var c = textureSampleLevel(src, samp, uv, 0.0) * w[0];
  for (var i = 1; i < 7; i++) {
    let o = step * f32(i);
    c += (textureSampleLevel(src, samp, uv + o, 0.0) + textureSampleLevel(src, samp, uv - o, 0.0)) * w[i];
  }
  return c / 0.9994;
}

@fragment fn fs_blur_h(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  return gauss(pos, vec2f(1.0, 0.0));
}

@fragment fn fs_blur_v(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  return gauss(pos, vec2f(0.0, 1.0));
}
