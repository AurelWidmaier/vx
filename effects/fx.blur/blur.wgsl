// Weichzeichnen – eigener Effekt (VX Studio). Vertrag: shaders/effect.wgsl. Größen in Anteilen der
// Bildhöhe, Zufall nur per Ganzzahl-Hash (`hash_cell`): gleich in Vorschau und Export.
const RADIUS = 0u;

// Gauß mit 13 Abtastungen je Richtung, Radius bis 4 % der Bildhöhe.
fn gauss(pos: vec4f, dir: vec2f) -> vec4f {
  let uv = uv_of(pos);
  let step = dir * (height_px(param(RADIUS) * 0.04) / 6.0) / info.xy;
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
