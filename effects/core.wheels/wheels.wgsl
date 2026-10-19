// Farbräder (Primärkorrektur): Schatten = Lift, Mitten = Gamma, Lichter = Gain, Offset – je Rad
// R, G, B (Farbverschiebung) und Helligkeit (auf alle Kanäle). In Rec.709-Werten:
//   o = ((e + lift·(1 − e)) · (1 + gain)) ^ gamma-Exponent + offset, dann mit der Intensität gemischt.
// Werte: 0 Intensität, dann je Rad 4 (R, G, B, Helligkeit) ab 1.

fn wheel(i: u32) -> vec3f {
  let b = 1u + 4u * i;
  return vec3f(param(b), param(b + 1u), param(b + 2u)) + vec3f(param(b + 3u));
}

@fragment fn fs_effect(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let c = textureSampleLevel(src, samp, uv_of(pos), 0.0);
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
