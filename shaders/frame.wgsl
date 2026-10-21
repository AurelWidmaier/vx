// Anpassungsclip: das bisher zusammengesetzte Bild (Rec.709-codiert, Float16) 1:1 zurück in den
// linearen Arbeitsraum holen, damit dieselben Effekte wie auf Ebenen darauf laufen können. Alpha =
// Deckung durch Medien (siehe `coverage.wgsl`), bleibt erhalten.

@group(0) @binding(0) var frame_tex: texture_2d<f32>;

@fragment fn fs_frame_to_linear(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let c = textureLoad(frame_tex, vec2u(pos.xy), 0);
  return vec4f(rec709_to_linear(c.rgb), c.a);
}
