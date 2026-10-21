// Kaleidoskop – eigener Effekt (VX Studio). Vertrag: shaders/effect.wgsl. Größen in Anteilen der
// Bildhöhe, Zufall nur per Ganzzahl-Hash (`hash_cell`): gleich in Vorschau und Export.
const SEGMENTS = 0u;
const ROTATION = 1u;

@fragment fn fs_effect(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let aspect = info.x / info.y;
  let p = (uv_of(pos) - 0.5) * vec2f(aspect, 1.0);
  let seg = 6.2831853 / max(2.0, round(param(SEGMENTS)));
  var a = atan2(p.y, p.x) + radians(param(ROTATION));
  a = a - seg * floor(a / seg);
  a = abs(a - seg * 0.5);
  let q = length(p) * vec2f(cos(a), sin(a));
  // Außerhalb gespiegelt fortsetzen (kein Rand).
  let uv = q / vec2f(aspect, 1.0) + 0.5;
  let m = uv - 2.0 * floor(uv * 0.5);
  return textureSampleLevel(src, samp, 1.0 - abs(1.0 - m), 0.0);
}
