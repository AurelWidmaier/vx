//! GPU-Compositor für den Export (wgpu, ohne Fenster).
//!
//! Gleiche Laufzeit wie die Vorschau (`shaders/`, dieselben WGSL-Dateien): Eingang je Ebene in
//! lineares Rec.709 (Float16) → Zusammensetzen (Geometrie aus `vx_core::geometry::compose_geometry`,
//! Überblendung wie in der Vorschau) → Ausgabe 16 bit je Kanal (`rgba64le` für ffmpeg).

use std::cell::RefCell;
use std::collections::HashMap;
use thiserror::Error;
use vx_core::geometry::{compose_geometry, compose_vertices};
use vx_core::resolve::VideoLayer;
use wgpu::util::DeviceExt;

const COMMON: &str = include_str!("../../../shaders/common.wgsl");
const INPUT: &str = include_str!("../../../shaders/input.wgsl");
const COMPOSE: &str = include_str!("../../../shaders/compose.wgsl");
const EFFECT: &str = include_str!("../../../shaders/effect.wgsl");
const FRAME: &str = include_str!("../../../shaders/frame.wgsl");
const BLEND: &str = include_str!("../../../shaders/input_blend.wgsl");
const COVERAGE: &str = include_str!("../../../shaders/coverage.wgsl");
const TRANSITION_VS: &str = include_str!("../../../shaders/transition_vs.wgsl");

/// Vorspann: Quelle = 16-bit-RGBA aus ffmpeg (`rgba64le`, Rec.709-codiert), 1:1 gelesen.
const INPUT_PRELUDE_16: &str = r#"
@group(0) @binding(0) var src: texture_2d<u32>;
fn source_texel(p: vec2u) -> vec4f { return vec4f(textureLoad(src, p, 0)) / 65535.0; }
"#;

/// Vorspann: Quelle = 8-bit-RGBA (`rgba`); 8-bit-Material verliert dabei nichts.
const INPUT_PRELUDE_8: &str = r#"
@group(0) @binding(0) var src: texture_2d<f32>;
fn source_texel(p: vec2u) -> vec4f { return textureLoad(src, p, 0); }
"#;

/// Vorspann: Ausgabe als 16-bit-Ganzzahlen (`rgba64le`, für 10-bit-/Profi-Formate).
const OUTPUT_PRELUDE_16: &str = r#"
@group(0) @binding(0) var frame_tex: texture_2d<f32>;
@fragment fn fs_output(@builtin(position) pos: vec4f) -> @location(0) vec4u {
  return vec4u(round(output_color(textureLoad(frame_tex, vec2u(pos.xy), 0)) * 65535.0));
}
"#;

/// Vorspann: Ausgabe 8 bit mit demselben Dithering wie die Vorschau.
const OUTPUT_PRELUDE_8: &str = r#"
@group(0) @binding(0) var frame_tex: texture_2d<f32>;
@fragment fn fs_output(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  return output_color_8bit(textureLoad(frame_tex, vec2u(pos.xy), 0), floor(pos.xy));
}
"#;

/// Bittiefe der Ausgabe (je Kanal).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OutputDepth {
    /// `rgba`, gedithert – für 8-bit-Codecs (H.264 8 bit).
    Eight,
    /// `rgba64le` – für 10-bit- und Profi-Codecs.
    Sixteen,
}

impl OutputDepth {
    pub fn bytes_per_pixel(self) -> u32 {
        match self {
            OutputDepth::Eight => 4,
            OutputDepth::Sixteen => 8,
        }
    }

    pub fn pix_fmt(self) -> &'static str {
        match self {
            OutputDepth::Eight => "rgba",
            OutputDepth::Sixteen => "rgba64le",
        }
    }
}

/// Arbeitsformat aller Zwischenbilder (wie die Vorschau).
const WORK_FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Rgba16Float;

#[derive(Debug, Error)]
pub enum RenderError {
    #[error("Keine GPU für den Export gefunden: {0}")]
    NoAdapter(String),
    #[error("GPU-Gerät konnte nicht erstellt werden: {0}")]
    Device(String),
    #[error("Bild konnte nicht von der GPU gelesen werden: {0}")]
    Readback(String),
}

/// Eine Ebene für ein Ausgabebild: decodiertes Quellbild (bereits gedreht) + Angaben.
pub struct LayerImage<'a> {
    pub layer: &'a VideoLayer,
    /// `rgba64le` bei `deep`, sonst `rgba`.
    pub rgba: &'a [u8],
    pub width: u32,
    pub height: u32,
    /// 16 bit je Kanal (10-bit-/HDR-Quellen), sonst 8 bit.
    pub deep: bool,
    /// „Mischen“: nächstes Quellbild (gleiches Format), Anteil aus `layer.blend`.
    pub next: Option<&'a [u8]>,
}

/// Hintergrund-Unschärfe einer Motion-Ebene (Glas, `.backdrop(r)` im Skript): Maske im Format der
/// Ebene (RGBA, Deckung im Alpha) und Standardabweichung in Pixeln der Sequenz.
pub struct Backdrop<'a> {
    /// Index der Ebene in `layers`.
    pub layer: usize,
    pub rgba: &'a [u8],
    pub radius: f32,
}

pub struct Renderer {
    device: wgpu::Device,
    queue: wgpu::Queue,
    /// Merker des gemeinsamen Geräts (`shared_gpu`): gesetzt = beim nächsten Mal neu anlegen.
    lost: std::sync::Arc<std::sync::atomic::AtomicBool>,
    input8: wgpu::RenderPipeline,
    input16: wgpu::RenderPipeline,
    compose: wgpu::RenderPipeline,
    output: wgpu::RenderPipeline,
    /// Anpassungsclips: zusammengesetztes Bild zurück in den linearen Raum.
    frame_to_linear: wgpu::RenderPipeline,
    blend: wgpu::RenderPipeline,
    /// Anpassungsclip nur auf Medien: Farbe der Kette, Deckung von davor (`shaders/coverage.wgsl`).
    coverage: wgpu::RenderPipeline,
    /// Dasselbe nur innerhalb einer Maske (Hintergrund-Unschärfe unter Glas-Flächen).
    coverage_masked: wgpu::RenderPipeline,
    /// Effekt-Pässe: feste Bindungen (siehe `shaders/effect.wgsl`), Pipelines je „id/Einstieg“.
    effect_layout: wgpu::BindGroupLayout,
    effect_pipeline_layout: wgpu::PipelineLayout,
    effect_pipelines: RefCell<HashMap<String, wgpu::RenderPipeline>>,
    /// Übergänge (gl-transitions): eigene Vertex-Stufe, Pipeline je Übergang (`None` = unbekannt).
    transition_vs: wgpu::ShaderModule,
    transition_pipelines: RefCell<HashMap<String, Option<wgpu::RenderPipeline>>>,
    /// LUT-Ordner der App-Bibliothek (`<kennung>.cube`); geladene LUTs als 3D-Textur + Angaben.
    lut_dir: Option<std::path::PathBuf>,
    luts: RefCell<HashMap<String, Option<(wgpu::TextureView, wgpu::Buffer)>>>,
    /// Platzhalter für Effekte ohne Datei (Bindung 5/6 sind immer belegt).
    no_lut: (wgpu::TextureView, wgpu::Buffer),
    sampler: wgpu::Sampler,
    frame: wgpu::Texture,
    target: wgpu::Texture,
    readback: wgpu::Buffer,
    width: u32,
    height: u32,
    padded_row: u32,
    depth: OutputDepth,
}

fn texture(
    device: &wgpu::Device,
    label: &str,
    (width, height): (u32, u32),
    format: wgpu::TextureFormat,
    usage: wgpu::TextureUsages,
) -> wgpu::Texture {
    device.create_texture(&wgpu::TextureDescriptor {
        label: Some(label),
        size: wgpu::Extent3d {
            width,
            height,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format,
        usage,
        view_formats: &[],
    })
}

/// f32 → f16 (Bitmuster, gerundet) für die LUT-Textur `rgba16float` (filterbar ohne Zusatzfunktion).
fn f16_bits(v: f32) -> u16 {
    let x = v.to_bits();
    let sign = ((x >> 16) & 0x8000) as u16;
    let exp = ((x >> 23) & 0xff) as i32 - 127 + 15;
    let mant = x & 0x7f_ffff;
    if exp <= 0 {
        if exp < -10 {
            return sign;
        }
        let m = (mant | 0x80_0000) >> (1 - exp);
        return sign | ((m + 0x1000) >> 13) as u16;
    }
    if exp >= 31 {
        return sign | 0x7c00;
    }
    let rounded = ((exp as u32) << 10) + ((mant + 0x1000) >> 13);
    sign | rounded.min(0x7bff) as u16
}

/// LUT als 3D-Textur (1D: Größe × 1 × 1) + Angaben-Puffer (Domain, Art) hochladen.
fn upload_lut(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    lut: &vx_core::lut::Lut,
) -> (wgpu::TextureView, wgpu::Buffer) {
    let (w, h, d) = match lut.kind {
        vx_core::lut::LutKind::OneD => (lut.size as u32, 1, 1),
        vx_core::lut::LutKind::ThreeD => (lut.size as u32, lut.size as u32, lut.size as u32),
    };
    let texels: Vec<u16> = lut
        .data
        .iter()
        .flat_map(|c| {
            [
                f16_bits(c[0]),
                f16_bits(c[1]),
                f16_bits(c[2]),
                f16_bits(1.0),
            ]
        })
        .collect();
    let texture = device.create_texture_with_data(
        queue,
        &wgpu::TextureDescriptor {
            label: Some("lut"),
            size: wgpu::Extent3d {
                width: w,
                height: h,
                depth_or_array_layers: d,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D3,
            format: wgpu::TextureFormat::Rgba16Float,
            usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
            view_formats: &[],
        },
        wgpu::util::TextureDataOrder::LayerMajor,
        bytemuck::cast_slice(&texels),
    );
    let kind = match lut.kind {
        vx_core::lut::LutKind::OneD => 1.0,
        vx_core::lut::LutKind::ThreeD => 3.0,
    };
    let [a, b, c] = lut.domain_min;
    let [x, y, z] = lut.domain_max;
    let info = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
        label: Some("lut_info"),
        contents: bytemuck::cast_slice(&[a, b, c, kind, x, y, z, 0.0]),
        usage: wgpu::BufferUsages::UNIFORM,
    });
    (texture.create_view(&Default::default()), info)
}

