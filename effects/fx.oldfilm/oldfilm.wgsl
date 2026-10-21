// Alter Film – eigener Effekt (VX Studio). Vertrag: shaders/effect.wgsl. Größen in Anteilen der
// Bildhöhe, Zufall nur per Ganzzahl-Hash (`hash_cell`): gleich in Vorschau und Export.
const SEPIA = 0u;
const GRAIN = 1u;
const FLICKER = 2u;
const SCRATCHES = 3u;
const VIGNETTE = 4u;

@fragment fn fs_effect(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let uv = uv_of(pos);
  let base = textureSampleLevel(src, samp, uv, 0.0);
  // 24 Bilder pro Sekunde wie Film
  let frame = u32(floor(max(info.z, 0.0) * 24.0));
  let y = luma(base.rgb);
  var c = mix(base.rgb, vec3f(y) * vec3f(1.07, 0.9, 0.68), param(SEPIA));
  c *= 1.0 + (hash_cell(vec2f(0.0, 0.0), frame) - 0.5) * 0.3 * param(FLICKER);
  let cell = floor(uv * vec2f(info.x / info.y, 1.0) * 500.0);
  c += vec3f((hash_cell(cell, frame) - 0.5) * 0.25 * param(GRAIN) * (0.3 + y));
  // Bis zu drei senkrechte Kratzer, je zwei Bilder lang
  for (var i = 0; i < 3; i++) {
    let s = frame / 2u;
    if (hash_cell(vec2f(f32(i), 5.0), s) < param(SCRATCHES) * 0.6) {
      let x = hash_cell(vec2f(f32(i), 6.0), s);
      let d = abs(uv.x - x) * info.x / height_px(0.0015);
      c = mix(c, vec3f(0.9), (1.0 - smoothstep(0.0, 1.0, d)) * 0.6);
    }
  }
  let p = (uv - 0.5) * vec2f(info.x / info.y, 1.0);
  c *= 1.0 - param(VIGNETTE) * smoothstep(0.4, 0.95, length(p));
  return vec4f(max(c, vec3f(0.0)), base.a);
}
