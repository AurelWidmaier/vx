// Zusammensetzen: jede Ebene als Viereck (Geometrie aus `vx_core::geometry::layer_quad`) auf das
// Bild. Die Ebene liegt linear vor; überblendet wird – wie in gängigen Schnittprogrammen – in
// codierten Werten („source-over“ mit Deckkraft), in Float16.

struct Layer { opacity: f32 };
@group(0) @binding(0) var samp: sampler;
@group(0) @binding(1) var layer_tex: texture_2d<f32>;
@group(0) @binding(2) var<uniform> layer: Layer;

struct VsOut { @builtin(position) pos: vec4f, @location(0) uv: vec2f };

@vertex fn vs(@location(0) pos: vec2f, @location(1) uv: vec2f) -> VsOut {
  var o: VsOut;
  o.pos = vec4f(pos, 0.0, 1.0);
  o.uv = uv;
  return o;
}

@fragment fn fs_compose(i: VsOut) -> @location(0) vec4f {
  let c = textureSample(layer_tex, samp, i.uv);
  return vec4f(linear_to_rec709(c.rgb), c.a * layer.opacity);
}
