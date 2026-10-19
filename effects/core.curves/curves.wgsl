// Kurven: je Kurve 64 Stützstellen (von vx-core abgetastet, monoton kubisch), hier nur linear
// dazwischen. Reihenfolge der Werte: Leuchtkraft, Rot, Grün, Blau. Gerechnet in Rec.709-Werten:
// erst die Kanal-Kurven, dann die Leuchtkraft-Kurve auf die Luminanz (Abstand auf alle Kanäle,
// damit die Sättigung bleibt).

const SAMPLES = 64u;

fn curve(index: u32, v: f32) -> f32 {
  let x = clamp(v, 0.0, 1.0) * f32(SAMPLES - 1u);
  let i = min(u32(floor(x)), SAMPLES - 2u);
  let f = x - f32(i);
  let base = index * SAMPLES;
  return mix(param(base + i), param(base + i + 1u), f);
}

@fragment fn fs_effect(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let c = textureSampleLevel(src, samp, uv_of(pos), 0.0);
  let e = linear_to_rec709(max(c.rgb, vec3f(0.0)));
  var o = vec3f(curve(1u, e.r), curve(2u, e.g), curve(3u, e.b));
  let l = luma(o);
  o += vec3f(curve(0u, l) - l);
  return vec4f(rec709_to_linear(o), c.a);
}
