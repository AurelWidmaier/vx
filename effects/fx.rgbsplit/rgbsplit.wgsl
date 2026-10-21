// Farbversatz – eigener Effekt (VX Studio). Vertrag: shaders/effect.wgsl. Größen in Anteilen der
// Bildhöhe, Zufall nur per Ganzzahl-Hash (`hash_cell`): gleich in Vorschau und Export.
const AMOUNT = 0u;
const ANGLE = 1u;

@fragment fn fs_effect(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let uv = uv_of(pos);
  let a = radians(param(ANGLE));
  // Versatz bis 1,5 % der Bildhöhe
  let d = vec2f(cos(a), sin(a)) * height_px(param(AMOUNT) * 0.015) / info.xy;
  let g = textureSampleLevel(src, samp, uv, 0.0);
  let r = textureSampleLevel(src, samp, uv + d, 0.0).r;
  let b = textureSampleLevel(src, samp, uv - d, 0.0).b;
  return vec4f(r, g.g, b, g.a);
}
