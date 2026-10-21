// VHS – eigener Effekt (VX Studio). Vertrag: shaders/effect.wgsl. Größen in Anteilen der
// Bildhöhe, Zufall nur per Ganzzahl-Hash (`hash_cell`): gleich in Vorschau und Export.
const AMOUNT = 0u;

@fragment fn fs_effect(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let uv = uv_of(pos);
  let k = param(AMOUNT);
  let t = max(info.z, 0.0);
  let seed = u32(floor(t * 30.0));
  // 480 Bildzeilen wie ein Band: jede Zeile wackelt leicht, ein Störband wandert nach unten.
  let line = floor(uv.y * 480.0);
  let wobble = (hash_cell(vec2f(line, 0.0), seed) - 0.5) * 0.002 * k;
  let band = 1.0 - smoothstep(0.0, 0.03, abs(uv.y - fract(t * 0.15)));
  let x = uv.x + wobble + band * 0.01 * k;
  let c0 = textureSampleLevel(src, samp, vec2f(x, uv.y), 0.0);
  // Farbe verschmiert und leicht nach rechts versetzt (Farbträger mit wenig Bandbreite).
  var chroma = vec3f(0.0);
  for (var i = 0; i < 5; i++) {
    let o = (f32(i) - 2.0) * 0.003 * k - 0.004 * k;
    chroma += textureSampleLevel(src, samp, vec2f(x + o, uv.y), 0.0).rgb;
  }
  chroma /= 5.0;
  let y = luma(c0.rgb);
  var c = vec3f(y) + (chroma - vec3f(luma(chroma))) * (1.0 - 0.3 * k);
  // Zeilenstruktur, Rauschen, wärmer und flauer.
  let s = abs(fract(uv.y * 270.0) - 0.5) * 2.0;
  c *= 1.0 - 0.18 * k * s;
  c += vec3f((hash_cell(vec2f(floor(uv.x * 400.0), line), seed) - 0.5) * 0.06 * k);
  c = mix(c, c * vec3f(1.05, 1.0, 0.9) + vec3f(0.015), k);
  return vec4f(max(c, vec3f(0.0)), c0.a);
}
