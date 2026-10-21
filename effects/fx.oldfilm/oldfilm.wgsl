// Alter Film – eigener Effekt (VX Studio). Vertrag: shaders/effect.wgsl. Größen in Anteilen der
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

const SEPIA = 0u;
const GRAIN = 1u;
const FLICKER = 2u;
const SCRATCHES = 3u;
const VIGNETTE = 4u;

@fragment fn fs_effect(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let uv = duv(pos);
  let base = fx_sample(uv);
  // 24 Bilder pro Sekunde wie Film
  let frame = u32(floor(max(info.z, 0.0) * 24.0));
  let y = luma(base.rgb);
  var c = mix(base.rgb, vec3f(y) * vec3f(1.07, 0.9, 0.68), param(SEPIA));
  c *= 1.0 + (hash_cell(vec2f(0.0, 0.0), frame) - 0.5) * 0.3 * param(FLICKER);
  let cell = floor(uv * vec2f(dsize().x / dsize().y, 1.0) * 500.0);
  c += vec3f((hash_cell(cell, frame) - 0.5) * 0.25 * param(GRAIN) * (0.3 + y));
  // Bis zu drei senkrechte Kratzer, je zwei Bilder lang
  for (var i = 0; i < 3; i++) {
    let s = frame / 2u;
    if (hash_cell(vec2f(f32(i), 5.0), s) < param(SCRATCHES) * 0.6) {
      let x = hash_cell(vec2f(f32(i), 6.0), s);
      let d = abs(uv.x - x) * dsize().x / dheight_px(0.0015);
      c = mix(c, vec3f(0.9), (1.0 - smoothstep(0.0, 1.0, d)) * 0.6);
    }
  }
  let p = (uv - 0.5) * vec2f(dsize().x / dsize().y, 1.0);
  c *= 1.0 - param(VIGNETTE) * smoothstep(0.4, 0.95, length(p));
  return vec4f(max(c, vec3f(0.0)), base.a);
}
