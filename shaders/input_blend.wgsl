// Zwischenbild („Mischen“ bei Zeitlupe): zwei aufeinanderfolgende Quellbilder, beide schon durch
// den Eingangs-Pass im linearen Raum, mit dem Anteil des nächsten Bilds gemischt (physikalisch
// richtige Überblendung). Gleich in Vorschau und Export.

@group(0) @binding(0) var blend_a: texture_2d<f32>;
@group(0) @binding(1) var blend_b: texture_2d<f32>;
@group(0) @binding(2) var<uniform> blend_w: vec4f;

@fragment fn fs_blend(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let p = vec2u(pos.xy);
  return mix(textureLoad(blend_a, p, 0), textureLoad(blend_b, p, 0), blend_w.x);
}
