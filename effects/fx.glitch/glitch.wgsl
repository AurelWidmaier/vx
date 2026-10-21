// Glitch – eigener Effekt (VX Studio). Vertrag: shaders/effect.wgsl. Größen in Anteilen der
// Bildhöhe, Zufall nur per Ganzzahl-Hash (`hash_cell`): gleich in Vorschau und Export.
const AMOUNT = 0u;
const SPEED = 1u;

@fragment fn fs_effect(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let uv = uv_of(pos);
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
  let g = textureSampleLevel(src, samp, suv, 0.0);
  let r = textureSampleLevel(src, samp, vec2f(fract(suv.x + split), suv.y), 0.0).r;
  let b = textureSampleLevel(src, samp, vec2f(fract(suv.x - split), suv.y), 0.0).b;
  return vec4f(r, g.g, b, g.a);
}
