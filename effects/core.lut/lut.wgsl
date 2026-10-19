// LUT (`.cube`): 3D trilinear zwischen den Texelmitten bzw. 1D je Kanal (x-Achse). Eingang sind
// Rec.709-Werte, auf DOMAIN_MIN … DOMAIN_MAX der Datei abgebildet; Ergebnis mit der Intensität
// gemischt. Die Textur (`lut`) und ihre Angaben (`lut_info`) stellt die Laufzeit bereit.

@fragment fn fs_effect(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let c = textureSampleLevel(src, samp, uv_of(pos), 0.0);
  let e = linear_to_rec709(max(c.rgb, vec3f(0.0)));
  let dmin = lut_info[0].xyz;
  let dmax = lut_info[1].xyz;
  let u = clamp((e - dmin) / max(dmax - dmin, vec3f(1e-6)), vec3f(0.0), vec3f(1.0));
  let n = f32(textureDimensions(lut).x);
  let t = u * (n - 1.0) / n + 0.5 / n;
  var o: vec3f;
  if (lut_info[0].w < 2.0) {
    o = vec3f(
      textureSampleLevel(lut, samp, vec3f(t.r, 0.5, 0.5), 0.0).r,
      textureSampleLevel(lut, samp, vec3f(t.g, 0.5, 0.5), 0.0).g,
      textureSampleLevel(lut, samp, vec3f(t.b, 0.5, 0.5), 0.0).b,
    );
  } else {
    o = textureSampleLevel(lut, samp, t, 0.0).rgb;
  }
  o = mix(e, o, param(0u));
  return vec4f(rec709_to_linear(o), c.a);
}