/// Bindungen der Effekt-Pässe (wie `shaders/effect.wgsl` und die Vorschau).
fn effect_layout_entries() -> [wgpu::BindGroupLayoutEntry; 7] {
    let fs = wgpu::ShaderStages::FRAGMENT;
    let tex = |binding| wgpu::BindGroupLayoutEntry {
        binding,
        visibility: fs,
        ty: wgpu::BindingType::Texture {
            sample_type: wgpu::TextureSampleType::Float { filterable: true },
            view_dimension: wgpu::TextureViewDimension::D2,
            multisampled: false,
        },
        count: None,
    };
    let uniform = |binding| wgpu::BindGroupLayoutEntry {
        binding,
        visibility: fs,
        ty: wgpu::BindingType::Buffer {
            ty: wgpu::BufferBindingType::Uniform,
            has_dynamic_offset: false,
            min_binding_size: None,
        },
        count: None,
    };
    [
        wgpu::BindGroupLayoutEntry {
            binding: 0,
            visibility: fs,
            ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
            count: None,
        },
        tex(1),
        tex(2),
        uniform(3),
        uniform(4),
        wgpu::BindGroupLayoutEntry {
            binding: 5,
            visibility: fs,
            ty: wgpu::BindingType::Texture {
                sample_type: wgpu::TextureSampleType::Float { filterable: true },
                view_dimension: wgpu::TextureViewDimension::D3,
                multisampled: false,
            },
            count: None,
        },
        uniform(6),
    ]
}

fn fullscreen_pipeline(
    device: &wgpu::Device,
    label: &str,
    code: String,
    entry: &str,
    format: wgpu::TextureFormat,
) -> wgpu::RenderPipeline {
    let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label: Some(label),
        source: wgpu::ShaderSource::Wgsl(code.into()),
    });
    device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
        label: Some(label),
        layout: None,
        vertex: wgpu::VertexState {
            module: &module,
            entry_point: Some("vs_full"),
            compilation_options: Default::default(),
            buffers: &[],
        },
        primitive: Default::default(),
        depth_stencil: None,
        multisample: Default::default(),
        fragment: Some(wgpu::FragmentState {
            module: &module,
            entry_point: Some(entry),
            compilation_options: Default::default(),
            targets: &[Some(wgpu::ColorTargetState {
                format,
                blend: None,
                write_mask: wgpu::ColorWrites::ALL,
            })],
        }),
        multiview_mask: None,
        cache: None,
    })
}

/// Bildschirmfüllender Pass mit einer Bindung (Eingang/Ausgabe).
fn run_fullscreen(
    device: &wgpu::Device,
    encoder: &mut wgpu::CommandEncoder,
    pipeline: &wgpu::RenderPipeline,
    input: &wgpu::TextureView,
    target: &wgpu::TextureView,
) {
    run_fullscreen_with(device, encoder, pipeline, &[input], target);
}

/// Wie `run_fullscreen`, mit mehreren Eingängen (Bindung 0, 1, …).
fn run_fullscreen_with(
    device: &wgpu::Device,
    encoder: &mut wgpu::CommandEncoder,
    pipeline: &wgpu::RenderPipeline,
    inputs: &[&wgpu::TextureView],
    target: &wgpu::TextureView,
) {
    let entries: Vec<wgpu::BindGroupEntry> = inputs
        .iter()
        .enumerate()
        .map(|(i, view)| wgpu::BindGroupEntry {
            binding: i as u32,
            resource: wgpu::BindingResource::TextureView(view),
        })
        .collect();
    let bind = device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: None,
        layout: &pipeline.get_bind_group_layout(0),
        entries: &entries,
    });
    let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
        label: None,
        color_attachments: &[Some(wgpu::RenderPassColorAttachment {
            view: target,
            depth_slice: None,
            resolve_target: None,
            ops: wgpu::Operations {
                load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT),
                store: wgpu::StoreOp::Store,
            },
        })],
        ..Default::default()
    });
    pass.set_pipeline(pipeline);
    pass.set_bind_group(0, &bind, &[]);
    pass.draw(0..3, 0..1);
}

/// Längstes Warten auf die GPU je Bild. Ein Bild braucht Millisekunden; antwortet die GPU so lange
/// nicht (Treiber-Neustart, Gerät verloren), gibt es einen Fehler statt eines Hängers für immer.
const GPU_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(30);

/// EIN GPU-Gerät je Prozess (Export, Titelbild, Standbild, Bilder für Claude).
///
/// Warum: ein neues Gerät je Aufruf kostet 150–700 ms und erzeugt jedes Mal eine wgpu-Instanz mit
/// allen Backends – in der App neben WebView2 (die dieselbe GPU nutzt) führte das zu Hängern in
/// Vorschau und Werkzeugen. Geht das Gerät verloren (oder antwortet nicht), wird es beim nächsten
/// Renderer neu angelegt.
struct SharedGpu {
    device: wgpu::Device,
    queue: wgpu::Queue,
    lost: std::sync::Arc<std::sync::atomic::AtomicBool>,
}

static GPU: std::sync::Mutex<Option<SharedGpu>> = std::sync::Mutex::new(None);

fn shared_gpu() -> Result<
    (
        wgpu::Device,
        wgpu::Queue,
        std::sync::Arc<std::sync::atomic::AtomicBool>,
    ),
    RenderError,
> {
    use std::sync::atomic::Ordering;
    let mut gpu = GPU
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    if let Some(g) = gpu.as_ref()
        && !g.lost.load(Ordering::Acquire)
    {
        return Ok((g.device.clone(), g.queue.clone(), g.lost.clone()));
    }
    // Altes (verlorenes) Gerät außerhalb der Sperre freigeben: sein Verlust-Rückruf darf nicht warten.
    let old = gpu.take();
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
    let lost = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let flag = lost.clone();
    // Nur ein Merker: der Rückruf kann auf beliebigen Threads (auch beim Freigeben) kommen.
    device.set_device_lost_callback(move |_, _| flag.store(true, Ordering::Release));
    *gpu = Some(SharedGpu {
        device: device.clone(),
        queue: queue.clone(),
        lost: lost.clone(),
    });
    drop(gpu);
    drop(old);
    Ok((device, queue, lost))
}

