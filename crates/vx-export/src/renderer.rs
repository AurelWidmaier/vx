//! GPU-Compositor für den Export (wgpu, ohne Fenster).
//!
//! Gleiche Geometrie wie die Vorschau (`vx_core::geometry::layer_quad`) und gleiche Überblendung
//! (Alpha „source-over“ auf den gespeicherten 8-bit-Werten) – damit Export und Vorschau übereinstimmen.

use thiserror::Error;
use vx_core::geometry::layer_quad;
use vx_core::resolve::VideoLayer;
use wgpu::util::DeviceExt;

const SHADER: &str = r#"
struct Layer { opacity: f32 };
@group(0) @binding(0) var samp: sampler;
@group(0) @binding(1) var tex: texture_2d<f32>;
@group(0) @binding(2) var<uniform> layer: Layer;

struct VsOut { @builtin(position) pos: vec4f, @location(0) uv: vec2f };

@vertex fn vs(@location(0) pos: vec2f, @location(1) uv: vec2f) -> VsOut {
  var o: VsOut;
  o.pos = vec4f(pos, 0.0, 1.0);
  o.uv = uv;
  return o;
}

@fragment fn fs(i: VsOut) -> @location(0) vec4f {
  let c = textureSample(tex, samp, i.uv);
  return vec4f(c.rgb, c.a * layer.opacity);
}
"#;

#[derive(Debug, Error)]
pub enum RenderError {
    #[error("Keine GPU für den Export gefunden: {0}")]
    NoAdapter(String),
    #[error("GPU-Gerät konnte nicht erstellt werden: {0}")]
    Device(String),
    #[error("Bild konnte nicht von der GPU gelesen werden: {0}")]
    Readback(String),
}

/// Eine Ebene für ein Ausgabebild: decodiertes Quellbild (RGBA, bereits gedreht) + Angaben.
pub struct LayerImage<'a> {
    pub layer: &'a VideoLayer,
    pub rgba: &'a [u8],
    pub width: u32,
    pub height: u32,
}

pub struct Renderer {
    device: wgpu::Device,
    queue: wgpu::Queue,
    pipeline: wgpu::RenderPipeline,
    sampler: wgpu::Sampler,
    target: wgpu::Texture,
    readback: wgpu::Buffer,
    width: u32,
    height: u32,
    padded_row: u32,
}

