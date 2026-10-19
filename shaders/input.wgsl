// Eingangs-Pass einer Ebene: Quellbild 1:1 (gleiche Größe, Bildpunkt für Bildpunkt) in den linearen
// Arbeitsfarbraum. `source_texel` liefert der Vorspann der Laufzeit (Vorschau: VideoFrame,
// Export: 16-bit-Textur aus ffmpeg) – beide codiert in Rec.709, 0..1.

@fragment fn fs_input(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let c = source_texel(vec2u(pos.xy));
  return vec4f(rec709_to_linear(c.rgb), c.a);
}
