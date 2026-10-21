// Verpixeln – eigener Effekt (VX Studio). Vertrag: shaders/effect.wgsl. Größen in Anteilen der
// Bildhöhe, Zufall nur per Ganzzahl-Hash (`hash_cell`): gleich in Vorschau und Export.
const SIZE = 0u;

@fragment fn fs_effect(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  // Zellen bis 10 % der Bildhöhe, von der Bildmitte aus ausgerichtet.
  let cell = max(1.0, height_px(0.005 + param(SIZE) * 0.095));
  let center = info.xy * 0.5;
  let p = (floor((pos.xy - center) / cell) + 0.5) * cell + center;
  return textureSampleLevel(src, samp, p / info.xy, 0.0);
}