impl Renderer {
    pub fn new(width: u32, height: u32, depth: OutputDepth) -> Result<Renderer, RenderError> {
        let (device, queue, lost) = shared_gpu()?;

        let input8 = fullscreen_pipeline(
            &device,
            "input8",
            format!("{COMMON}{INPUT_PRELUDE_8}{INPUT}"),
            "fs_input",
            WORK_FORMAT,
        );
        let input16 = fullscreen_pipeline(
            &device,
            "input16",
            format!("{COMMON}{INPUT_PRELUDE_16}{INPUT}"),
            "fs_input",
            WORK_FORMAT,
        );
        let (output_prelude, output_format) = match depth {
            OutputDepth::Eight => (OUTPUT_PRELUDE_8, wgpu::TextureFormat::Rgba8Unorm),
            OutputDepth::Sixteen => (OUTPUT_PRELUDE_16, wgpu::TextureFormat::Rgba16Uint),
        };
        let frame_to_linear = fullscreen_pipeline(
            &device,
            "frame_to_linear",
            format!("{COMMON}{FRAME}"),
            "fs_frame_to_linear",
            WORK_FORMAT,
        );
        let blend = fullscreen_pipeline(
            &device,
            "blend",
            format!("{COMMON}{BLEND}"),
            "fs_blend",
            WORK_FORMAT,
        );
        let coverage = fullscreen_pipeline(
            &device,
            "coverage",
            format!("{COMMON}{COVERAGE}"),
            "fs_coverage",
            WORK_FORMAT,
        );
        let coverage_masked = fullscreen_pipeline(
            &device,
            "coverage-masked",
            format!("{COMMON}{COVERAGE}"),
            "fs_coverage_masked",
            WORK_FORMAT,
        );
        let output = fullscreen_pipeline(
            &device,
            "output",
            format!("{COMMON}{output_prelude}"),
            "fs_output",
            output_format,
        );
        let compose_module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("compose"),
            source: wgpu::ShaderSource::Wgsl(format!("{COMMON}{COMPOSE}").into()),
        });
        let compose = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("compose"),
            layout: None,
            vertex: wgpu::VertexState {
                module: &compose_module,
                entry_point: Some("vs"),
                compilation_options: Default::default(),
                buffers: &[Some(wgpu::VertexBufferLayout {
                    // [x, y, u, v, lx, ly, 0, 0] – `geometry::compose_geometry`
                    array_stride: 32,
                    step_mode: wgpu::VertexStepMode::Vertex,
                    attributes: &wgpu::vertex_attr_array![
                        0 => Float32x2,
                        1 => Float32x2,
                        2 => Float32x2
                    ],
                })],
            },
            primitive: wgpu::PrimitiveState {
                topology: wgpu::PrimitiveTopology::TriangleStrip,
                ..Default::default()
            },
            depth_stencil: None,
            multisample: Default::default(),
            fragment: Some(wgpu::FragmentState {
                module: &compose_module,
                entry_point: Some("fs_compose"),
                compilation_options: Default::default(),
                targets: &[Some(wgpu::ColorTargetState {
                    format: WORK_FORMAT,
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
        let effect_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("effect"),
            entries: &effect_layout_entries(),
        });
        let effect_pipeline_layout =
            device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
                label: Some("effect"),
                bind_group_layouts: &[Some(&effect_layout)],
                immediate_size: 0,
            });
        let no_lut = upload_lut(
            &device,
            &queue,
            &vx_core::lut::Lut {
                kind: vx_core::lut::LutKind::ThreeD,
                size: 2,
                domain_min: [0.0; 3],
                domain_max: [1.0; 3],
                data: vec![[0.0; 3]; 8],
            },
        );
        let frame = texture(
            &device,
            "frame",
            (width, height),
            WORK_FORMAT,
            wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
        );
        let target = texture(
            &device,
            "output",
            (width, height),
            output_format,
            wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
        );
        // Zeilen beim Zurücklesen müssen auf 256 Byte ausgerichtet sein.
        let padded_row = (width * depth.bytes_per_pixel()).div_ceil(256) * 256;
        let readback = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("readback"),
            size: (padded_row * height) as u64,
            usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
            mapped_at_creation: false,
        });
        let transition_vs = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("transition-vs"),
            source: wgpu::ShaderSource::Wgsl(TRANSITION_VS.into()),
        });
        Ok(Renderer {
            device,
            lost,
            queue,
            input8,
            input16,
            compose,
            output,
            frame_to_linear,
            blend,
            coverage,
            coverage_masked,
            effect_layout,
            effect_pipeline_layout,
            effect_pipelines: RefCell::new(HashMap::new()),
            transition_vs,
            transition_pipelines: RefCell::new(HashMap::new()),
            lut_dir: None,
            luts: RefCell::new(HashMap::new()),
            no_lut,
            sampler,
            frame,
            target,
            readback,
            width,
            height,
            padded_row,
            depth,
        })
    }

    /// Ordner der LUT-Bibliothek setzen (Export aus der App; ohne: Effekte mit LUT wirken nicht).
    pub fn set_lut_dir(&mut self, dir: Option<std::path::PathBuf>) {
        self.lut_dir = dir;
        self.luts.borrow_mut().clear();
    }

    /// LUT nach Kennung laden (einmal je Export). Fehlt oder ist sie kaputt → `None` (Effekt entfällt).
    fn lut(&self, id: &str) -> Option<(wgpu::TextureView, wgpu::Buffer)> {
        if let Some(cached) = self.luts.borrow().get(id) {
            return cached.clone();
        }
        // Kennungen sind Inhalts-Hashes: keine Pfadteile zulassen.
        let safe = !id.is_empty()
            && id
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
        let loaded = self
            .lut_dir
            .as_ref()
            .filter(|_| safe)
            .and_then(|dir| std::fs::read_to_string(dir.join(format!("{id}.cube"))).ok())
            .and_then(|text| vx_core::lut::parse_cube(&text).ok())
            .map(|lut| upload_lut(&self.device, &self.queue, &lut));
        self.luts.borrow_mut().insert(id.to_owned(), loaded.clone());
        loaded
    }

    fn effect_pipeline(&self, id: &str, entry: &str) -> Option<wgpu::RenderPipeline> {
        let key = format!("{id}/{entry}");
        if let Some(p) = self.effect_pipelines.borrow().get(&key) {
            return Some(p.clone());
        }
        let source = vx_core::effects::shader_source(id)?;
        let module = self
            .device
            .create_shader_module(wgpu::ShaderModuleDescriptor {
                label: Some(&key),
                source: wgpu::ShaderSource::Wgsl(format!("{COMMON}{EFFECT}{source}").into()),
            });
        let pipeline = self
            .device
            .create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                label: Some(&key),
                layout: Some(&self.effect_pipeline_layout),
                vertex: wgpu::VertexState {
                    module: &module,
                    entry_point: Some("vs_full"),
                    compilation_options: Default::default(),
                    buffers: &[],
                },
                primitive: Default::default(),
                depth_stencil: None,
                multisample: Default::default(),
                fragment: Some(wgpu::FragmentState {
                    module: &module,
                    entry_point: Some(entry),
                    compilation_options: Default::default(),
                    targets: &[Some(wgpu::ColorTargetState {
                        format: WORK_FORMAT,
                        blend: None,
                        write_mask: wgpu::ColorWrites::ALL,
                    })],
                }),
                multiview_mask: None,
                cache: None,
            });
        self.effect_pipelines
            .borrow_mut()
            .insert(key, pipeline.clone());
        Some(pipeline)
    }

    /// Effekt-Kette auf eine Ebene. Ein gemerktes Zwischenbild (`Snapshot::Save`) wird bei
    /// `Snapshot::Use` als `orig` gebunden (Masken der Farbkorrektur); jeder Pass schreibt in ein
    /// neues Bild, das gemerkte bleibt also unverändert.
    fn run_chain(
        &self,
        encoder: &mut wgpu::CommandEncoder,
        size: (u32, u32),
        seconds: f64,
        effects: &[vx_core::resolve::LayerEffect],
        mut current: wgpu::TextureView,
        keep: &mut Vec<wgpu::Texture>,
    ) -> wgpu::TextureView {
        use vx_core::resolve::Snapshot;
        let mut saved: Option<wgpu::TextureView> = None;
        for effect in effects {
            if effect.snapshot == Snapshot::Save {
                saved = Some(current.clone());
            }
            let orig = match effect.snapshot {
                Snapshot::Use => saved.clone(),
                _ => None,
            };
            current = self.run_effect(encoder, size, seconds, effect, current, orig, keep);
        }
        current
    }

    /// Ein Effekt (alle Pässe) auf eine Ebene; liefert das Ergebnisbild. Zwischenbilder kommen in
    /// `keep`, damit sie bis zum Abschicken leben. `orig`: statt des Eingangs gebundenes Bild.
    #[allow(clippy::too_many_arguments)]
    fn run_effect(
        &self,
        encoder: &mut wgpu::CommandEncoder,
        (width, height): (u32, u32),
        seconds: f64,
        effect: &vx_core::resolve::LayerEffect,
        input: wgpu::TextureView,
        orig: Option<wgpu::TextureView>,
        keep: &mut Vec<wgpu::Texture>,
    ) -> wgpu::TextureView {
        let device = &self.device;
        let mut values = [0f32; vx_core::effects::MAX_UNIFORMS];
        for (v, u) in values.iter_mut().zip(&effect.uniforms) {
            *v = *u;
        }
        let fx = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("fx"),
            contents: bytemuck::cast_slice(&values),
            usage: wgpu::BufferUsages::UNIFORM,
        });
        // `info.w` = Drehung bis zur Anzeigerichtung: im Export immer 0, ffmpeg dreht beim Decodieren.
        let info = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("info"),
            contents: bytemuck::cast_slice(&[width as f32, height as f32, seconds as f32, 0.0]),
            usage: wgpu::BufferUsages::UNIFORM,
        });
        let (lut_view, lut_info) = match effect.resource.as_deref() {
            Some(id) => match self.lut(id) {
                Some(l) => l,
                None => return input, // Datei fehlt: Effekt entfällt
            },
            None => self.no_lut.clone(),
        };
        let mut src = input.clone();
        for entry in vx_core::effects::shader_passes(&effect.effect_id) {
            let Some(pipeline) = self.effect_pipeline(&effect.effect_id, &entry) else {
                return input; // unbekannter Effekt: Ebene bleibt unverändert
            };
            let out = texture(
                device,
                "effect",
                (width, height),
                WORK_FORMAT,
                wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
            );
            let out_view = out.create_view(&Default::default());
            let bind = device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("effect"),
                layout: &self.effect_layout,
                entries: &[
                    wgpu::BindGroupEntry {
                        binding: 0,
                        resource: wgpu::BindingResource::Sampler(&self.sampler),
                    },
                    wgpu::BindGroupEntry {
                        binding: 1,
                        resource: wgpu::BindingResource::TextureView(&src),
                    },
                    wgpu::BindGroupEntry {
                        binding: 2,
                        resource: wgpu::BindingResource::TextureView(
                            orig.as_ref().unwrap_or(&input),
                        ),
                    },
                    wgpu::BindGroupEntry {
                        binding: 3,
                        resource: fx.as_entire_binding(),
                    },
                    wgpu::BindGroupEntry {
                        binding: 4,
                        resource: info.as_entire_binding(),
                    },
                    wgpu::BindGroupEntry {
                        binding: 5,
                        resource: wgpu::BindingResource::TextureView(&lut_view),
                    },
                    wgpu::BindGroupEntry {
                        binding: 6,
                        resource: lut_info.as_entire_binding(),
                    },
                ],
            });
            {
                let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                    label: Some("effect"),
                    color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                        view: &out_view,
                        depth_slice: None,
                        resolve_target: None,
                        ops: wgpu::Operations {
                            load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT),
                            store: wgpu::StoreOp::Store,
                        },
                    })],
                    ..Default::default()
                });
                pass.set_pipeline(&pipeline);
                pass.set_bind_group(0, &bind, &[]);
                pass.draw(0..3, 0..1);
            }
            keep.push(out);
            src = out_view;
        }
        src
    }

    /// Eingang: Quellbild 1:1 → linear (Float16).
    fn input_pass(
        &self,
        encoder: &mut wgpu::CommandEncoder,
        l: &LayerImage,
        rgba: &[u8],
        keep: &mut Vec<wgpu::Texture>,
    ) -> wgpu::TextureView {
        let device = &self.device;
        let source = device.create_texture_with_data(
            &self.queue,
            &wgpu::TextureDescriptor {
                label: Some("source"),
                size: wgpu::Extent3d {
                    width: l.width,
                    height: l.height,
                    depth_or_array_layers: 1,
                },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: if l.deep {
                    wgpu::TextureFormat::Rgba16Uint
                } else {
                    wgpu::TextureFormat::Rgba8Unorm
                },
                usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
                view_formats: &[],
            },
            wgpu::util::TextureDataOrder::LayerMajor,
            rgba,
        );
        let linear = texture(
            device,
            "layer",
            (l.width, l.height),
            WORK_FORMAT,
            wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
        );
        let view = linear.create_view(&Default::default());
        run_fullscreen(
            device,
            encoder,
            if l.deep { &self.input16 } else { &self.input8 },
            &source.create_view(&Default::default()),
            &view,
        );
        keep.push(linear);
        view
    }

    /// Mischen: zwei lineare Bilder mit dem Anteil `weight` des zweiten.
    fn blend_pass(
        &self,
        encoder: &mut wgpu::CommandEncoder,
        l: &LayerImage,
        a: &wgpu::TextureView,
        b: &wgpu::TextureView,
        weight: f32,
        keep: &mut Vec<wgpu::Texture>,
    ) -> wgpu::TextureView {
        let device = &self.device;
        let out = texture(
            device,
            "blend",
            (l.width, l.height),
            WORK_FORMAT,
            wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
        );
        let view = out.create_view(&Default::default());
        let uniform = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("blend"),
            contents: bytemuck::cast_slice(&[weight, 0.0, 0.0, 0.0]),
            usage: wgpu::BufferUsages::UNIFORM,
        });
        let bind = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("blend"),
            layout: &self.blend.get_bind_group_layout(0),
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: wgpu::BindingResource::TextureView(a),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::TextureView(b),
                },
                wgpu::BindGroupEntry {
                    binding: 2,
                    resource: uniform.as_entire_binding(),
                },
            ],
        });
        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("blend"),
            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                view: &view,
                depth_slice: None,
                resolve_target: None,
                ops: wgpu::Operations {
                    load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT),
                    store: wgpu::StoreOp::Store,
                },
            })],
            ..Default::default()
        });
        pass.set_pipeline(&self.blend);
        pass.set_bind_group(0, &bind, &[]);
        pass.draw(0..3, 0..1);
        drop(pass);
        keep.push(out);
        view
    }

    fn compose_pass(
        &self,
        encoder: &mut wgpu::CommandEncoder,
        frame_view: &wgpu::TextureView,
        layers: &[(wgpu::Buffer, wgpu::BindGroup)],
        load: wgpu::LoadOp<wgpu::Color>,
    ) {
        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("compose"),
            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                view: frame_view,
                depth_slice: None,
                resolve_target: None,
                ops: wgpu::Operations {
                    load,
                    store: wgpu::StoreOp::Store,
                },
            })],
            ..Default::default()
        });
        pass.set_pipeline(&self.compose);
        for (vertices, bind) in layers {
            pass.set_bind_group(0, bind, &[]);
            pass.set_vertex_buffer(0, vertices.slice(..));
            pass.draw(0..4, 0..1);
        }
    }

    /// Pipeline eines Übergangs: unsere Vertex-Stufe + der fertige Fragment-Shader (`main`).
    fn transition_pipeline(&self, id: &str) -> Option<wgpu::RenderPipeline> {
        if let Some(p) = self.transition_pipelines.borrow().get(id) {
            return p.clone();
        }
        let pipeline = vx_core::effects::shader_source(id).map(|source| {
            let module = self
                .device
                .create_shader_module(wgpu::ShaderModuleDescriptor {
                    label: Some(id),
                    source: wgpu::ShaderSource::Wgsl(source.into()),
                });
            self.device
                .create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                    label: Some(id),
                    layout: None,
                    vertex: wgpu::VertexState {
                        module: &self.transition_vs,
                        entry_point: Some("vs_transition"),
                        compilation_options: Default::default(),
                        buffers: &[],
                    },
                    primitive: Default::default(),
                    depth_stencil: None,
                    multisample: Default::default(),
                    fragment: Some(wgpu::FragmentState {
                        module: &module,
                        entry_point: Some("main"),
                        compilation_options: Default::default(),
                        targets: &[Some(wgpu::ColorTargetState {
                            format: WORK_FORMAT,
                            blend: None,
                            write_mask: wgpu::ColorWrites::ALL,
                        })],
                    }),
                    multiview_mask: None,
                    cache: None,
                })
        });
        self.transition_pipelines
            .borrow_mut()
            .insert(id.to_owned(), pipeline.clone());
        pipeline
    }

    /// Volles Bild als Viereck (lineare Textur) mit Deckkraft – zum Zusammensetzen über das Bild.
    fn full_frame_item(
        &self,
        view: &wgpu::TextureView,
        opacity: f32,
    ) -> (wgpu::Buffer, wgpu::BindGroup) {
        let device = &self.device;
        // Ecken wie `layer_quad`: oben links, unten links, oben rechts, unten rechts.
        let quad = compose_vertices(&[
            -1.0, 1.0, 0.0, 0.0, -1.0, -1.0, 0.0, 1.0, 1.0, 1.0, 1.0, 0.0, 1.0, -1.0, 1.0, 1.0,
        ]);
        let mut layer = [0f32; 16];
        layer[0] = opacity;
        let vertices = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("full-quad"),
            contents: bytemuck::cast_slice(&quad),
            usage: wgpu::BufferUsages::VERTEX,
        });
        let uniform = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("full-quad"),
            contents: bytemuck::cast_slice(&layer),
            usage: wgpu::BufferUsages::UNIFORM,
        });
        let bind = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("full-quad"),
            layout: &self.compose.get_bind_group_layout(0),
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: wgpu::BindingResource::Sampler(&self.sampler),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::TextureView(view),
                },
                wgpu::BindGroupEntry {
                    binding: 2,
                    resource: uniform.as_entire_binding(),
                },
            ],
        });
        (vertices, bind)
    }

    /// Übergang: beide Ebenen je für sich als Vollbild (codiert, transparent drumherum), dann der
    /// Übergangs-Shader, das Ergebnis zurück nach linear und über das Bild.
    fn draw_transition(
        &self,
        encoder: &mut wgpu::CommandEncoder,
        frame_view: &wgpu::TextureView,
        from: &(wgpu::Buffer, wgpu::BindGroup),
        to: &(wgpu::Buffer, wgpu::BindGroup),
        tr: &vx_core::resolve::TransitionLayer,
        keep: &mut Vec<wgpu::Texture>,
    ) {
        let device = &self.device;
        let size = (self.width, self.height);
        let usage = wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING;
        let side = |item: &(wgpu::Buffer, wgpu::BindGroup),
                    keep: &mut Vec<wgpu::Texture>,
                    encoder: &mut wgpu::CommandEncoder| {
            let tex = texture(device, "transition-side", size, WORK_FORMAT, usage);
            let view = tex.create_view(&Default::default());
            self.compose_pass(
                encoder,
                &view,
                std::slice::from_ref(item),
                wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT),
            );
            keep.push(tex);
            view
        };
        let a = side(from, keep, encoder);
        let b = side(to, keep, encoder);
        let Some(pipeline) = self.transition_pipeline(&tr.effect_id) else {
            // Unbekannter Übergang: harter Schnitt in der Mitte
            let item = if tr.progress < 0.5 { from } else { to };
            self.compose_pass(
                encoder,
                frame_view,
                std::slice::from_ref(item),
                wgpu::LoadOp::Load,
            );
            return;
        };
        let mut words = tr.uniforms.clone();
        words.resize(words.len().div_ceil(4).max(1) * 4, 0);
        let uniforms = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("transition"),
            contents: bytemuck::cast_slice(&words),
            usage: wgpu::BufferUsages::UNIFORM,
        });
        let out = texture(device, "transition-out", size, WORK_FORMAT, usage);
        let out_view = out.create_view(&Default::default());
        let bind = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("transition"),
            layout: &pipeline.get_bind_group_layout(0),
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: uniforms.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::Sampler(&self.sampler),
                },
                wgpu::BindGroupEntry {
                    binding: 2,
                    resource: wgpu::BindingResource::TextureView(&a),
                },
                wgpu::BindGroupEntry {
                    binding: 3,
                    resource: wgpu::BindingResource::TextureView(&b),
                },
            ],
        });
        {
            let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("transition"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: &out_view,
                    depth_slice: None,
                    resolve_target: None,
                    ops: wgpu::Operations {
                        load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT),
                        store: wgpu::StoreOp::Store,
                    },
                })],
                ..Default::default()
            });
            pass.set_pipeline(&pipeline);
            pass.set_bind_group(0, &bind, &[]);
            pass.draw(0..3, 0..1);
        }
        let linear = texture(device, "transition-linear", size, WORK_FORMAT, usage);
        let linear_view = linear.create_view(&Default::default());
        run_fullscreen(
            device,
            encoder,
            &self.frame_to_linear,
            &out_view,
            &linear_view,
        );
        let item = self.full_frame_item(&linear_view, 1.0);
        self.compose_pass(
            encoder,
            frame_view,
            std::slice::from_ref(&item),
            wgpu::LoadOp::Load,
        );
        keep.push(out);
        keep.push(linear);
    }

    /// Ebenen `range` zusammensetzen; Paare eines Übergangs gehen durch `draw_transition`.
    #[allow(clippy::too_many_arguments)]
    fn compose_range(
        &self,
        encoder: &mut wgpu::CommandEncoder,
        frame_view: &wgpu::TextureView,
        prepared: &[(wgpu::Buffer, wgpu::BindGroup)],
        range: std::ops::Range<usize>,
        pairs: &HashMap<usize, (usize, &vx_core::resolve::TransitionLayer)>,
        incoming: &std::collections::HashSet<usize>,
        keep: &mut Vec<wgpu::Texture>,
    ) {
        let mut run = range.start;
        for i in range.clone() {
            let special = pairs.contains_key(&i) || incoming.contains(&i);
            if !special {
                continue;
            }
            self.compose_pass(encoder, frame_view, &prepared[run..i], wgpu::LoadOp::Load);
            if let Some((to, tr)) = pairs.get(&i) {
                self.draw_transition(encoder, frame_view, &prepared[i], &prepared[*to], tr, keep);
            }
            run = i + 1;
        }
        if run < range.end {
            self.compose_pass(
                encoder,
                frame_view,
                &prepared[run..range.end],
                wgpu::LoadOp::Load,
            );
        }
    }

    /// Anpassungsclip: Bild → linear, Effekte darauf, Ergebnis mit Deckkraft wieder darüber.
    fn apply_adjustment(
        &self,
        encoder: &mut wgpu::CommandEncoder,
        adj: &vx_core::resolve::AdjustmentLayer,
        frame_view: &wgpu::TextureView,
        keep: &mut Vec<wgpu::Texture>,
    ) {
        let seconds = adj.time.0 as f64 / vx_core::time::FLICKS_PER_SECOND as f64;
        self.apply_effects_on_frame(
            encoder,
            &adj.effects,
            seconds,
            adj.opacity as f32,
            None,
            frame_view,
            keep,
        );
    }

    /// Effekt-Kette auf das bis hierher zusammengesetzte Bild, mit Deckkraft zurück darüber – nur wo
    /// Medien liegen und (falls `mask`) nur innerhalb der Maske.
    #[allow(clippy::too_many_arguments)]
    fn apply_effects_on_frame(
        &self,
        encoder: &mut wgpu::CommandEncoder,
        effects: &[vx_core::resolve::LayerEffect],
        seconds: f64,
        opacity: f32,
        mask: Option<&wgpu::TextureView>,
        frame_view: &wgpu::TextureView,
        keep: &mut Vec<wgpu::Texture>,
    ) {
        let device = &self.device;
        let size = (self.width, self.height);
        let linear = texture(
            device,
            "adjustment",
            size,
            WORK_FORMAT,
            wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
        );
        let mut current = linear.create_view(&Default::default());
        run_fullscreen(device, encoder, &self.frame_to_linear, frame_view, &current);
        keep.push(linear);
        let before = current.clone();
        current = self.run_chain(encoder, size, seconds, effects, current, keep);
        // Nur wo darunter Medien liegen (Deckung von davor), nicht auf dem leeren Format.
        let covered = texture(
            device,
            "coverage",
            size,
            WORK_FORMAT,
            wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
        );
        let covered_view = covered.create_view(&Default::default());
        match mask {
            Some(m) => run_fullscreen_with(
                device,
                encoder,
                &self.coverage_masked,
                &[&current, &before, m],
                &covered_view,
            ),
            None => run_fullscreen_with(
                device,
                encoder,
                &self.coverage,
                &[&current, &before],
                &covered_view,
            ),
        }
        keep.push(covered);
        let item = self.full_frame_item(&covered_view, opacity);
        self.compose_pass(
            encoder,
            frame_view,
            std::slice::from_ref(&item),
            wgpu::LoadOp::Load,
        );
    }

    /// Setzt ein Bild zusammen und liefert es in der Ausgabe-Bittiefe (dicht gepackt, Zeile für Zeile).
    pub fn render(
        &self,
        background: [f64; 4],
        layers: &[LayerImage],
        adjustments: &[vx_core::resolve::AdjustmentLayer],
    ) -> Result<Vec<u8>, RenderError> {
        self.render_with_transitions(background, layers, adjustments, &[])
    }

    /// Wie `render`, mit Übergängen (Paare von Ebenen, über ihre Clips zugeordnet).
    pub fn render_with_transitions(
        &self,
        background: [f64; 4],
        layers: &[LayerImage],
        adjustments: &[vx_core::resolve::AdjustmentLayer],
        transitions: &[vx_core::resolve::TransitionLayer],
    ) -> Result<Vec<u8>, RenderError> {
        self.render_full(background, layers, adjustments, transitions, &[])
    }

    /// Wie `render_with_transitions`, dazu Hintergrund-Unschärfe unter Glas-Flächen von Motion-Ebenen.
    pub fn render_full(
        &self,
        background: [f64; 4],
        layers: &[LayerImage],
        adjustments: &[vx_core::resolve::AdjustmentLayer],
        transitions: &[vx_core::resolve::TransitionLayer],
        backdrops: &[Backdrop],
    ) -> Result<Vec<u8>, RenderError> {
        let device = &self.device;
        let mut encoder = device.create_command_encoder(&Default::default());
        // Masken der Glas-Flächen (Index der Ebene → Maske im Bildformat, Radius).
        let mut masks: HashMap<usize, (wgpu::TextureView, f32)> = HashMap::new();
        let mut keep_masks: Vec<wgpu::Texture> = Vec::new();

        // 1. Eingang je Ebene: Quelle 1:1 → linear (Float16).
        let mut prepared = Vec::with_capacity(layers.len());
        for l in layers {
            let mut keep = Vec::new();
            let mut current = self.input_pass(&mut encoder, l, l.rgba, &mut keep);
            if let (Some(next), Some(blend)) = (l.next, &l.layer.blend) {
                let b = self.input_pass(&mut encoder, l, next, &mut keep);
                current = self.blend_pass(&mut encoder, l, &current, &b, blend.weight, &mut keep);
            }
            // Effekt-Kette auf der Ebene (linear, volle Quellgröße).
            let seconds = l.layer.source_time.0 as f64 / vx_core::time::FLICKS_PER_SECOND as f64;
            current = self.run_chain(
                &mut encoder,
                (l.width, l.height),
                seconds,
                &l.layer.effects,
                current,
                &mut keep,
            );
            let linear_view = current;
            // Quelle ist bereits gedreht (ffmpeg dreht beim Decodieren).
            let geometry = compose_geometry(
                l.layer,
                l.width as f64,
                l.height as f64,
                self.width as f64,
                self.height as f64,
                true,
            );
            let vertices = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                label: Some("quad"),
                contents: bytemuck::cast_slice(&geometry.vertices),
                usage: wgpu::BufferUsages::VERTEX,
            });
            let uniform = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                label: Some("layer"),
                contents: bytemuck::cast_slice(&geometry.uniform),
                usage: wgpu::BufferUsages::UNIFORM,
            });
            // Glas: Maske derselben Größe durch denselben Eingang und dieselbe Geometrie (Lage,
            // Größe, Drehung, Deckkraft der Ebene) auf eine leere Fläche zeichnen.
            let index = prepared.len();
            if let Some(bd) = backdrops
                .iter()
                .find(|b| b.layer == index && b.rgba.len() == l.rgba.len() && !l.deep)
            {
                let mask_in = self.input_pass(&mut encoder, l, bd.rgba, &mut keep);
                let target = texture(
                    device,
                    "backdrop-mask",
                    (self.width, self.height),
                    WORK_FORMAT,
                    wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
                );
                let view = target.create_view(&Default::default());
                let mask_vertices = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                    label: Some("mask-quad"),
                    contents: bytemuck::cast_slice(&geometry.vertices),
                    usage: wgpu::BufferUsages::VERTEX,
                });
                let mask_bind = device.create_bind_group(&wgpu::BindGroupDescriptor {
                    label: Some("mask"),
                    layout: &self.compose.get_bind_group_layout(0),
                    entries: &[
                        wgpu::BindGroupEntry {
                            binding: 0,
                            resource: wgpu::BindingResource::Sampler(&self.sampler),
                        },
                        wgpu::BindGroupEntry {
                            binding: 1,
                            resource: wgpu::BindingResource::TextureView(&mask_in),
                        },
                        wgpu::BindGroupEntry {
                            binding: 2,
                            resource: uniform.as_entire_binding(),
                        },
                    ],
                });
                self.compose_pass(
                    &mut encoder,
                    &view,
                    &[(mask_vertices, mask_bind)],
                    wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT),
                );
                keep_masks.push(target);
                masks.insert(index, (view, bd.radius));
            }
            let bind = device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("compose"),
                layout: &self.compose.get_bind_group_layout(0),
                entries: &[
                    wgpu::BindGroupEntry {
                        binding: 0,
                        resource: wgpu::BindingResource::Sampler(&self.sampler),
                    },
                    wgpu::BindGroupEntry {
                        binding: 1,
                        resource: wgpu::BindingResource::TextureView(&linear_view),
                    },
                    wgpu::BindGroupEntry {
                        binding: 2,
                        resource: uniform.as_entire_binding(),
                    },
                ],
            });
            prepared.push((vertices, bind));
        }

        // 2. Zusammensetzen (Hintergrund, dann Ebenen) – abschnittsweise: an jeder Grenze eines
        //    Anpassungsclips wirkt dieser auf das bis dahin zusammengesetzte Bild.
        let frame_view = self.frame.create_view(&Default::default());
        // Alpha 0: der Alphakanal zählt die Deckung durch Medien (Anpassungsclips wirken nur dort);
        // die Ausgabe setzt Alpha ohnehin auf 1.
        let clear = wgpu::LoadOp::Clear(wgpu::Color {
            r: background[0],
            g: background[1],
            b: background[2],
            a: 0.0,
        });
        // Übergänge: abgehende Ebene → (kommende, Übergang); die kommende zeichnet das Paar mit.
        let index = |clip: &str| layers.iter().position(|l| l.layer.clip_id == clip);
        let mut pairs = HashMap::new();
        let mut incoming = std::collections::HashSet::new();
        for tr in transitions {
            if let (Some(a), Some(b)) = (index(&tr.from_clip), index(&tr.to_clip)) {
                pairs.insert(a, (b, tr));
                incoming.insert(b);
            }
        }
        let mut keep_frame: Vec<wgpu::Texture> = Vec::new();
        // Hintergrund
        self.compose_pass(&mut encoder, &frame_view, &[], clear);
        // Schritte zwischen den Ebenen: Anpassungsclips und Glas (vor der Ebene mit Maske), nach
        // Lage geordnet; bei gleicher Lage zuerst die Anpassungsclips.
        let mut glass: Vec<&usize> = masks.keys().collect();
        glass.sort();
        let mut steps: Vec<(usize, Option<&vx_core::resolve::AdjustmentLayer>, usize)> =
            adjustments
                .iter()
                .map(|a| (a.below.min(prepared.len()), Some(a), 0))
                .chain(glass.into_iter().map(|&i| (i, None, i)))
                .collect();
        steps.sort_by_key(|s| (s.0, s.1.is_none()));
        let mut drawn = 0;
        for (upto, adj, layer) in steps {
            self.compose_range(
                &mut encoder,
                &frame_view,
                &prepared,
                drawn..upto,
                &pairs,
                &incoming,
                &mut keep_frame,
            );
            drawn = upto;
            match adj {
                Some(adj) => self.apply_adjustment(&mut encoder, adj, &frame_view, &mut keep_frame),
                None => {
                    if let Some((mask, radius)) = masks.get(&layer) {
                        let effects = vx_core::resolve::backdrop_effects(
                            f64::from(*radius),
                            f64::from(self.height),
                        );
                        self.apply_effects_on_frame(
                            &mut encoder,
                            &effects,
                            0.0,
                            1.0,
                            Some(mask),
                            &frame_view,
                            &mut keep_frame,
                        );
                    }
                }
            }
        }
        self.compose_range(
            &mut encoder,
            &frame_view,
            &prepared,
            drawn..prepared.len(),
            &pairs,
            &incoming,
            &mut keep_frame,
        );

        // 3. Ausgabe in der gewählten Bittiefe.
        let target_view = self.target.create_view(&Default::default());
        run_fullscreen(
            device,
            &mut encoder,
            &self.output,
            &frame_view,
            &target_view,
        );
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
        if let Err(e) = self.device.poll(wgpu::PollType::Wait {
            submission_index: None,
            timeout: Some(GPU_TIMEOUT),
        }) {
            // Gerät hängt: beim nächsten Renderer ein neues anlegen.
            self.lost.store(true, std::sync::atomic::Ordering::Release);
            return Err(RenderError::Readback(e.to_string()));
        }
        rx.recv_timeout(GPU_TIMEOUT)
            .map_err(|e| RenderError::Readback(e.to_string()))?
            .map_err(|e| RenderError::Readback(e.to_string()))?;

        let row = (self.width * self.depth.bytes_per_pixel()) as usize;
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
            effects: Vec::new(),
            blend: None,
            text: None,
            sticker: None,
            motion: None,
            style: None,
        }
    }

    /// Einfarbiges Bild `rgba64le` aus 8-bit-Werten (× 257 = volle 16 bit).
    fn solid(w: u32, h: u32, rgba: [u8; 4]) -> Vec<u8> {
        let px: Vec<u8> = rgba
            .iter()
            .flat_map(|&c| (u16::from(c) * 257).to_le_bytes())
            .collect();
        px.iter()
            .copied()
            .cycle()
            .take((w * h * 8) as usize)
            .collect()
    }

    fn px16(img: &[u8], w: u32, x: u32, y: u32) -> [u16; 4] {
        let o = ((y * w + x) * 8) as usize;
        std::array::from_fn(|i| u16::from_le_bytes([img[o + 2 * i], img[o + 2 * i + 1]]))
    }

    /// Bildpunkt als 8-bit-Werte (gerundet).
    fn px(img: &[u8], w: u32, x: u32, y: u32) -> [u8; 4] {
        px16(img, w, x, y).map(|v| (f64::from(v) / 257.0).round() as u8)
    }

    /// Ohne GPU (z. B. CI ohne Treiber) wird übersprungen statt fehlzuschlagen.
    fn renderer(w: u32, h: u32) -> Option<Renderer> {
        match Renderer::new(w, h, OutputDepth::Sixteen) {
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
                    deep: true,
                    next: None,
                }],
                &[],
            )
            .unwrap();
        assert_eq!(img.len(), 90 * 160 * 8);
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
                        deep: true,
                        next: None,
                    },
                    LayerImage {
                        layer: &top,
                        rgba: &green,
                        width: 160,
                        height: 90,
                        deep: true,
                        next: None,
                    },
                ],
                &[],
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

    fn adjust(name: &str, value: f64) -> vx_core::resolve::LayerEffect {
        let m = vx_core::effects::manifest("core.grade").unwrap();
        vx_core::resolve::LayerEffect {
            instance: None,
            snapshot: Default::default(),
            effect_id: "core.grade".into(),
            resource: None,
            uniforms: vx_core::grade::pack(m, |n| {
                (n == name).then_some(vx_core::model::ParamValue::Number(value))
            }),
        }
    }

    /// Farbkorrektur auf der GPU = CPU-Referenz (`vx_core::grade::apply`), je Farbfeld ≤ 1/255.
    #[test]
    fn grade_matches_cpu_reference() {
        use vx_core::grade::{GradeValues, apply, linear_to_rec709, rec709_to_linear};
        use vx_core::model::ParamValue as V;
        let patches: [[f32; 3]; 8] = [
            [0.02, 0.02, 0.02],
            [0.18, 0.18, 0.18],
            [0.9, 0.9, 0.9],
            [0.7, 0.3, 0.2],
            [0.2, 0.5, 0.8],
            [0.4, 0.6, 0.1],
            [0.05, 0.1, 0.3],
            [0.95, 0.8, 0.6],
        ];
        let (w, h) = (8 * 8, 8);
        let Some(r) = renderer(w, h) else { return };
        // Feld i = Spalten 8i … 8i + 7, Werte codiert (wie eine Videodatei).
        let mut rgba = Vec::with_capacity((w * h * 8) as usize);
        for _y in 0..h {
            for x in 0..w {
                let c = patches[(x / 8) as usize];
                for v in c.iter().copied().chain([1.0]) {
                    let coded = if v < 1.0 { v } else { 1.0 };
                    rgba.extend(((coded * 65535.0).round() as u16).to_le_bytes());
                }
            }
        }
        let cases: Vec<Vec<(&str, V)>> = vec![
            vec![("temperature", V::Number(0.4)), ("tint", V::Number(-0.3))],
            vec![
                ("exposure", V::Number(0.7)),
                ("contrast", V::Number(0.4)),
                ("highlights", V::Number(-0.5)),
                ("shadows", V::Number(0.6)),
                ("whites", V::Number(0.3)),
                ("blacks", V::Number(-0.4)),
            ],
            vec![
                ("brightness", V::Number(0.3)),
                ("saturation", V::Number(0.5)),
                ("fade", V::Number(0.4)),
                ("mix", V::Number(0.6)),
            ],
            vec![
                ("blackPoint", V::Color([0.01, 0.02, 0.0, 1.0])),
                ("whitePoint", V::Color([0.8, 0.85, 0.9, 1.0])),
                ("temperature", V::Number(-0.5)),
            ],
            vec![
                ("process", V::Text("v1".into())),
                ("temperature", V::Number(0.4)),
                ("exposure", V::Number(-0.6)),
                ("contrast", V::Number(0.3)),
                ("blacks", V::Number(0.5)),
            ],
        ];
        let m = vx_core::effects::manifest("core.grade").unwrap();
        for case in cases {
            let value = |n: &str| case.iter().find(|(k, _)| *k == n).map(|(_, v)| v.clone());
            let mut l = layer(1.0, 1.0);
            l.effects = vec![vx_core::resolve::LayerEffect {
                instance: None,
                snapshot: Default::default(),
                effect_id: "core.grade".into(),
                resource: None,
                uniforms: vx_core::grade::pack(m, value),
            }];
            let img = r
                .render(
                    [0.0, 0.0, 0.0, 1.0],
                    &[LayerImage {
                        layer: &l,
                        rgba: &rgba,
                        width: w,
                        height: h,
                        deep: true,
                        next: None,
                    }],
                    &[],
                )
                .unwrap();
            let values = GradeValues::from_fn(value);
            for (i, coded) in patches.iter().enumerate() {
                let lin = coded.map(rec709_to_linear);
                let want = apply(&values, lin).map(|v| linear_to_rec709(v).clamp(0.0, 1.0));
                let got = px16(&img, w, i as u32 * 8 + 4, 4);
                for k in 0..3 {
                    let g = f32::from(got[k]) / 65535.0;
                    assert!(
                        (g - want[k]).abs() <= 1.0 / 255.0,
                        "{case:?} Feld {i} Kanal {k}: GPU {g} CPU {}",
                        want[k]
                    );
                }
            }
        }
    }

    #[test]
    fn adjust_is_neutral_at_zero_and_exposure_doubles_light() {
        let Some(r) = renderer(64, 36) else { return };
        // mittleres Grau (Rec.709-Wert 0,41 ≈ 18 % linear)
        let grey = solid(64, 36, [105, 105, 105, 255]);
        let render = |effects: Vec<vx_core::resolve::LayerEffect>| {
            let mut l = layer(1.0, 1.0);
            l.effects = effects;
            let img = r
                .render(
                    [0.0, 0.0, 0.0, 1.0],
                    &[LayerImage {
                        layer: &l,
                        rgba: &grey,
                        width: 64,
                        height: 36,
                        deep: true,
                        next: None,
                    }],
                    &[],
                )
                .unwrap();
            px16(&img, 64, 32, 18)[0]
        };
        let plain = render(Vec::new());
        assert!((i32::from(render(vec![adjust("exposure", 0.0)])) - i32::from(plain)).abs() <= 64);
        // +0,5 = eine Blende: linear doppelt so hell
        let to_lin = |v: u16| {
            let e = f64::from(v) / 65535.0;
            if e < 0.081 {
                e / 4.5
            } else {
                ((e + 0.099) / 1.099).powf(1.0 / 0.45)
            }
        };
        // +1 EV = eine Blende: linear doppelt so hell
        let brighter = render(vec![adjust("exposure", 1.0)]);
        let ratio = to_lin(brighter) / to_lin(plain);
        assert!((ratio - 2.0).abs() < 0.02, "Verhältnis {ratio}");
    }

    #[test]
    fn masks_cut_combine_and_invert() {
        let Some(r) = renderer(64, 36) else { return };
        let white = solid(64, 36, [255, 255, 255, 255]);
        // Masken wie am Clip angelegt; `layer_effects` fasst sie zu einem Pass zusammen.
        let render = |masks: serde_json::Value| {
            let instances: Vec<vx_core::model::EffectInstance> =
                serde_json::from_value(serde_json::Value::Array(
                    masks
                        .as_array()
                        .unwrap()
                        .iter()
                        .enumerate()
                        .map(|(i, params)| {
                            serde_json::json!({ "id": format!("m{i}"), "effectId": "core.mask",
                                "effectVersion": 1, "enabled": true, "params": params })
                        })
                        .collect(),
                ))
                .unwrap();
            let mut l = layer(1.0, 1.0);
            l.effects = vx_core::resolve::layer_effects(&instances, Flicks::ZERO, false);
            let img = r
                .render(
                    [0.0, 0.0, 0.0, 1.0],
                    &[LayerImage {
                        layer: &l,
                        rgba: &white,
                        width: 64,
                        height: 36,
                        deep: true,
                        next: None,
                    }],
                    &[],
                )
                .unwrap();
            move |x: u32, y: u32| px(&img, 64, x, y)[0]
        };
        let v = |x: f64| serde_json::json!({ "value": x });
        let t = |x: &str| serde_json::json!({ "value": x });
        let xy = |x: f64, y: f64| serde_json::json!({ "value": [x, y] });

        // Rechteck halb so groß, mittig: innen weiß, Ecke schwarz
        let at = render(serde_json::json!([{ "shape": t("rect"), "size": xy(0.5, 0.5) }]));
        assert_eq!((at(32, 18), at(2, 2), at(20, 18)), (255, 0, 255));
        // Hinzufügen: zwei Kreise links und rechts, dazwischen nichts
        let circle = |x: f64, mode: &str| {
            serde_json::json!({ "shape": t("circle"), "mode": t(mode),
                "position": xy(x, 0.0), "size": xy(0.2, 0.3) })
        };
        let at = render(serde_json::json!([circle(-0.3, "add"), circle(0.3, "add")]));
        assert_eq!((at(13, 18), at(51, 18), at(32, 18)), (255, 255, 0));
        // Abziehen: großes Rechteck ohne Kreis in der Mitte
        let at = render(serde_json::json!([
            { "shape": t("rect"), "size": xy(0.9, 0.9) },
            circle(0.0, "subtract")
        ]));
        assert_eq!((at(32, 18), at(8, 18)), (0, 255));
        // Teilen: obere Hälfte; umgekehrt die untere; um 90° gedreht die rechte bzw. linke
        let at = render(serde_json::json!([{ "shape": t("split") }]));
        assert_eq!((at(32, 4), at(32, 32)), (255, 0));
        let at = render(serde_json::json!([{ "shape": t("split"), "invert": { "value": true } }]));
        assert_eq!((at(32, 4), at(32, 32)), (0, 255));
        let at = render(serde_json::json!([{ "shape": t("split"), "rotation": v(90.0) }]));
        assert_eq!((at(60, 18), at(4, 18)), (255, 0));
        // Stift: Dreieck (Spitze oben) über die ganze Ebene – unten Mitte drin, oben in den Ecken nicht
        let tri: Vec<[f64; 2]> = [[0.0, -1.0], [1.0, 1.0], [-1.0, 1.0]]
            .iter()
            .flat_map(|p| [*p, *p, *p])
            .collect();
        let at = render(
            serde_json::json!([{ "shape": t("pen"), "size": xy(1.0, 1.0),
            "path": { "value": tri } }]),
        );
        assert_eq!(
            (at(32, 30), at(4, 4), at(60, 4), at(32, 4)),
            (255, 0, 0, 255)
        );
        // gebogener Pfad (Kreis aus 4 Knoten) ohne Lücken in der Mitte
        let k = 0.5523;
        let circle: Vec<[f64; 2]> = vec![
            [0.0, -1.0],
            [-k, -1.0],
            [k, -1.0],
            [1.0, 0.0],
            [1.0, -k],
            [1.0, k],
            [0.0, 1.0],
            [k, 1.0],
            [-k, 1.0],
            [-1.0, 0.0],
            [-1.0, k],
            [-1.0, -k],
        ];
        let at = render(
            serde_json::json!([{ "shape": t("pen"), "size": xy(0.5, 0.8),
            "path": { "value": circle } }]),
        );
        assert_eq!((at(32, 18), at(4, 18), at(32, 2)), (255, 0, 0));
        // Weiche Kante: an der Kante ein Zwischenwert
        let at = render(
            serde_json::json!([{ "shape": t("filmstrip"), "size": xy(1.0, 0.5),
            "feather": v(0.5) }]),
        );
        let edge = at(32, 9);
        assert!(edge > 60 && edge < 200, "Kante {edge}");
        assert_eq!(at(32, 18), 255);
    }

    #[test]
    fn color_masks_limit_the_correction_to_the_shape() {
        let Some(r) = renderer(64, 36) else { return };
        let grey = solid(64, 36, [105, 105, 105, 255]);
        let effects: Vec<vx_core::model::EffectInstance> =
            serde_json::from_value(serde_json::json!([
                { "id": "a", "effectId": "core.grade", "effectVersion": 1, "enabled": true,
                  "params": { "exposure": { "value": 1.0 } } },
                { "id": "k", "effectId": "core.mask", "effectVersion": 2, "enabled": true,
                  "params": { "shape": { "value": "rect" }, "size": { "value": [0.5, 0.5] },
                    "target": { "value": "color" } } }
            ]))
            .unwrap();
        let mut l = layer(1.0, 1.0);
        l.effects = vx_core::resolve::layer_effects(&effects, Flicks::ZERO, false);
        let img = r
            .render(
                [0.0, 0.0, 0.0, 1.0],
                &[LayerImage {
                    layer: &l,
                    rgba: &grey,
                    width: 64,
                    height: 36,
                    deep: true,
                    next: None,
                }],
                &[],
            )
            .unwrap();
        let inside = px(&img, 64, 32, 18);
        let outside = px(&img, 64, 3, 3);
        // innen heller, außen unverändert grau und deckend (Farbmaske schneidet nichts aus)
        assert!(inside[0] > 150, "innen {inside:?}");
        assert!(outside[0].abs_diff(105) <= 1, "außen {outside:?}");
        assert_eq!(outside[3], 255);
    }

    #[test]
    fn hsl_desaturates_only_the_chosen_range() {
        let Some(r) = renderer(64, 36) else { return };
        let m = vx_core::effects::manifest("core.hsl").unwrap();
        let hsl = vx_core::resolve::LayerEffect {
            instance: None,
            snapshot: Default::default(),
            effect_id: "core.hsl".into(),
            resource: None,
            uniforms: vx_core::effects::pack_uniforms(m, |n| {
                (n == "redSat").then_some(vx_core::model::ParamValue::Number(-1.0))
            }),
        };
        let render = |rgba: [u8; 4]| {
            let img_in = solid(64, 36, rgba);
            let mut l = layer(1.0, 1.0);
            l.effects = vec![hsl.clone()];
            let img = r
                .render(
                    [0.0, 0.0, 0.0, 1.0],
                    &[LayerImage {
                        layer: &l,
                        rgba: &img_in,
                        width: 64,
                        height: 36,
                        deep: true,
                        next: None,
                    }],
                    &[],
                )
                .unwrap();
            px(&img, 64, 32, 18)
        };
        let [r_, g, b, _] = render([200, 30, 30, 255]);
        assert!(
            r_.abs_diff(g) <= 2 && g.abs_diff(b) <= 2,
            "Rot → grau: {r_} {g} {b}"
        );
        let blue = render([30, 60, 200, 255]);
        assert!(
            blue[0].abs_diff(30) <= 2 && blue[2].abs_diff(200) <= 2,
            "Blau bleibt: {blue:?}"
        );
    }

    #[test]
    fn color_wheels_shift_highlights_and_respect_intensity() {
        let Some(r) = renderer(64, 36) else { return };
        let m = vx_core::effects::manifest("core.wheels").unwrap();
        let wheels = |intensity: f64| vx_core::resolve::LayerEffect {
            instance: None,
            snapshot: Default::default(),
            effect_id: "core.wheels".into(),
            resource: None,
            uniforms: vx_core::effects::pack_uniforms(m, |n| match n {
                "highlights" => Some(vx_core::model::ParamValue::Color([0.5, 0.0, 0.0, 0.0])),
                "intensity" => Some(vx_core::model::ParamValue::Number(intensity)),
                _ => None,
            }),
        };
        let grey = solid(64, 36, [180, 180, 180, 255]);
        let render = |effects: Vec<vx_core::resolve::LayerEffect>| {
            let mut l = layer(1.0, 1.0);
            l.effects = effects;
            let img = r
                .render(
                    [0.0, 0.0, 0.0, 1.0],
                    &[LayerImage {
                        layer: &l,
                        rgba: &grey,
                        width: 64,
                        height: 36,
                        deep: true,
                        next: None,
                    }],
                    &[],
                )
                .unwrap();
            px(&img, 64, 32, 18)
        };
        let warm = render(vec![wheels(1.0)]);
        assert!(
            warm[0] > 200 && warm[1].abs_diff(180) <= 2,
            "Lichter rötlich: {warm:?}"
        );
        let off = render(vec![wheels(0.0)]);
        assert!(
            off[0].abs_diff(180) <= 2,
            "Intensität 0 = unverändert: {off:?}"
        );
    }

    /// 3D-LUT der Größe n als `.cube` (Rot läuft am schnellsten), Abbildung `f`.
    fn cube(n: usize, f: impl Fn([f64; 3]) -> [f64; 3]) -> String {
        let mut text = format!("LUT_3D_SIZE {n}\n");
        let k = (n - 1) as f64;
        for b in 0..n {
            for g in 0..n {
                for r in 0..n {
                    let o = f([r as f64 / k, g as f64 / k, b as f64 / k]);
                    text.push_str(&format!("{} {} {}\n", o[0], o[1], o[2]));
                }
            }
        }
        text
    }

    #[test]
    fn lut_identity_keeps_and_swap_exchanges_channels() {
        let Some(mut r) = renderer(64, 36) else {
            return;
        };
        let dir = std::env::temp_dir().join(format!("vx-lut-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("ident.cube"), cube(17, |c| c)).unwrap();
        std::fs::write(dir.join("swap.cube"), cube(17, |c| [c[2], c[1], c[0]])).unwrap();
        r.set_lut_dir(Some(dir.clone()));
        let m = vx_core::effects::manifest("core.lut").unwrap();
        let lut = |id: &str| vx_core::resolve::LayerEffect {
            instance: None,
            snapshot: Default::default(),
            effect_id: "core.lut".into(),
            resource: Some(id.into()),
            uniforms: vx_core::effects::pack_uniforms(m, |_| None),
        };
        let img_in = solid(64, 36, [200, 120, 40, 255]);
        let render = |effects: Vec<vx_core::resolve::LayerEffect>| {
            let mut l = layer(1.0, 1.0);
            l.effects = effects;
            let img = r
                .render(
                    [0.0, 0.0, 0.0, 1.0],
                    &[LayerImage {
                        layer: &l,
                        rgba: &img_in,
                        width: 64,
                        height: 36,
                        deep: true,
                        next: None,
                    }],
                    &[],
                )
                .unwrap();
            px(&img, 64, 32, 18)
        };
        let same = render(vec![lut("ident")]);
        assert!(
            same[0].abs_diff(200) <= 2 && same[2].abs_diff(40) <= 2,
            "{same:?}"
        );
        let swapped = render(vec![lut("swap")]);
        assert!(
            swapped[0].abs_diff(40) <= 2 && swapped[2].abs_diff(200) <= 2,
            "{swapped:?}"
        );
        // fehlende Datei: Effekt entfällt, Bild bleibt
        let missing = render(vec![lut("gibt-es-nicht")]);
        assert!(missing[0].abs_diff(200) <= 2, "{missing:?}");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn input_color_spaces_match_the_reference_curves() {
        // Referenz: colour-science 0.4.7 (Codewert → szenisch linear, 18 % Grau = 0,18). Graue Felder
        // bleiben grau (Matrixzeilen summieren sich zu 1), daher ist die Kurve direkt messbar.
        #[rustfmt::skip]
        // Profil, Kurve im Videobereich, (Codewert, erwartet linear)
        type Case = (&'static str, bool, [(f64, f64); 5]);
        let cases: [Case; 6] = [
            (
                "slog3-sgamut3cine",
                true,
                [
                    (0.1, 0.0010776103),
                    (0.2, 0.018513087),
                    (0.35, 0.10011617),
                    (0.41, 0.17904878),
                    (0.5, 0.41526339),
                ],
            ),
            (
                "slog2-sgamut",
                true,
                [
                    (0.1, 0.0036199293),
                    (0.2, 0.047917347),
                    (0.35, 0.19531032),
                    (0.41, 0.30516584),
                    (0.5, 0.56968864),
                ],
            ),
            (
                "vlog-vgamut",
                true,
                [
                    (0.1, -0.0044642857),
                    (0.2, 0.013719644),
                    (0.35, 0.085089143),
                    (0.41, 0.15750569),
                    (0.5, 0.3833489),
                ],
            ),
            (
                "clog3-cinemagamut",
                true,
                [
                    (0.1, -0.011445306),
                    (0.2, 0.037636724),
                    (0.35, 0.1901587),
                    (0.41, 0.30443524),
                    (0.5, 0.5807774),
                ],
            ),
            (
                "applelog-rec2020",
                false,
                [
                    (0.1, -0.010424566),
                    (0.2, 0.0086235893),
                    (0.35, 0.052179075),
                    (0.41, 0.090905166),
                    (0.5, 0.19891389),
                ],
            ),
            (
                "flog2-fgamut",
                true,
                [
                    (0.1, 0.00081095876),
                    (0.2, 0.020233238),
                    (0.35, 0.11875782),
                    (0.41, 0.21740965),
                    (0.5, 0.52155654),
                ],
            ),
        ];
        let Some(r) = renderer(5, 4) else { return };
        let m = vx_core::effects::manifest("core.colorspace").unwrap();
        for (profile, legal, points) in cases {
            // Codewert → Bildpunkt (voller Bereich nach YUV → RGB); Videobereich-Kurven: (cv − 64) / 876
            let img: Vec<u8> = (0..20)
                .flat_map(|i| {
                    let (x, _) = points[i % 5];
                    let v = if legal {
                        (x * 1023.0 - 64.0) / 876.0
                    } else {
                        x
                    };
                    let q = (v * 65535.0).round() as u16;
                    [q, q, q, 65535].into_iter().flat_map(u16::to_le_bytes)
                })
                .collect();
            let mut l = layer(1.0, 1.0);
            l.effects = vec![vx_core::resolve::LayerEffect {
                instance: None,
                snapshot: Default::default(),
                effect_id: "core.colorspace".into(),
                resource: None,
                uniforms: vx_core::effects::pack_uniforms(m, |n| match n {
                    "profile" => Some(vx_core::model::ParamValue::Text(profile.into())),
                    "highlights" => Some(vx_core::model::ParamValue::Text("none".into())),
                    _ => None,
                }),
            }];
            let out = r
                .render(
                    [0.0, 0.0, 0.0, 1.0],
                    &[LayerImage {
                        layer: &l,
                        rgba: &img,
                        width: 5,
                        height: 4,
                        deep: true,
                        next: None,
                    }],
                    &[],
                )
                .unwrap();
            for (i, (x, want)) in points.iter().enumerate() {
                let e = f64::from(px16(&out, 5, i as u32, 1)[0]) / 65535.0;
                let got = if e < 0.081 {
                    e / 4.5
                } else {
                    ((e + 0.099) / 1.099).powf(1.0 / 0.45)
                };
                let want = want.max(0.0);
                assert!(
                    (got - want).abs() < 0.002 + 0.01 * want,
                    "{profile} bei {x}: {got} statt {want}"
                );
            }
        }
    }

    #[test]
    fn adjustment_layers_change_only_what_is_below() {
        let Some(r) = renderer(90, 160) else { return };
        let grey = solid(160, 90, [100, 100, 100, 255]);
        let red = solid(160, 90, [200, 30, 30, 255]);
        let bottom = layer(1.0, 1.0);
        let top = layer(0.4, 1.0);
        let m = vx_core::effects::manifest("core.grade").unwrap();
        let adj = vx_core::resolve::AdjustmentLayer {
            below: 1,
            effects: vec![vx_core::resolve::LayerEffect {
                instance: None,
                snapshot: Default::default(),
                effect_id: "core.grade".into(),
                resource: None,
                uniforms: vx_core::effects::pack_uniforms(m, |n| {
                    (n == "exposure").then_some(vx_core::model::ParamValue::Number(0.5))
                }),
            }],
            opacity: 1.0,
            time: vx_core::time::Flicks::ZERO,
        };
        let images = [
            LayerImage {
                layer: &bottom,
                rgba: &grey,
                width: 160,
                height: 90,
                deep: true,
                next: None,
            },
            LayerImage {
                layer: &top,
                rgba: &red,
                width: 160,
                height: 90,
                deep: true,
                next: None,
            },
        ];
        let plain = r.render([0.0, 0.0, 0.0, 1.0], &images, &[]).unwrap();
        let adjusted = r.render([0.0, 0.0, 0.0, 1.0], &images, &[adj]).unwrap();
        // unten (graue Ebene, außerhalb der kleinen roten): heller
        assert!(px(&adjusted, 90, 45, 58)[0] > px(&plain, 90, 45, 58)[0] + 20);
        // oben liegende rote Ebene (Mitte): unverändert
        assert_eq!(px(&adjusted, 90, 45, 80), px(&plain, 90, 45, 80));
    }

    #[test]
    fn linear_working_space_is_lossless_without_effects() {
        let Some(r) = renderer(160, 90) else { return };
        // Graukeil 1:1 (gleiche Größe wie das Bild) durch Eingang → linear → Ausgabe.
        let ramp: Vec<u8> = (0..160u32 * 90)
            .flat_map(|i| {
                let v = ((i % 160) * 65535 / 159) as u16;
                [v, v, v, 65535].into_iter().flat_map(u16::to_le_bytes)
            })
            .collect();
        let l = layer(1.0, 1.0);
        let img = r
            .render(
                [0.0, 0.0, 0.0, 1.0],
                &[LayerImage {
                    layer: &l,
                    rgba: &ramp,
                    width: 160,
                    height: 90,
                    deep: true,
                    next: None,
                }],
                &[],
            )
            .unwrap();
        for x in 0..160 {
            let want = (x * 65535 / 159) as i32;
            let got = i32::from(px16(&img, 160, x, 45)[0]);
            // Float16 im linearen Raum: höchstens 1/1024 Abweichung (besser als 10 bit).
            assert!((got - want).abs() <= 64, "x={x}: {got} statt {want}");
        }
    }
}
