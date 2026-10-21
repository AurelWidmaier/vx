// Zoom-Unschärfe – eigener Effekt (VX Studio). Vertrag: shaders/effect.wgsl. Größen in Anteilen der
// Bildhöhe, Zufall nur per Ganzzahl-Hash (`hash_cell`): gleich in Vorschau und Export.
const AMOUNT = 0u;

@fragment fn fs_effect(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let uv = uv_of(pos);
  let d = (uv - 0.5) * param(AMOUNT) * 0.15;
  var c = vec4f(0.0);
  for (var i = 0; i < 16; i++) {
    c += textureSampleLevel(src, samp, uv - d * (f32(i) / 15.0), 0.0);
  }
  return c / 16.0;
}
