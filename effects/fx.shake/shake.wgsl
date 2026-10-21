// Wackeln – eigener Effekt (VX Studio). Vertrag: shaders/effect.wgsl. Größen in Anteilen der
// Bildhöhe, Zufall nur per Ganzzahl-Hash (`hash_cell`): gleich in Vorschau und Export.
const AMOUNT = 0u;
const SPEED = 1u;

// Weiches Zufallssignal −0,5…0,5 über die Zeit (Stützstellen per Ganzzahl-Hash).
fn wander(t: f32, k: f32) -> f32 {
  let i = floor(t);
  let f = fract(t);
  let u = f * f * (3.0 - 2.0 * f);
  return mix(hash_cell(vec2f(i, k), 7u), hash_cell(vec2f(i + 1.0, k), 7u), u) - 0.5;
}

@fragment fn fs_effect(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let k = param(AMOUNT);
  let t = max(info.z, 0.0) * param(SPEED);
  let aspect = info.x / info.y;
  // In Höhen-Einheiten rechnen, damit Drehen nicht verzerrt; leicht vergrößern, damit kein Rand sichtbar wird.
  var p = (uv_of(pos) - 0.5) * vec2f(aspect, 1.0);
  let zoom = 1.0 + 0.1 * k;
  let a = wander(t, 2.0) * 0.06 * k;
  p = mat2x2f(cos(a), sin(a), -sin(a), cos(a)) * (p / zoom);
  p += vec2f(wander(t, 0.0), wander(t, 1.0)) * 0.08 * k;
  return textureSampleLevel(src, samp, p / vec2f(aspect, 1.0) + 0.5, 0.0);
}
