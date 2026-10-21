// Anpassungs-/Effekt-Clip nur dort, wo darunter Medien liegen: Farbe aus dem Ergebnis der
// Effekt-Kette, Deckung (Alpha) aus dem Bild davor. Der Hintergrund hat Deckung 0 (beim
// Zusammensetzen mit Alpha 0 gelöscht), Ebenen addieren ihre Deckung – so bleiben Ränder im
// Format (z. B. schwarze Balken) unberührt, auch wenn ein Effekt Bildinhalt verschiebt.
// Gleich in Vorschau und Export.

@group(0) @binding(0) var effected: texture_2d<f32>;
@group(0) @binding(1) var before: texture_2d<f32>;

@fragment fn fs_coverage(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let p = vec2u(pos.xy);
  return vec4f(textureLoad(effected, p, 0).rgb, textureLoad(before, p, 0).a);
}
