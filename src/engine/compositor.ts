import type { VideoLayer } from "@vx/shared-types";
import commonWgsl from "../../shaders/common.wgsl?raw";
import composeWgsl from "../../shaders/compose.wgsl?raw";
import effectWgsl from "../../shaders/effect.wgsl?raw";
import inputWgsl from "../../shaders/input.wgsl?raw";
import type { Core } from "./core";
import { effectPasses, effectShader } from "./effects";
import { lutData, type LutData } from "./luts";
import { FLICKS_PER_SECOND } from "../editor/time";

/**
 * WebGPU-Compositor der Vorschau: legt Video-Ebenen (unten → oben) übereinander.
 *
 * Gleiche Laufzeit wie der Export (`shaders/`, siehe dortige README): Eingang je Ebene in lineares
 * Rec.709 (Float16) → Zusammensetzen → Ausgabe. Die Geometrie (Drehung der Quelle, Einpassen,
 * Clip-Transform) kommt aus vx-core (`geometry::layer_quad`, per WASM).
 */

/** Vorspann: Quelle = VideoFrame (Browser liefert Rec.709-codiertes RGB). */
const INPUT_PRELUDE = /* wgsl */ `
@group(0) @binding(0) var src: texture_external;
fn source_texel(p: vec2u) -> vec4f { return textureLoad(src, p); }
`;

/** Vorspann: Ausgabe in den Canvas (8 bit). */
const OUTPUT_PRELUDE = /* wgsl */ `
@group(0) @binding(0) var frame_tex: texture_2d<f32>;
@fragment fn fs_output(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  return output_color_8bit(textureLoad(frame_tex, vec2u(pos.xy), 0), floor(pos.xy));
}
`;

/** Arbeitsformat aller Zwischenbilder. */
const WORK_FORMAT: GPUTextureFormat = "rgba16float";
/** Werte je Effekt im Shader (`array<vec4f, 64>`, wie `vx_core::effects::MAX_UNIFORMS`). */
const MAX_UNIFORMS = 256;

export interface LayerFrame {
  layer: VideoLayer;
  frame: VideoFrame;
  /** Quelle ist schon gedreht (Proxy) → Metadaten-Rotation nicht noch einmal anwenden. */
  preRotated: boolean;
}

interface Pipelines {
  input: GPURenderPipeline;
  compose: GPURenderPipeline;
  output: GPURenderPipeline;
}

export class Compositor {
  private constructor(
    private readonly core: Core,
    private readonly device: GPUDevice,
    private readonly context: GPUCanvasContext,
    private readonly format: GPUTextureFormat,
    private readonly pipelines: Pipelines,
    private readonly sampler: GPUSampler,
  ) {
    // WebGPU meldet Validierungsfehler sonst nur still an das Gerät.
    device.addEventListener("uncapturederror", (e) =>
      console.error("WebGPU-Fehler", (e as GPUUncapturedErrorEvent).error.message),
    );
  }

  private vertexBuffers: GPUBuffer[] = [];
  private uniformBuffers: GPUBuffer[] = [];
  /** Ebenen-Zwischenbilder (linear) je Ebenen-Platz, wiederverwendet solange die Größe passt. */
  private layerTextures: GPUTexture[] = [];
  /** Je Ebene zwei weitere Zwischenbilder für Effekt-Pässe (Ping-Pong neben dem Eingang). */
  private effectTextures: GPUTexture[][] = [];
  private frameTexture: GPUTexture | null = null;
  private effectLayout: GPUBindGroupLayout | null = null;
  /** LUT-Texturen je Kennung (und ein Platzhalter für Effekte ohne Datei). */
  private readonly lutTextures = new Map<string, { view: GPUTextureView; info: GPUBuffer }>();
  private noLut: { view: GPUTextureView; info: GPUBuffer } | null = null;
  private readonly effectPipelines = new Map<string, GPURenderPipeline | null>();