impl Renderer {
    pub fn new(width: u32, height: u32) -> Result<Renderer, RenderError> {
        let instance = wgpu::Instance::new(wgpu::InstanceDescriptor::new_without_display_handle());
        let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
            power_preference: wgpu::PowerPreference::HighPerformance,
            ..Default::default()
        }))
        .map_err(|e| RenderError::NoAdapter(e.to_string()))?;
        let (device, queue) = pollster::block_on(adapter.request_device(&wgpu::DeviceDescriptor {
            label: Some("vx-export"),
            ..Default::default()
        }))
        .map_err(|e| RenderError::Device(e.to_string()))?;

        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("compositor"),
            source: wgpu::ShaderSource::Wgsl(SHADER.into()),
        });
        let format = wgpu::TextureFormat::Rgba8Unorm;
        let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("compositor"),
            layout: None,
            vertex: wgpu::VertexState {
                module: &module,
                entry_point: Some("vs"),
                compilation_options: Default::default(),
                buffers: &[Some(wgpu::VertexBufferLayout {
                    array_stride: 16,
                    step_mode: wgpu::VertexStepMode::Vertex,
                    attributes: &wgpu::vertex_attr_array![0 => Float32x2, 1 => Float32x2],
                })],
            },
            primitive: wgpu::PrimitiveState {
                topology: wgpu::PrimitiveTopology::TriangleStrip,
                ..Default::default()
            },
            depth_stencil: None,
            multisample: Default::default(),
            fragment: Some(wgpu::FragmentState {
                module: &module,
                entry_point: Some("fs"),
                compilation_options: Default::default(),
                targets: &[Some(wgpu::ColorTargetState {
                    format,
                    blend: Some(wgpu::BlendState {
                        color: wgpu::BlendComponent {
                            src_factor: wgpu::BlendFactor::SrcAlpha,
                            dst_factor: wgpu::BlendFactor::OneMinusSrcAlpha,
                            operation: wgpu::BlendOperation::Add,
                        },
                        alpha: wgpu::BlendComponent {
                            src_factor: wgpu::BlendFactor::One,
                            dst_factor: wgpu::BlendFactor::OneMinusSrcAlpha,
                            operation: wgpu::BlendOperation::Add,
                        },
                    }),
                    write_mask: wgpu::ColorWrites::ALL,
                })],
            }),
            multiview_mask: None,
            cache: None,
        });
        let sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            ..Default::default()
        });
        let target = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("frame"),
            size: wgpu::Extent3d {
                width,
                height,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
            view_formats: &[],
        });
        // Zeilen beim Zurücklesen müssen auf 256 Byte ausgerichtet sein.
        let padded_row = (width * 4).div_ceil(256) * 256;
        let readback = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("readback"),
            size: (padded_row * height) as u64,
            usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
            mapped_at_creation: false,
        });
        Ok(Renderer {
            device,
            queue,
            pipeline,
            sampler,
            target,
            readback,
            width,
            height,
            padded_row,
        })
    }

    /// Setzt ein Bild zusammen und liefert es als RGBA (dicht gepackt, Zeile für Zeile).
    pub fn render(
        &self,
        background: [f64; 4],
        layers: &[LayerImage],
    ) -> Result<Vec<u8>, RenderError> {
        let device = &self.device;
        let view = self.target.create_view(&Default::default());
        let mut encoder = device.create_command_encoder(&Default::default());

        // Ressourcen je Ebene vorbereiten (müssen den Render-Pass überleben).
        let prepared: Vec<(wgpu::Buffer, wgpu::BindGroup)> = layers
            .iter()
            .map(|l| {
                let texture = device.create_texture_with_data(
                    &self.queue,
                    &wgpu::TextureDescriptor {
                        label: Some("layer"),
                        size: wgpu::Extent3d {
                            width: l.width,
                            height: l.height,
                            depth_or_array_layers: 1,
                        },
                        mip_level_count: 1,
                        sample_count: 1,
                        dimension: wgpu::TextureDimension::D2,
                        format: wgpu::TextureFormat::Rgba8Unorm,
                        usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
                        view_formats: &[],
                    },
                    wgpu::util::TextureDataOrder::LayerMajor,
                    l.rgba,
                );
                // Quelle ist bereits gedreht (ffmpeg dreht beim Decodieren).
                let quad = layer_quad(
                    l.layer,
                    l.width as f64,
                    l.height as f64,
                    self.width as f64,
                    self.height as f64,
                    true,
                );
                let vertices = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                    label: Some("quad"),
                    contents: bytemuck::cast_slice(&quad),
                    usage: wgpu::BufferUsages::VERTEX,
                });
                let uniform = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                    label: Some("layer"),
                    contents: bytemuck::cast_slice(&[l.layer.opacity as f32, 0.0, 0.0, 0.0]),
                    usage: wgpu::BufferUsages::UNIFORM,
                });
                let bind = device.create_bind_group(&wgpu::BindGroupDescriptor {
                    label: Some("layer"),
                    layout: &self.pipeline.get_bind_group_layout(0),
                    entries: &[
                        wgpu::BindGroupEntry {
                            binding: 0,
                            resource: wgpu::BindingResource::Sampler(&self.sampler),
                        },
                        wgpu::BindGroupEntry {
                            binding: 1,
                            resource: wgpu::BindingResource::TextureView(
                                &texture.create_view(&Default::default()),
                            ),
                        },
                        wgpu::BindGroupEntry {
                            binding: 2,
                            resource: uniform.as_entire_binding(),
                        },
                    ],
                });
                (vertices, bind)
            })
            .collect();

        {
            let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("frame"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: &view,
                    depth_slice: None,
                    resolve_target: None,
                    ops: wgpu::Operations {
                        load: wgpu::LoadOp::Clear(wgpu::Color {
                            r: background[0],
                            g: background[1],
                            b: background[2],
                            a: 1.0,
                        }),
                        store: wgpu::StoreOp::Store,
                    },
                })],
                ..Default::default()
            });
            pass.set_pipeline(&self.pipeline);
            for (vertices, bind) in &prepared {
                pass.set_bind_group(0, bind, &[]);
                pass.set_vertex_buffer(0, vertices.slice(..));
                pass.draw(0..4, 0..1);
            }
        }
        encoder.copy_texture_to_buffer(
            wgpu::TexelCopyTextureInfo {
                texture: &self.target,
                mip_level: 0,
                origin: wgpu::Origin3d::ZERO,
                aspect: wgpu::TextureAspect::All,
            },
            wgpu::TexelCopyBufferInfo {
                buffer: &self.readback,
                layout: wgpu::TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(self.padded_row),
                    rows_per_image: Some(self.height),
                },
            },
            wgpu::Extent3d {
                width: self.width,
                height: self.height,
                depth_or_array_layers: 1,
            },
        );
        self.queue.submit([encoder.finish()]);

        let slice = self.readback.slice(..);
        let (tx, rx) = std::sync::mpsc::channel();
        slice.map_async(wgpu::MapMode::Read, move |r| {
            let _ = tx.send(r);
        });
        self.device
            .poll(wgpu::PollType::Wait {
                submission_index: None,
                timeout: None,
            })
            .map_err(|e| RenderError::Readback(e.to_string()))?;
        rx.recv()
            .map_err(|e| RenderError::Readback(e.to_string()))?
            .map_err(|e| RenderError::Readback(e.to_string()))?;

        let row = (self.width * 4) as usize;
        let mut out = Vec::with_capacity(row * self.height as usize);
        {
            let data = slice
                .get_mapped_range()
                .map_err(|e| RenderError::Readback(e.to_string()))?;
            for y in 0..self.height as usize {
                let start = y * self.padded_row as usize;
                out.extend_from_slice(&data[start..start + row]);
            }
        }
        self.readback.unmap();
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use vx_core::model::MediaKind;
    use vx_core::resolve::Transform;
    use vx_core::time::Flicks;

    fn layer(scale: f64, opacity: f64) -> VideoLayer {
        VideoLayer {
            clip_id: "c".into(),
            media_id: "m".into(),
            kind: MediaKind::Video,
            source_time: Flicks::ZERO,
            source_rotation: 0,
            transform: Transform {
                position: [0.0, 0.0],
                scale: [scale, scale],
                rotation: 0.0,
                flip: [false, false],
                crop: [0.0; 4],
            },
            opacity,
        }
    }

    fn solid(w: u32, h: u32, rgba: [u8; 4]) -> Vec<u8> {
        rgba.iter()
            .copied()
            .cycle()
            .take((w * h * 4) as usize)
            .collect()
    }

    fn px(img: &[u8], w: u32, x: u32, y: u32) -> [u8; 4] {
        let o = ((y * w + x) * 4) as usize;
        [img[o], img[o + 1], img[o + 2], img[o + 3]]
    }

    /// Ohne GPU (z. B. CI ohne Treiber) wird übersprungen statt fehlzuschlagen.
    fn renderer(w: u32, h: u32) -> Option<Renderer> {
        match Renderer::new(w, h) {
            Ok(r) => Some(r),
            Err(e) => {
                eprintln!("übersprungen: {e}");
                None
            }
        }
    }

    #[test]
    fn letterboxes_and_blends_like_the_preview() {
        let Some(r) = renderer(90, 160) else { return };
        // Rotes 16:9-Bild in 9:16 → oben/unten schwarzer Rand, Mitte rot.
        let red = solid(160, 90, [255, 0, 0, 255]);
        let l = layer(1.0, 1.0);
        let img = r
            .render(
                [0.0, 0.0, 0.0, 1.0],
                &[LayerImage {
                    layer: &l,
                    rgba: &red,
                    width: 160,
                    height: 90,
                }],
            )
            .unwrap();
        assert_eq!(img.len(), 90 * 160 * 4);
        assert_eq!(px(&img, 90, 45, 80), [255, 0, 0, 255]);
        assert_eq!(px(&img, 90, 45, 10), [0, 0, 0, 255]);

        // Halbtransparente grüne Ebene darüber, halb so groß → Mischfarbe in der Mitte.
        let green = solid(160, 90, [0, 255, 0, 255]);
        let top = layer(0.5, 0.5);
        let img = r
            .render(
                [0.0, 0.0, 0.0, 1.0],
                &[
                    LayerImage {
                        layer: &l,
                        rgba: &red,
                        width: 160,
                        height: 90,
                    },
                    LayerImage {
                        layer: &top,
                        rgba: &green,
                        width: 160,
                        height: 90,
                    },
                ],
            )
            .unwrap();
        let [r_, g, b, _] = px(&img, 90, 45, 80);
        assert!(
            (126..=129).contains(&r_) && (126..=129).contains(&g) && b == 0,
            "{r_} {g} {b}"
        );
        // Außerhalb der kleinen Ebene bleibt es rot.
        assert_eq!(px(&img, 90, 5, 80), [255, 0, 0, 255]);
    }
}
