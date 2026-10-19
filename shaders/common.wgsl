// Gemeinsame Bausteine der Render-Laufzeit – Vorschau (WebGPU) und Export (wgpu) laden genau diese
// Datei. Arbeitsfarbraum: lineares Rec.709 in Float16; gespeichert/angezeigt wird Rec.709-codiert.

// Rec.709-Übertragungsfunktion (BT.709 OETF) und ihre Umkehrung. Werte < 0 bzw. > 1 (aus Effekten)
// laufen über den linearen bzw. den Potenz-Zweig weiter, statt abgeschnitten zu werden.
fn rec709_to_linear(v: vec3f) -> vec3f {
  let lo = v / 4.5;
  let hi = pow((max(v, vec3f(0.0)) + 0.099) / 1.099, vec3f(1.0 / 0.45));
  return select(hi, lo, v < vec3f(0.081));
}

fn linear_to_rec709(l: vec3f) -> vec3f {
  let lo = l * 4.5;
  let hi = 1.099 * pow(max(l, vec3f(0.0)), vec3f(0.45)) - 0.099;
  return select(hi, lo, l < vec3f(0.018));
}

// Bildschirmfüllendes Dreieck (Eingangs-, Effekt- und Ausgabe-Pässe).
@vertex fn vs_full(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return vec4f(p * 2.0 - 1.0, 0.0, 1.0);
}

// Ausgabewert eines Bildpunkts (codiert, 0..1, deckend).
fn output_color(c: vec4f) -> vec4f {
  return vec4f(clamp(c.rgb, vec3f(0.0), vec3f(1.0)), 1.0);
}

// Ausgabe in 8 bit: feines, ortsfestes Dreiecks-Rauschen (±1 Stufe) statt hartem Abschneiden –
// Verläufe aus dem Float16-Arbeitsraum zeigen so keine Stufen. Gleich in Vorschau und Export.
fn hash2(p: vec2f) -> f32 {
  let q = fract(p * vec2f(0.1031, 0.1030));
  let r = q + dot(q, q.yx + 33.33);
  return fract((r.x + r.y) * r.x);
}

fn output_color_8bit(c: vec4f, p: vec2f) -> vec4f {
  let noise = hash2(p) + hash2(p + vec2f(57.0, 113.0)) - 1.0;
  return vec4f(clamp(c.rgb + vec3f(noise / 255.0), vec3f(0.0), vec3f(1.0)), 1.0);
}
