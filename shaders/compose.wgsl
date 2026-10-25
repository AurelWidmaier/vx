// Zusammensetzen: jede Ebene als Viereck (Geometrie aus `vx_core::geometry::compose_geometry`) auf
// das Bild. Die Ebene liegt linear vor; überblendet wird – wie in gängigen Schnittprogrammen – in
// codierten Werten („source-over“ mit Deckkraft), in Float16.
//
// Clip-Stil (`core.style`): abgerundeter Kasten (Abstandsfeld), Rand innen, Schlagschatten darunter.
// Das Viereck ist dafür um den Schatten erweitert; `local` = Lage zur Kastenmitte in Sequenz-Pixeln.

struct Layer {
  opacity: f32,
  radius: f32,
  border: f32,
  blur: f32,
  // Halbe Kastengröße (0 = ohne Stil) und Schattenversatz, beides in Sequenz-Pixeln.
  half: vec2f,
  offset: vec2f,
  border_color: vec4f,
  shadow_color: vec4f,
};
@group(0) @binding(0) var samp: sampler;
@group(0) @binding(1) var layer_tex: texture_2d<f32>;
@group(0) @binding(2) var<uniform> layer: Layer;

struct VsOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
  @location(1) local: vec2f,
};

@vertex fn vs(@location(0) pos: vec2f, @location(1) uv: vec2f, @location(2) local: vec2f) -> VsOut {
  var o: VsOut;
  o.pos = vec4f(pos, 0.0, 1.0);
  o.uv = uv;
  o.local = local;
  return o;
}

// Abstand zum abgerundeten Kasten (negativ = innen), Inigo Quilez `sdRoundBox`.
fn round_box(p: vec2f, half: vec2f, r: f32) -> f32 {
  let q = abs(p) - half + vec2f(r);
  return length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0) - r;
}

@fragment fn fs_compose(i: VsOut) -> @location(0) vec4f {
  // Abtasten und Ableitungen vor jeder Verzweigung (gleichförmiger Kontrollfluss).
  let c = textureSample(layer_tex, samp, i.uv);
  let px = max(length(fwidth(i.local)) * 0.7071, 1e-4);
  if (layer.half.x <= 0.0) {
    return vec4f(linear_to_rec709(c.rgb), c.a * layer.opacity);
  }
  let r = min(layer.radius, min(layer.half.x, layer.half.y));
  let d = round_box(i.local, layer.half, r);
  // Kantenglättung über einen Bildpunkt der Ausgabe.
  let inside = clamp(0.5 - d / px, 0.0, 1.0);
  // Inhalt vormultipliziert, außerhalb des Kastens weg.
  let a = c.a * inside;
  var p = vec4f(linear_to_rec709(c.rgb) * a, a);
  if (layer.border > 0.0) {
    let ring = inside * (1.0 - clamp(0.5 - (d + layer.border) / px, 0.0, 1.0));
    let k = ring * layer.border_color.a;
    p = vec4f(layer.border_color.rgb * k, k) + p * (1.0 - k);
  }
  if (layer.shadow_color.a > 0.0) {
    let ds = round_box(i.local - layer.offset, layer.half, r);
    let soft = max(layer.blur, px);
    let s = layer.shadow_color.a * (1.0 - smoothstep(-soft, soft, ds));
    // Schatten liegt unter dem Inhalt.
    p = p + vec4f(layer.shadow_color.rgb * s, s) * (1.0 - p.a);
  }
  if (p.a <= 0.0) {
    return vec4f(0.0);
  }
  return vec4f(p.rgb / p.a, p.a * layer.opacity);
}
