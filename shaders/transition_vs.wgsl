// Vertex-Stufe für Übergänge (gl-transitions-Vertrag, `effects/gl.*`): Vollbild-Dreieck, UV in
// [0, 1] mit Ursprung UNTEN links wie in GLSL. Die Fragment-Shader der Übergänge lesen ihre
// Bilder mit (u, 1 − v) – damit stimmen Richtungen („von oben“ …) wie im Original.
struct TransitionOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
};

@vertex fn vs_transition(@builtin(vertex_index) i: u32) -> TransitionOut {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u)) * 2.0 - 1.0;
  var o: TransitionOut;
  o.pos = vec4f(p, 0.0, 1.0);
  o.uv = 0.5 * (p + 1.0);
  return o;
}
