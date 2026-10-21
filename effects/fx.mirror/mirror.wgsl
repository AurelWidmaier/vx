// Spiegeln – eigener Effekt (VX Studio). Vertrag: shaders/effect.wgsl. Größen in Anteilen der
// Bildhöhe, Zufall nur per Ganzzahl-Hash (`hash_cell`): gleich in Vorschau und Export.
const MODE = 0u;

@fragment fn fs_effect(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  var uv = uv_of(pos);
  let mode = u32(param(MODE) + 0.5);
  if (mode != 1u) {
    uv.x = 0.5 - abs(uv.x - 0.5);
  }
  if (mode != 0u) {
    uv.y = 0.5 - abs(uv.y - 0.5);
  }
  return textureSampleLevel(src, samp, uv, 0.0);
}
