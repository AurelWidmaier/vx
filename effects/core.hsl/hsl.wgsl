// HSL: je Farbbereich (Rot, Orange, Gelb, Grün, Cyan, Blau, Violett, Magenta) Farbton, Sättigung,
// Helligkeit. Gerechnet in Rec.709-Werten (HSV), Gewichte stückweise linear zwischen benachbarten
// Bereichsmitten (Summe 1), graue Bildpunkte bleiben unberührt. Parameter je Bereich: 3·i + 0/1/2.

// Bereichsmitten in Grad (wie die Farbpunkte im Inspector).
const CENTERS = array<f32, 8>(0.0, 30.0, 60.0, 120.0, 180.0, 225.0, 270.0, 315.0);
// Farbton-Verschiebung bei ±100 in Grad.
const HUE_SHIFT = 30.0;

fn rgb_to_hsv(c: vec3f) -> vec3f {
  let mx = max(c.r, max(c.g, c.b));
  let mn = min(c.r, min(c.g, c.b));
  let d = mx - mn;
  var h = 0.0;
  if (d > 1e-6) {
    if (mx == c.r) {
      h = (c.g - c.b) / d;
    } else if (mx == c.g) {
      h = (c.b - c.r) / d + 2.0;
    } else {
      h = (c.r - c.g) / d + 4.0;
    }
    h = fract(h / 6.0 + 1.0);
  }
  return vec3f(h, select(0.0, d / mx, mx > 1e-6), mx);
}

fn hsv_to_rgb(hsv: vec3f) -> vec3f {
  let k = vec3f(1.0, 2.0 / 3.0, 1.0 / 3.0);
  let p = abs(fract(vec3f(hsv.x) + k) * 6.0 - 3.0);
  return hsv.z * mix(vec3f(1.0), clamp(p - 1.0, vec3f(0.0), vec3f(1.0)), hsv.y);
}

@fragment fn fs_effect(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let base = textureSampleLevel(src, samp, uv_of(pos), 0.0);
  let e = linear_to_rec709(max(base.rgb, vec3f(0.0)));
  let hsv = rgb_to_hsv(e);
  if (hsv.y < 1e-4) {
    return base;
  }
  // Benachbarte Bereiche finden, zwischen denen der Farbton liegt (mit Umlauf 315° → 360°).
  let deg = hsv.x * 360.0;
  var dh = 0.0;
  var ds = 0.0;
  var dl = 0.0;
  for (var i = 0u; i < 8u; i++) {
    let a = CENTERS[i];
    let b = select(CENTERS[i + 1u], 360.0, i == 7u);
    if (deg >= a && deg < b) {
      let t = (deg - a) / (b - a);
      let j = (i + 1u) % 8u;
      dh = mix(param(3u * i), param(3u * j), t);
      ds = mix(param(3u * i + 1u), param(3u * j + 1u), t);
      dl = mix(param(3u * i + 2u), param(3u * j + 2u), t);
    }
  }
  // Je grauer der Bildpunkt, desto weniger wirkt HSL.
  let w = smoothstep(0.02, 0.2, hsv.y);
  let h = fract(hsv.x + dh * w * HUE_SHIFT / 360.0 + 1.0);
  let s = clamp(hsv.y * (1.0 + ds * w), 0.0, 1.0);
  let v = hsv.z * exp2(dl * w * 0.8);
  return vec4f(rec709_to_linear(hsv_to_rgb(vec3f(h, s, v))), base.a);
}
