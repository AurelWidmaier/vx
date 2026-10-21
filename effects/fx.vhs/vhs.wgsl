// VHS – eigener Effekt (VX Studio). Vertrag: shaders/effect.wgsl. Größen in Anteilen der
// Bildhöhe, Zufall nur per Ganzzahl-Hash (`hash_cell`): gleich in Vorschau und Export.

// Anzeigerichtung: Clip-Effekte sehen das Quellbild vor der Drehung (`info.w`, Grad im
// Uhrzeigersinn). Gerechnet wird in Anzeige-Koordinaten, damit „waagerecht“ auch bei gedrehten
// Handyvideos waagerecht ist. Effekt-Clips haben Drehung 0.
fn turned() -> bool {
  return (info.w > 45.0 && info.w < 135.0) || (info.w >= 225.0 && info.w < 315.0);
}

/// Bildgröße in Anzeigerichtung (Bildpunkte).
fn dsize() -> vec2f {
  return select(info.xy, info.yx, turned());
}

/// Anteil der Bildhöhe (Anzeigerichtung) in Bildpunkten.
fn dheight_px(fraction: f32) -> f32 {
  return fraction * dsize().y;
}

/// Anzeige-Koordinate (0..1) dieses Bildpunkts.
fn duv(pos: vec4f) -> vec2f {
  let u = uv_of(pos);
  if (info.w > 45.0 && info.w < 135.0) {
    return vec2f(1.0 - u.y, u.x);
  }
  if (info.w >= 135.0 && info.w < 225.0) {
    return 1.0 - u;
  }
  if (info.w >= 225.0 && info.w < 315.0) {
    return vec2f(u.y, 1.0 - u.x);
  }
  return u;
}

/// Bild an einer Anzeige-Koordinate abtasten.
fn fx_sample(d: vec2f) -> vec4f {
  var u = d;
  if (info.w > 45.0 && info.w < 135.0) {
    u = vec2f(d.y, 1.0 - d.x);
  } else if (info.w >= 135.0 && info.w < 225.0) {
    u = 1.0 - d;
  } else if (info.w >= 225.0 && info.w < 315.0) {
    u = vec2f(1.0 - d.y, d.x);
  }
  return textureSampleLevel(src, samp, u, 0.0);
}

const AMOUNT = 0u;

@fragment fn fs_effect(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let uv = duv(pos);
  let k = param(AMOUNT);
  let t = max(info.z, 0.0);
  let seed = u32(floor(t * 30.0));
  // 480 Bildzeilen wie ein Band: jede Zeile wackelt leicht, ein Störband wandert nach unten.
  let line = floor(uv.y * 480.0);
  let wobble = (hash_cell(vec2f(line, 0.0), seed) - 0.5) * 0.002 * k;
  let band = 1.0 - smoothstep(0.0, 0.03, abs(uv.y - fract(t * 0.15)));
  let x = uv.x + wobble + band * 0.01 * k;
  let c0 = fx_sample(vec2f(x, uv.y));
  // Farbe verschmiert und leicht nach rechts versetzt (Farbträger mit wenig Bandbreite).
  var chroma = vec3f(0.0);
  for (var i = 0; i < 5; i++) {
    let o = (f32(i) - 2.0) * 0.003 * k - 0.004 * k;
    chroma += fx_sample(vec2f(x + o, uv.y)).rgb;
  }
  chroma /= 5.0;
  let y = luma(c0.rgb);
  var c = vec3f(y) + (chroma - vec3f(luma(chroma))) * (1.0 - 0.3 * k);
  // Zeilenstruktur, Rauschen, wärmer und flauer.
  let s = abs(fract(uv.y * 270.0) - 0.5) * 2.0;
  c *= 1.0 - 0.18 * k * s;
  // Krummer Maßstab: Zellgrenzen fallen nie genau auf Bildpunkt-Mitten (sonst entscheidet Rundung).
  c += vec3f((hash_cell(vec2f(floor(uv.x * 397.3), line), seed) - 0.5) * 0.06 * k);
  c = mix(c, c * vec3f(1.05, 1.0, 0.9) + vec3f(0.015), k);
  return vec4f(max(c, vec3f(0.0)), c0.a);
}
