// Blitz – eigener Effekt (VX Studio). Vertrag: shaders/effect.wgsl. Größen in Anteilen der
// Bildhöhe, Zufall nur per Ganzzahl-Hash (`hash_cell`): gleich in Vorschau und Export.
const AMOUNT = 0u;
const SPEED = 1u;

@fragment fn fs_effect(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let c = textureSampleLevel(src, samp, uv_of(pos), 0.0);
  let phase = fract(max(info.z, 0.0) * param(SPEED));
  let f = param(AMOUNT) * exp(-phase * 8.0);
  return vec4f(mix(c.rgb, vec3f(1.0), f), c.a);
}
