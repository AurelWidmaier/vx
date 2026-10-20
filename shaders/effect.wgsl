// Vertrag für Effekt-Shader (`effects/<id>/*.wgsl`), gleich in Vorschau und Export. Ein Effekt
// besteht aus Pässen (Manifest `passes`, Einstieg `@fragment fn …(@builtin(position) pos: vec4f)
// -> @location(0) vec4f`). Alle Bilder sind linear (Rec.709, Float16) und haben dieselbe Größe.
//
//   src   Ergebnis des vorigen Passes (beim ersten Pass = Eingang des Effekts)
//   orig  Eingang des Effekts (unverändert, für Pässe, die beides brauchen)
//   fx    Parameter in Manifest-Reihenfolge, `param(i)`
//   info  Breite, Höhe (Bildpunkte), Quellzeit (s), Drehung bis zur Anzeigerichtung (Grad, im Uhrzeigersinn)
//   lut   Datei-Textur (Manifest `resource`), `lut_info` Domain + Art
//
// Radien und Rauschgrößen in Anteilen der Bildhöhe rechnen (`height_px`), nie in festen Pixeln:
// sonst sähe die kleine Vorschau anders aus als der Export.

@group(0) @binding(0) var samp: sampler;
@group(0) @binding(1) var src: texture_2d<f32>;
@group(0) @binding(2) var orig: texture_2d<f32>;
@group(0) @binding(3) var<uniform> fx: array<vec4f, 256>;
@group(0) @binding(4) var<uniform> info: vec4f;
// Datei-Textur des Effekts (LUT; sonst 1×1×1) und ihre Angaben: [0] = Domain-Min + Art (1 = 1D,
// 3 = 3D), [1] = Domain-Max.
@group(0) @binding(5) var lut: texture_3d<f32>;
@group(0) @binding(6) var<uniform> lut_info: array<vec4f, 2>;

fn param(i: u32) -> f32 {
  return fx[i / 4u][i % 4u];
}

fn uv_of(pos: vec4f) -> vec2f {
  return pos.xy / info.xy;
}

/// `fraction` der Bildhöhe in Bildpunkten.
fn height_px(fraction: f32) -> f32 {
  return fraction * info.y;
}

fn luma(c: vec3f) -> f32 {
  return dot(c, vec3f(0.2126, 0.7152, 0.0722));
}
