// Farbräder (Primärkorrektur): Schatten = Lift, Mitten = Gamma, Lichter = Gain, Offset – je Rad
// R, G, B (Farbverschiebung) und Helligkeit (auf alle Kanäle). In Rec.709-Werten:
//   o = ((e + lift·(1 − e)) · (1 + gain)) ^ gamma-Exponent + offset, dann mit der Intensität gemischt.
// Werte: 0 Intensität, dann je Rad 4 (R, G, B, Helligkeit) ab 1, 17 Modus (0 Primär, 1 Log),
// 18/19 Grenzen Schatten/Lichter (Log).
//
// Log-Modus (Farbmanagement): Verschiebungen im logarithmischen Raum, je Rad nur in seinem
// Tonbereich (weiche Übergänge an den Grenzen) – feiner und gezielter als Lift/Gamma/Gain.
// Log-Raum: L = (log2(x + 1/256) + 8) / 8 → Schwarz 0, Weiß ≈ 1, 18 % Grau ≈ 0,69.

fn wheel(i: u32) -> vec3f {
  let b = 1u + 4u * i;
  return vec3f(param(b), param(b + 1u), param(b + 2u)) + vec3f(param(b + 3u));
}

fn to_log(x: vec3f) -> vec3f {
  return (log2(max(x, vec3f(0.0)) + 1.0 / 256.0) + 8.0) / 8.0;
}

fn from_log(l: vec3f) -> vec3f {
  return exp2(l * 8.0 - 8.0) - 1.0 / 256.0;
}

fn log_wheels(c: vec3f) -> vec3f {
  let l = to_log(c);
  let y = (log2(max(luma(c), 0.0) + 1.0 / 256.0) + 8.0) / 8.0;
  let soft = 0.08;
  let ws = 1.0 - smoothstep(param(18u) - soft, param(18u) + soft, y);
  let wh = smoothstep(param(19u) - soft, param(19u) + soft, y);
  let wm = clamp(1.0 - ws - wh, 0.0, 1.0);
  let shift = (wheel(0u) * ws + wheel(1u) * wm + wheel(2u) * wh + wheel(3u)) * 0.08;
  return from_log(l + shift);
}

@fragment fn fs_effect(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let c = textureSampleLevel(src, samp, uv_of(pos), 0.0);
  if (param(17u) > 0.5) {
    return vec4f(mix(c.rgb, log_wheels(c.rgb), param(0u)), c.a);
  }
  let e = linear_to_rec709(max(c.rgb, vec3f(0.0)));
  let lift = wheel(0u) * 0.4;
  let gamma = wheel(1u);
  let gain = wheel(2u);
  let offset = wheel(3u) * 0.25;
  var o = (e + lift * (1.0 - e)) * (1.0 + gain);
  // Mitten: Exponent < 1 hellt auf (positive Werte), > 1 dunkelt ab.
  o = pow(max(o, vec3f(0.0)), exp2(-0.8 * gamma));
  o += offset;
  o = mix(e, o, param(0u));
  return vec4f(rec709_to_linear(o), c.a);
}
