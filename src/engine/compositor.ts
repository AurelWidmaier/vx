import type { VideoLayer } from "@vx/shared-types";

/**
 * WebGPU-Compositor der Vorschau: legt Video-Ebenen (unten → oben) übereinander.
 *
 * Geometrie in Sequenz-Pixeln mit Ursprung in der Bildmitte (y nach unten):
 * 1. Quelle um ihre Metadaten-Rotation drehen (Handy hochkant),
 * 2. ins Sequenzformat einpassen („contain“) – das ist Skalierung 1,
 * 3. Clip-Transform: Skalierung, Drehung (im Uhrzeigersinn), Position.
 * Der Export (wgpu) muss dieselbe Rechnung verwenden; die Formeln stehen deshalb hier zentral.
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
}

/** Eckpunkte (NDC) und Texturkoordinaten eines Layers – reine Mathematik, testbar. */
export function layerQuad(
  layer: VideoLayer,
  sourceWidth: number,
  sourceHeight: number,
  seqWidth: number,
  seqHeight: number,
): Float32Array {
  const quarter = layer.sourceRotation === 90 || layer.sourceRotation === 270;
  const w0 = quarter ? sourceHeight : sourceWidth;
  const h0 = quarter ? sourceWidth : sourceHeight;
  const fit = Math.min(seqWidth / w0, seqHeight / h0);
  const hw = (w0 * fit * layer.transform.scale) / 2;
  const hh = (h0 * fit * layer.transform.scale) / 2;
  const a = (layer.transform.rotation * Math.PI) / 180;
  const [cos, sin] = [Math.cos(a), Math.sin(a)];
  const [px, py] = layer.transform.position;

  // Ecken in Anzeige-Reihenfolge für einen Triangle-Strip: oben links, unten links, oben rechts, unten rechts.
  const corners: [number, number, number, number][] = [
    [-hw, -hh, 0, 0],
    [-hw, hh, 0, 1],
    [hw, -hh, 1, 0],
    [hw, hh, 1, 1],
  ];
  const out = new Float32Array(16);
  corners.forEach(([x, y, u, v], i) => {
    // Drehung im Uhrzeigersinn bei y nach unten.
    const rx = x * cos - y * sin + px;
    const ry = x * sin + y * cos + py;
    // Anzeige-UV auf die Quell-UV zurückdrehen (Quelle wurde für die Anzeige gedreht).
    const [su, sv] =
      layer.sourceRotation === 90
        ? [v, 1 - u]
        : layer.sourceRotation === 180
          ? [1 - u, 1 - v]
          : layer.sourceRotation === 270
            ? [1 - v, u]
            : [u, v];
    out.set([rx / (seqWidth / 2), -ry / (seqHeight / 2), su, sv], i * 4);
  });
  return out;
}

export class Compositor {
  private constructor(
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

  static async create(canvas: HTMLCanvasElement): Promise<Compositor> {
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
    return new Compositor(device, context, format, pipeline, sampler);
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
    layers.forEach(({ layer, frame }, i) => {
      const quad = layerQuad(layer, frame.displayWidth, frame.displayHeight, seqWidth, seqHeight);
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
