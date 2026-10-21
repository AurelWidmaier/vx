// Glitch – eigener Effekt (VX Studio). Vertrag: shaders/effect.wgsl. Größen in Anteilen der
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

@fragment fn fs_effect(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let uv = duv(pos);
  let k = param(AMOUNT);
  // Neues Störbild `SPEED`-mal pro Sekunde.
  let seed = u32(floor(max(info.z, 0.0) * param(SPEED)));
  // Feine Streifen (24) und grobe Blöcke (6) springen waagerecht.
  let row = floor(uv.y * 24.0);
  let hit = hash_cell(vec2f(row, 0.0), seed) < k * 0.5;
  var shift = 0.0;
  if (hit) {
    shift = (hash_cell(vec2f(row, 1.0), seed) - 0.5) * 0.15 * k;
  }
  let block = floor(uv.y * 6.0);
  if (hash_cell(vec2f(block, 2.0), seed) < k * 0.25) {
    shift += (hash_cell(vec2f(block, 3.0), seed) - 0.5) * 0.3 * k;
  }
  let suv = vec2f(fract(uv.x + shift), uv.y);
  var split = 0.003 * k;
  if (hit) {
    split = 0.012 * k;
  }
  let g = fx_sample(suv);
  let r = fx_sample(vec2f(fract(suv.x + split), suv.y)).r;
  let b = fx_sample(vec2f(fract(suv.x - split), suv.y)).b;
  return vec4f(r, g.g, b, g.a);
}
