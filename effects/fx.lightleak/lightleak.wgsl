// Lichteinfall – eigener Effekt (VX Studio). Vertrag: shaders/effect.wgsl. Größen in Anteilen der
// Bildhöhe, Zufall nur per Ganzzahl-Hash (`hash_cell`): gleich in Vorschau und Export.
const AMOUNT = 0u;
const SPEED = 1u;
const COLOR = 2u;

@fragment fn fs_effect(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let base = textureSampleLevel(src, samp, uv_of(pos), 0.0);
  let aspect = info.x / info.y;
  let p = uv_of(pos) * vec2f(aspect, 1.0);
  let t = max(info.z, 0.0) * param(SPEED);
  // Zwei weiche Lichtflecken wandern über den Rand.
  let c1 = vec2f(aspect * (0.15 + 0.25 * sin(t * 1.3)), 0.2 + 0.3 * cos(t));
  let c2 = vec2f(aspect * (0.9 + 0.2 * cos(t * 0.7)), 0.75 + 0.25 * sin(t * 1.1));
  let g = exp(-dot(p - c1, p - c1) * 4.0) + 0.6 * exp(-dot(p - c2, p - c2) * 6.0);
  let tint = rec709_to_linear(vec3f(param(COLOR), param(COLOR + 1u), param(COLOR + 2u)));
  let leak = clamp(tint * g * param(AMOUNT) * 1.5, vec3f(0.0), vec3f(1.0));
  // „Negativ multiplizieren“: hellt auf, ohne auszubrennen.
  return vec4f(1.0 - (1.0 - clamp(base.rgb, vec3f(0.0), vec3f(1.0))) * (1.0 - leak), base.a);
}
