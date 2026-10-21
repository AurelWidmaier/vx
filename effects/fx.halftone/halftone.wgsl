// Raster – eigener Effekt (VX Studio). Vertrag: shaders/effect.wgsl. Größen in Anteilen der
// Bildhöhe, Zufall nur per Ganzzahl-Hash (`hash_cell`): gleich in Vorschau und Export.
const SIZE = 0u;

@fragment fn fs_effect(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  // Farbige Punkte, Fläche nach Helligkeit, Raster bis 3,4 % der Bildhöhe.
  let cell = max(3.0, height_px(0.004 + param(SIZE) * 0.03));
  let center = info.xy * 0.5;
  let id = floor((pos.xy - center) / cell);
  let mid = (id + 0.5) * cell + center;
  let c = textureSampleLevel(src, samp, mid / info.xy, 0.0);
  let r = 0.7071 * sqrt(clamp(luma(c.rgb), 0.0, 1.0));
  let d = length(pos.xy - mid) / cell;
  let aa = 1.0 / cell;
  let m = 1.0 - smoothstep(r - aa, r + aa, d);
  return vec4f(c.rgb / max(0.05, r * r * 3.1416) * m * 0.5 + c.rgb * 0.15, c.a);
}
