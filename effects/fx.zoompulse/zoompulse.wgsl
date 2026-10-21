// Zoom-Puls – eigener Effekt (VX Studio). Vertrag: shaders/effect.wgsl. Größen in Anteilen der
// Bildhöhe, Zufall nur per Ganzzahl-Hash (`hash_cell`): gleich in Vorschau und Export.
const AMOUNT = 0u;
const SPEED = 1u;

@fragment fn fs_effect(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  // Je Takt ein Stoß, der schnell abklingt (wie auf den Beat).
  let phase = fract(max(info.z, 0.0) * param(SPEED));
  let scale = 1.0 + param(AMOUNT) * 0.25 * exp(-phase * 6.0);
  return textureSampleLevel(src, samp, (uv_of(pos) - 0.5) / scale + 0.5, 0.0);
}
