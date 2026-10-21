// Raster – eigener Effekt (VX Studio). Vertrag: shaders/effect.wgsl. Größen in Anteilen der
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

const SIZE = 0u;

@fragment fn fs_effect(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  // Farbige Punkte, Fläche nach Helligkeit, Raster bis 3,4 % der Bildhöhe.
  let cell = max(3.0, dheight_px(0.004 + param(SIZE) * 0.03));
  let center = dsize() * 0.5;
  let id = floor(((duv(pos) * dsize()) - center) / cell);
  let mid = (id + 0.5) * cell + center;
  let c = fx_sample(mid / dsize());
  let r = 0.7071 * sqrt(clamp(luma(c.rgb), 0.0, 1.0));
  let d = length((duv(pos) * dsize()) - mid) / cell;
  let aa = 1.0 / cell;
  let m = 1.0 - smoothstep(r - aa, r + aa, d);
  return vec4f(c.rgb / max(0.05, r * r * 3.1416) * m * 0.5 + c.rgb * 0.15, c.a);
}