  static async create(canvas: HTMLCanvasElement, core: Core): Promise<Compositor> {
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
    if (!adapter) throw new Error("Keine WebGPU-Grafikkarte verfügbar");
    const device = await adapter.requestDevice();
    const context = canvas.getContext("webgpu");
    if (!context) throw new Error("WebGPU-Canvas nicht verfügbar");
    const format = navigator.gpu.getPreferredCanvasFormat();
    context.configure({ device, format, alphaMode: "opaque" });

    const module = (code: string) => device.createShaderModule({ code });
    const fullscreen = (code: string, entry: string, target: GPUColorTargetState) => {
      const m = module(code);
      return device.createRenderPipeline({
        layout: "auto",
        vertex: { module: m, entryPoint: "vs_full" },
        fragment: { module: m, entryPoint: entry, targets: [target] },
        primitive: { topology: "triangle-list" },
      });
    };
    const composeModule = module(commonWgsl + composeWgsl);
    const pipelines: Pipelines = {
      input: fullscreen(commonWgsl + INPUT_PRELUDE + inputWgsl, "fs_input", {
        format: WORK_FORMAT,
      }),
      compose: device.createRenderPipeline({
        layout: "auto",
        vertex: {
          module: composeModule,
          entryPoint: "vs",
          buffers: [
            {
              arrayStride: 16,
              attributes: [
                { shaderLocation: 0, offset: 0, format: "float32x2" },
                { shaderLocation: 1, offset: 8, format: "float32x2" },
              ],
            },
          ],
        },
        fragment: {
          module: composeModule,
          entryPoint: "fs_compose",
          targets: [
            {
              format: WORK_FORMAT,
              blend: {
                color: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha" },
                alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha" },
              },
            },
          ],
        },
        primitive: { topology: "triangle-strip" },
      }),
      output: fullscreen(commonWgsl + OUTPUT_PRELUDE, "fs_output", { format }),
    };
    const sampler = device.createSampler({ magFilter: "linear", minFilter: "linear" });
    return new Compositor(core, device, context, format, pipelines, sampler);
  }

