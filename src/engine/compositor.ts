import type { VideoLayer } from "@vx/shared-types";
import type { Core } from "./core";

/**
 * WebGPU-Compositor der Vorschau: legt Video-Ebenen (unten → oben) übereinander.
 *
 * Die Geometrie (Drehung der Quelle, Einpassen, Clip-Transform) kommt aus vx-core
 * (`geometry::layer_quad`, per WASM) – dieselbe Rechnung wie im Export.
 */

const SHADER = /* wgsl */ `
struct Layer { opacity: f32 };
@group(0) @binding(0) var samp: sampler;
@group(0) @binding(1) var tex: texture_external;
@group(0) @binding(2) var<uniform> layer: Layer;

struct VsOut { @builtin(position) pos: vec4f, @location(0) uv: vec2f };

@vertex fn vs(@location(0) pos: vec2f, @location(1) uv: vec2f) -> VsOut {
  var o: VsOut;
  o.pos = vec4f(pos, 0.0, 1.0);
  o.uv = uv;
  return o;
}

@fragment fn fs(i: VsOut) -> @location(0) vec4f {
  let c = textureSampleBaseClampToEdge(tex, samp, i.uv);
  return vec4f(c.rgb, c.a * layer.opacity);
}
`;

export interface LayerFrame {
  layer: VideoLayer;
  frame: VideoFrame;
  /** Quelle ist schon gedreht (Proxy) → Metadaten-Rotation nicht noch einmal anwenden. */
  preRotated: boolean;
}

export class Compositor {
  private constructor(
    private readonly core: Core,
    private readonly device: GPUDevice,
    private readonly context: GPUCanvasContext,
    private readonly format: GPUTextureFormat,
    private readonly pipeline: GPURenderPipeline,
    private readonly sampler: GPUSampler,
  ) {
    // WebGPU meldet Validierungsfehler sonst nur still an das Gerät.
    device.addEventListener("uncapturederror", (e) =>
      console.error("WebGPU-Fehler", (e as GPUUncapturedErrorEvent).error.message),
    );
  }

  private vertexBuffers: GPUBuffer[] = [];
  private uniformBuffers: GPUBuffer[] = [];

  static async create(canvas: HTMLCanvasElement, core: Core): Promise<Compositor> {
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
    if (!adapter) throw new Error("Keine WebGPU-Grafikkarte verfügbar");
    const device = await adapter.requestDevice();
    const context = canvas.getContext("webgpu");
    if (!context) throw new Error("WebGPU-Canvas nicht verfügbar");
    const format = navigator.gpu.getPreferredCanvasFormat();
    context.configure({ device, format, alphaMode: "opaque" });
    const module = device.createShaderModule({ code: SHADER });
    const pipeline = device.createRenderPipeline({
      layout: "auto",
      vertex: {
        module,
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
        module,
        entryPoint: "fs",
        targets: [
          {
            format,
            blend: {
              color: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha" },
              alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha" },
            },
          },
        ],
      },
      primitive: { topology: "triangle-strip" },
    });
    const sampler = device.createSampler({ magFilter: "linear", minFilter: "linear" });
    return new Compositor(core, device, context, format, pipeline, sampler);
  }

  /** Zeichnet ein Bild. `background` linear RGBA 0..1; Ebenen von unten nach oben. */
  render(seqWidth: number, seqHeight: number, background: number[], layers: LayerFrame[]): void {
    const { device } = this;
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
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: this.context.getCurrentTexture().createView(),
          clearValue: { r: background[0], g: background[1], b: background[2], a: 1 },
          loadOp: "clear",
          storeOp: "store",
        },
      ],
    });
    pass.setPipeline(this.pipeline);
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
      const bindGroup = device.createBindGroup({
        layout: this.pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: this.sampler },
          { binding: 1, resource: device.importExternalTexture({ source: frame }) },
          { binding: 2, resource: { buffer: this.uniformBuffers[i] } },
        ],
      });
      pass.setBindGroup(0, bindGroup);
      pass.setVertexBuffer(0, this.vertexBuffers[i]);
      pass.draw(4);
    });
    pass.end();
    device.queue.submit([encoder.finish()]);
  }

  destroy(): void {
    for (const b of [...this.vertexBuffers, ...this.uniformBuffers]) b.destroy();
    if (this.context.getConfiguration()?.device === this.device) this.context.unconfigure();
    this.device.destroy();
  }
}