  /** Zwischenbild in passender Größe (vorhandenes wiederverwenden). */
  private texture(current: GPUTexture | null | undefined, w: number, h: number): GPUTexture {
    if (current && current.width === w && current.height === h) return current;
    current?.destroy();
    return this.device.createTexture({
      size: [w, h],
      format: WORK_FORMAT,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
  }

  /** Bindungen der Effekt-Pässe (wie `shaders/effect.wgsl` und der Export). */
  private layoutForEffects(): GPUBindGroupLayout {
    this.effectLayout ??= this.device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT, sampler: { type: "filtering" } },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "float" } },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "float" } },
        { binding: 3, visibility: GPUShaderStage.FRAGMENT, buffer: { type: "uniform" } },
        { binding: 4, visibility: GPUShaderStage.FRAGMENT, buffer: { type: "uniform" } },
        {
          binding: 5,
          visibility: GPUShaderStage.FRAGMENT,
          texture: { sampleType: "float", viewDimension: "3d" },
        },
        { binding: 6, visibility: GPUShaderStage.FRAGMENT, buffer: { type: "uniform" } },
      ],
    });
    return this.effectLayout;
  }

  /** LUT als 3D-Textur `rgba16float` + Angaben (wie `upload_lut` im Export). */
  private uploadLut(lut: LutData): { view: GPUTextureView; info: GPUBuffer } {
    const { device } = this;
    const [w, h, d] = lut.dims === 1 ? [lut.size, 1, 1] : [lut.size, lut.size, lut.size];
    const texels = new Uint16Array(w * h * d * 4);
    for (let i = 0; i < w * h * d; i++) {
      texels[i * 4] = f16Bits(lut.values[i * 3]);
      texels[i * 4 + 1] = f16Bits(lut.values[i * 3 + 1]);
      texels[i * 4 + 2] = f16Bits(lut.values[i * 3 + 2]);
      texels[i * 4 + 3] = f16Bits(1);
    }
    const texture = device.createTexture({
      size: [w, h, d],
      dimension: "3d",
      format: "rgba16float",
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    device.queue.writeTexture({ texture }, texels, { bytesPerRow: w * 8, rowsPerImage: h }, [
      w,
      h,
      d,
    ]);
    const info = device.createBuffer({
      size: 32,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    device.queue.writeBuffer(
      info,
      0,
      new Float32Array([...lut.domainMin, lut.dims, ...lut.domainMax, 0]),
    );
    return { view: texture.createView({ dimension: "3d" }), info };
  }

  /** Datei-Textur eines Effekts: Platzhalter, geladene LUT oder `null` (noch nicht da/fehlt). */
  private resourceFor(id: string | undefined): { view: GPUTextureView; info: GPUBuffer } | null {
    if (id === undefined) {
      this.noLut ??= this.uploadLut({
        dims: 3,
        size: 2,
        domainMin: [0, 0, 0],
        domainMax: [1, 1, 1],
        values: new Float32Array(24),
      });
      return this.noLut;
    }
    const cached = this.lutTextures.get(id);
    if (cached) return cached;
    const lut = lutData(id);
    if (!lut) return null;
    const uploaded = this.uploadLut(lut);
    this.lutTextures.set(id, uploaded);
    return uploaded;
  }

  private effectPipeline(effectId: string, entry: string): GPURenderPipeline | null {
    const key = `${effectId}/${entry}`;
    let p = this.effectPipelines.get(key);
    if (p !== undefined) return p;
    const source = effectShader(effectId);
    if (source) {
      const module = this.device.createShaderModule({ code: commonWgsl + effectWgsl + source });
      p = this.device.createRenderPipeline({
        layout: this.device.createPipelineLayout({ bindGroupLayouts: [this.layoutForEffects()] }),
        vertex: { module, entryPoint: "vs_full" },
        fragment: { module, entryPoint: entry, targets: [{ format: WORK_FORMAT }] },
        primitive: { topology: "triangle-list" },
      });
    } else {
      p = null; // unbekannter Effekt: Ebene bleibt unverändert
    }
    this.effectPipelines.set(key, p);
    return p;
  }

  /**
   * Effekt-Kette einer Ebene (linear, volle Quellgröße). Drei Bilder reichen: der Eingang eines
   * Effekts bleibt stehen, die Pässe schreiben abwechselnd in die beiden anderen.
   */
  private runEffects(
    encoder: GPUCommandEncoder,
    index: number,
    layer: VideoLayer,
    width: number,
    height: number,
    buffers: GPUBuffer[],
  ): GPUTexture {
    const pool = [this.layerTextures[index], ...(this.effectTextures[index] ?? []).map((t) => t)];
    while (pool.length < 3) pool.push(null as unknown as GPUTexture);
    for (let k = 1; k < 3; k++) pool[k] = this.texture(pool[k], width, height);
    this.effectTextures[index] = [pool[1], pool[2]];
    let input = pool[0];
    const { device } = this;
    for (const effect of layer.effects) {
      const values = new Float32Array(MAX_UNIFORMS);
      values.set(effect.uniforms.slice(0, MAX_UNIFORMS));
      const fx = device.createBuffer({
        size: values.byteLength,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
      device.queue.writeBuffer(fx, 0, values);
      const info = device.createBuffer({
        size: 16,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
      device.queue.writeBuffer(
        info,
        0,
        new Float32Array([width, height, layer.sourceTime / FLICKS_PER_SECOND, 0]),
      );
      buffers.push(fx, info);
      // Effekt mit Datei (LUT): solange sie lädt oder fehlt, bleibt die Ebene unverändert.
      const resource = this.resourceFor(effect.resource);
      if (!resource) continue;
      let src = input;
      for (const entry of effectPasses(effect.effectId)) {
        const pipeline = this.effectPipeline(effect.effectId, entry);
        if (!pipeline) break;
        const out = pool.find((t) => t !== input && t !== src) ?? pool[1];
        const pass = encoder.beginRenderPass({
          colorAttachments: [{ view: out.createView(), loadOp: "clear", storeOp: "store" }],
        });
        pass.setPipeline(pipeline);
        pass.setBindGroup(
          0,
          device.createBindGroup({
            layout: this.layoutForEffects(),
            entries: [
              { binding: 0, resource: this.sampler },
              { binding: 1, resource: src.createView() },
              { binding: 2, resource: input.createView() },
              { binding: 3, resource: { buffer: fx } },
              { binding: 4, resource: { buffer: info } },
              { binding: 5, resource: resource.view },
              { binding: 6, resource: { buffer: resource.info } },
            ],
          }),
        );
        pass.draw(3);
        pass.end();
        src = out;
      }
      input = src;
    }
    return input;
  }

  /** Zeichnet ein Bild. `background` RGBA 0..1 (codiert); Ebenen von unten nach oben. */
  render(seqWidth: number, seqHeight: number, background: number[], layers: LayerFrame[]): void {
    const { device, pipelines } = this;
    // Das Canvas kann zwischenzeitlich von einer anderen Engine konfiguriert worden sein
    // (z. B. doppeltes Mounten im React-Dev-Modus) → vor dem Zeichnen wieder übernehmen.
    if (this.context.getConfiguration()?.device !== device) {
      this.context.configure({ device, format: this.format, alphaMode: "opaque" });
    }
    while (this.vertexBuffers.length < layers.length) {
      this.vertexBuffers.push(
        device.createBuffer({ size: 64, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST }),
      );
      this.uniformBuffers.push(
        device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }),
      );
    }
    const target = this.context.getCurrentTexture();
    this.frameTexture = this.texture(this.frameTexture, target.width, target.height);
    const encoder = device.createCommandEncoder();

    // 1. Eingang je Ebene: Quelle 1:1 → linear (Float16), dann ihre Effekte.
    const buffers: GPUBuffer[] = [];
    const results: GPUTexture[] = [];
    layers.forEach(({ frame, layer }, i) => {
      const tex = this.texture(this.layerTextures[i], frame.displayWidth, frame.displayHeight);
      this.layerTextures[i] = tex;
      const pass = encoder.beginRenderPass({
        colorAttachments: [{ view: tex.createView(), loadOp: "clear", storeOp: "store" }],
      });
      pass.setPipeline(pipelines.input);
      pass.setBindGroup(
        0,
        device.createBindGroup({
          layout: pipelines.input.getBindGroupLayout(0),
          entries: [{ binding: 0, resource: device.importExternalTexture({ source: frame }) }],
        }),
      );
      pass.draw(3);
      pass.end();
      results[i] =
        layer.effects.length > 0
          ? this.runEffects(encoder, i, layer, frame.displayWidth, frame.displayHeight, buffers)
          : tex;
    });

    // 2. Zusammensetzen auf das Bild (Hintergrund, dann Ebenen).
    const compose = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: this.frameTexture.createView(),
          clearValue: { r: background[0], g: background[1], b: background[2], a: 1 },
          loadOp: "clear",
          storeOp: "store",
        },
      ],
    });
    compose.setPipeline(pipelines.compose);
    layers.forEach(({ layer, frame, preRotated }, i) => {
      const quad = this.core.layerQuad(
        JSON.stringify(layer),
        frame.displayWidth,
        frame.displayHeight,
        seqWidth,
        seqHeight,
        preRotated,
      );
      device.queue.writeBuffer(this.vertexBuffers[i], 0, quad);
      device.queue.writeBuffer(
        this.uniformBuffers[i],
        0,
        new Float32Array([layer.opacity, 0, 0, 0]),
      );
      compose.setBindGroup(
        0,
        device.createBindGroup({
          layout: pipelines.compose.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: this.sampler },
            { binding: 1, resource: results[i].createView() },
            { binding: 2, resource: { buffer: this.uniformBuffers[i] } },
          ],
        }),
      );
      compose.setVertexBuffer(0, this.vertexBuffers[i]);
      compose.draw(4);
    });
    compose.end();

    // 3. Ausgabe in den Canvas.
    const out = encoder.beginRenderPass({
      colorAttachments: [{ view: target.createView(), loadOp: "clear", storeOp: "store" }],
    });
    out.setPipeline(pipelines.output);
    out.setBindGroup(
      0,
      device.createBindGroup({
        layout: pipelines.output.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: this.frameTexture.createView() }],
      }),
    );
    out.draw(3);
    out.end();
    device.queue.submit([encoder.finish()]);
    for (const b of buffers) b.destroy();
  }

  destroy(): void {
    for (const b of [...this.vertexBuffers, ...this.uniformBuffers]) b.destroy();
    for (const t of [...this.layerTextures, ...this.effectTextures.flat()]) t.destroy();
    this.frameTexture?.destroy();
    if (this.context.getConfiguration()?.device === this.device) this.context.unconfigure();
    this.device.destroy();
  }
}

/** f32 → f16-Bitmuster (gerundet), wie `f16_bits` im Export. */
function f16Bits(v: number): number {
  const f = new Float32Array([v]);
  const x = new Uint32Array(f.buffer)[0];
  const sign = (x >>> 16) & 0x8000;
  const exp = ((x >>> 23) & 0xff) - 127 + 15;
  const mant = x & 0x7fffff;
  if (exp <= 0) {
    if (exp < -10) return sign;
    const m = (mant | 0x800000) >>> (1 - exp);
    return sign | ((m + 0x1000) >>> 13);
  }
  if (exp >= 31) return sign | 0x7c00;
  return sign | Math.min(((exp << 10) + ((mant + 0x1000) >>> 13)) >>> 0, 0x7bff);
}
