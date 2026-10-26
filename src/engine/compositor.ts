import type { AdjustmentLayer, TransitionLayer, VideoLayer } from "@vx/shared-types";
import commonWgsl from "../../shaders/common.wgsl?raw";
import composeWgsl from "../../shaders/compose.wgsl?raw";
import effectWgsl from "../../shaders/effect.wgsl?raw";
import frameWgsl from "../../shaders/frame.wgsl?raw";
import blendWgsl from "../../shaders/input_blend.wgsl?raw";
import coverageWgsl from "../../shaders/coverage.wgsl?raw";
import inputWgsl from "../../shaders/input.wgsl?raw";
import transitionVsWgsl from "../../shaders/transition_vs.wgsl?raw";
import type { Core } from "./core";
import { effectPasses, effectShader } from "./effects";
import { lutData, type LutData } from "./luts";
import { GRADING_EFFECTS, queueSample, ScopeRenderer, type ScopeJob } from "./scopes";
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

/**
 * Vorspann: Proxy eines Videos mit Alphakanal (`vx_media::proxy`, doppelt hoch): Farbe in der
 * oberen Hälfte, Alphakanal als Grau in der unteren – WebCodecs decodiert keinen Alphakanal.
 */
const STACKED_PRELUDE = /* wgsl */ `
@group(0) @binding(0) var src: texture_external;
fn source_texel(p: vec2u) -> vec4f {
  let half = textureDimensions(src).y / 2u;
  let c = textureLoad(src, p);
  return vec4f(c.rgb, textureLoad(src, vec2u(p.x, p.y + half)).r);
}
`;

/** Vorspann: Rasterbild (Text) aus einer RGBA-8-Textur, byte-genau wie im Export. */
const IMAGE_PRELUDE = /* wgsl */ `
@group(0) @binding(0) var src: texture_2d<f32>;
fn source_texel(p: vec2u) -> vec4f { return textureLoad(src, p, 0); }
`;

/**
 * Rasterbild (Text aus vx-text): RGBA 8 bit mit geradem Alpha. Wird NICHT als VideoFrame
 * übergeben – der Browser behandelt Alpha und Farbe von VideoFrames anders als der Export.
 */
export interface RasterImage {
  readonly displayWidth: number;
  readonly displayHeight: number;
  readonly rgba: Uint8Array;
  /**
   * Motion Graphics: nur dieser Ausschnitt (u0, v0, u1, v1 als Anteile der Fläche in Sequenzgröße)
   * liegt als Bild vor – Platz wie die volle Fläche (`composeGeometryRegion`).
   */
  readonly region?: readonly [number, number, number, number];
  /**
   * Motion Graphics mit Glas-Flächen (`.backdrop(r)`): Maske im selben Ausschnitt (RGBA, Deckung im
   * Alpha) und Radius in Pixeln der Sequenz – das Bild darunter wird dort weichgezeichnet.
   */
  readonly backdrop?: { readonly rgba: Uint8Array; readonly radius: number };
  close(): void;
}

/** Vorspann: Ausgabe in den Canvas (8 bit). */
const OUTPUT_PRELUDE = /* wgsl */ `
@group(0) @binding(0) var frame_tex: texture_2d<f32>;
@fragment fn fs_output(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  return output_color_8bit(textureLoad(frame_tex, vec2u(pos.xy), 0), floor(pos.xy));
}
`;

/**
 * Messung (Pipetten, Auto): Ausschnitt bzw. verkleinertes Bild eines Ebenen-Zwischenbilds, linear in
 * Float32. Abgetastet wird mit dem bilinearen Sampler; beim Verkleinern 4 Abtastungen je Bildpunkt.
 */
const PROBE_WGSL = /* wgsl */ `
@group(0) @binding(0) var samp: sampler;
@group(0) @binding(1) var img: texture_2d<f32>;
// [0] = Ursprung (u, v) und Größe (u, v) des Ausschnitts, [1].xy = Ausgabegröße in Bildpunkten
@group(0) @binding(2) var<uniform> box: array<vec4f, 2>;
@fragment fn fs_probe(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let out = box[1].xy;
  var c = vec4f(0.0);
  for (var i = 0; i < 4; i++) {
    let o = vec2f(f32(i % 2), f32(i / 2)) * 0.5 - 0.25;
    c += textureSampleLevel(img, samp, box[0].xy + (pos.xy + o) / out * box[0].zw, 0.0);
  }
  return c * 0.25;
}
`;

/** Was gemessen wird: das Bild einer Ebene unmittelbar vor einer Effekt-Instanz. */
export interface ProbeRequest {
  clipId: string;
  /** Instanzen, die in der Kette VOR der gemessenen liegen (alle übrigen und Masken: danach). */
  before: readonly string[];
  /** Ausschnitt um diesen Punkt (Anteile der Ebene in Anzeigerichtung), Radius in Quellpixeln. */
  at?: readonly [number, number];
  radius?: number;
  /** Ohne `at`: ganzes Bild, längere Seite höchstens so groß. */
  maxSize?: number;
}

export interface ProbeResult {
  width: number;
  height: number;
  /** RGBA, linear (Rec.709). */
  data: Float32Array;
}

/** Zusätze eines Bildes: Scopes, Pixel-Sampler, Bild ohne Farbkorrektur. */
export interface RenderOptions {
  /** Scopes zählen und zeichnen (fertiges Bild) und Messanfragen bedienen. */
  scopes?: ScopeJob;
  /** Farbkorrektur auslassen (`GRADING_EFFECTS`) – Scopes „vorher“. */
  bypassColor?: boolean;
  /** Nur für Scopes/Sampler: nichts in den Canvas, Pipetten-Messungen bleiben offen. */
  scopesOnly?: boolean;
  /** Pixel-Sampler: diesen Punkt (Anteile des Bildes) auslesen. */
  sample?: { u: number; v: number };
}

/** Arbeitsformat aller Zwischenbilder. */
const WORK_FORMAT: GPUTextureFormat = "rgba16float";
/** Werte je Effekt im Shader (`array<vec4f, 256>`, wie `vx_core::effects::MAX_UNIFORMS`). */
const MAX_UNIFORMS = 1024;

export interface LayerFrame {
  layer: VideoLayer;
  frame: VideoFrame | RasterImage;
  /** „Mischen“: nächstes Quellbild, Anteil aus `layer.blend`. */
  next?: VideoFrame;
  /** Quelle ist schon gedreht (Proxy) → Metadaten-Rotation nicht noch einmal anwenden. */
  preRotated: boolean;
  /** Proxy mit Alphakanal: Farbe oben, Alpha unten – die Ebene ist halb so hoch wie das Bild. */
  alphaStacked?: boolean;
}

/** Größe der Ebene (bei Alpha-Proxys nur die obere Hälfte). */
function layerSize({ frame, alphaStacked }: LayerFrame): [number, number] {
  const h = frame.displayHeight;
  return [frame.displayWidth, alphaStacked ? Math.floor(h / 2) : h];
}

interface Pipelines {
  input: GPURenderPipeline;
  inputImage: GPURenderPipeline;
  inputStacked: GPURenderPipeline;
  compose: GPURenderPipeline;
  output: GPURenderPipeline;
  /** Anpassungsclips: zusammengesetztes Bild zurück in den linearen Raum. */
  frameToLinear: GPURenderPipeline;
  /** Anpassungsclip nur auf Medien (`shaders/coverage.wgsl`). */
  coverage: GPURenderPipeline;
  /** Dasselbe nur innerhalb einer Maske (Hintergrund-Unschärfe unter Glas-Flächen). */
  coverageMasked: GPURenderPipeline;
  blend: GPURenderPipeline;
  /** Messung eines Zwischenbilds (`PROBE_WGSL`). */
  probe: GPURenderPipeline;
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
    this.lost = device.lost;
    // WebGPU meldet Validierungsfehler sonst nur still an das Gerät.
    device.addEventListener("uncapturederror", (e) =>
      console.error("WebGPU-Fehler", (e as GPUUncapturedErrorEvent).error.message),
    );
  }

  /** Erfüllt sich, wenn das Gerät verloren geht (Treiber-Neustart, GPU-Hänger) oder `destroy()`. */
  readonly lost: Promise<GPUDeviceLostInfo>;

  private vertexBuffers: GPUBuffer[] = [];
  private uniformBuffers: GPUBuffer[] = [];
  /** Ebenen-Zwischenbilder (linear) je Ebenen-Platz, wiederverwendet solange die Größe passt. */
  private layerTextures: GPUTexture[] = [];
  /** Je Ebene zwei weitere Zwischenbilder für Effekt-Pässe (Ping-Pong neben dem Eingang). */
  private effectTextures: GPUTexture[][] = [];
  /** Je Ebene die beiden Eingangsbilder beim Mischen. */
  private blendTextures: GPUTexture[][] = [];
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
      inputImage: fullscreen(commonWgsl + IMAGE_PRELUDE + inputWgsl, "fs_input", {
        format: WORK_FORMAT,
      }),
      inputStacked: fullscreen(commonWgsl + STACKED_PRELUDE + inputWgsl, "fs_input", {
        format: WORK_FORMAT,
      }),
      compose: device.createRenderPipeline({
        layout: "auto",
        vertex: {
          module: composeModule,
          entryPoint: "vs",
          buffers: [
            {
              // [x, y, u, v, lx, ly, 0, 0] – `geometry::compose_geometry`
              arrayStride: 32,
              attributes: [
                { shaderLocation: 0, offset: 0, format: "float32x2" },
                { shaderLocation: 1, offset: 8, format: "float32x2" },
                { shaderLocation: 2, offset: 16, format: "float32x2" },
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
      coverage: fullscreen(commonWgsl + coverageWgsl, "fs_coverage", { format: WORK_FORMAT }),
      coverageMasked: fullscreen(commonWgsl + coverageWgsl, "fs_coverage_masked", {
        format: WORK_FORMAT,
      }),
      frameToLinear: fullscreen(commonWgsl + frameWgsl, "fs_frame_to_linear", {
        format: WORK_FORMAT,
      }),
      blend: fullscreen(commonWgsl + blendWgsl, "fs_blend", { format: WORK_FORMAT }),
      probe: fullscreen(commonWgsl + PROBE_WGSL, "fs_probe", { format: "rgba32float" }),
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
      // Kopieren: gemerktes Zwischenbild der Effekt-Kette (Masken der Farbkorrektur)
      usage:
        GPUTextureUsage.RENDER_ATTACHMENT |
        GPUTextureUsage.TEXTURE_BINDING |
        GPUTextureUsage.COPY_SRC |
        GPUTextureUsage.COPY_DST,
    });
  }

  private probeRequest: {
    req: ProbeRequest;
    resolve(result: ProbeResult | null): void;
  } | null = null;
  private probeCapture: {
    buffer: GPUBuffer;
    width: number;
    height: number;
    bytesPerRow: number;
    texture: GPUTexture;
    resolve(result: ProbeResult | null): void;
  } | null = null;

  /** Misst beim nächsten `render` (siehe `ProbeRequest`); `null`, wenn die Ebene nicht im Bild ist. */
  probe(req: ProbeRequest): Promise<ProbeResult | null> {
    this.probeRequest?.resolve(null);
    return new Promise((resolve) => {
      this.probeRequest = { req, resolve };
    });
  }

  /** Nimmt `texture` (Zwischenbild der Ebene) auf, solange eine Messung aussteht. */
  private capture(
    encoder: GPUCommandEncoder,
    texture: GPUTexture,
    rotation: number,
    buffers: GPUBuffer[],
  ): void {
    const pending = this.probeRequest;
    if (!pending) return;
    this.probeRequest = null;
    const { req } = pending;
    const { device } = this;
    const tw = texture.width;
    const th = texture.height;
    let origin: [number, number] = [0, 0];
    let size: [number, number] = [1, 1];
    let w: number;
    let h: number;
    if (req.at) {
      // Anzeigerichtung → Quelle: die Ebene liegt hier ungedreht vor (gedreht wird beim
      // Zusammensetzen), `rotation` im Uhrzeigersinn.
      const [u, v] = req.at;
      const r = ((Math.round(rotation / 90) % 4) + 4) % 4;
      const [su, sv] = (
        [
          [u, v],
          [v, 1 - u],
          [1 - u, 1 - v],
          [1 - v, u],
        ] as const
      )[r];
      const radius = Math.max(0, Math.round(req.radius ?? 0));
      w = h = 2 * radius + 1;
      const cx = Math.min(tw - 1, Math.max(0, Math.floor(su * tw)));
      const cy = Math.min(th - 1, Math.max(0, Math.floor(sv * th)));
      origin = [(cx - radius) / tw, (cy - radius) / th];
      size = [w / tw, h / th];
    } else {
      const k = Math.min(1, (req.maxSize ?? 256) / Math.max(tw, th));
      w = Math.max(1, Math.round(tw * k));
      h = Math.max(1, Math.round(th * k));
    }
    const target = device.createTexture({
      size: [w, h],
      format: "rgba32float",
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
    });
    const box = device.createBuffer({
      size: 32,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    device.queue.writeBuffer(box, 0, new Float32Array([...origin, ...size, w, h, 0, 0]));
    buffers.push(box);
    const pass = encoder.beginRenderPass({
      colorAttachments: [{ view: target.createView(), loadOp: "clear", storeOp: "store" }],
    });
    pass.setPipeline(this.pipelines.probe);
    pass.setBindGroup(
      0,
      device.createBindGroup({
        layout: this.pipelines.probe.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: this.sampler },
          { binding: 1, resource: texture.createView() },
          { binding: 2, resource: { buffer: box } },
        ],
      }),
    );
    pass.draw(3);
    pass.end();
    const bytesPerRow = Math.ceil((w * 16) / 256) * 256;
    const buffer = device.createBuffer({
      size: bytesPerRow * h,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
    encoder.copyTextureToBuffer({ texture: target }, { buffer, bytesPerRow }, [w, h]);
    this.probeCapture = {
      buffer,
      width: w,
      height: h,
      bytesPerRow,
      texture: target,
      resolve: pending.resolve,
    };
  }

  /** Nach dem Absenden: Messwerte lesen bzw. eine nicht erfüllte Messung beenden. */
  private finishProbe(): void {
    const cap = this.probeCapture;
    this.probeCapture = null;
    if (!cap) {
      this.probeRequest?.resolve(null);
      this.probeRequest = null;
      return;
    }
    cap.buffer.mapAsync(GPUMapMode.READ).then(
      () => {
        const raw = new Float32Array(cap.buffer.getMappedRange());
        const stride = cap.bytesPerRow / 4;
        const data = new Float32Array(cap.width * cap.height * 4);
        for (let y = 0; y < cap.height; y++) {
          data.set(raw.subarray(y * stride, y * stride + cap.width * 4), y * cap.width * 4);
        }
        cap.buffer.unmap();
        cap.buffer.destroy();
        cap.texture.destroy();
        cap.resolve({ width: cap.width, height: cap.height, data });
      },
      () => cap.resolve(null),
    );
  }

  /** Gemerkte Zwischenbilder der Effekt-Ketten (`LayerEffect.snapshot`), je Ebenen-Platz. */
  private readonly snapshots = new Map<string, GPUTexture>();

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

  /** Effekt-Kette einer Ebene (linear, volle Quellgröße): drei Zwischenbilder je Ebenen-Platz. */
  private runEffects(
    encoder: GPUCommandEncoder,
    index: number,
    layer: VideoLayer,
    width: number,
    height: number,
    rotation: number,
    buffers: GPUBuffer[],
  ): GPUTexture {
    const pair = this.effectTextures[index] ?? [];
    const pool: GPUTexture[] = [
      this.layerTextures[index],
      this.texture(pair[0], width, height),
      this.texture(pair[1], width, height),
    ];
    this.effectTextures[index] = [pool[1], pool[2]];
    return this.runEffectChain(
      encoder,
      `layer-${index}`,
      layer.effects,
      pool,
      width,
      height,
      layer.sourceTime / FLICKS_PER_SECOND,
      rotation,
      buffers,
      layer.clipId,
    );
  }

  /**
   * Effekte nacheinander auf `pool[0]`. Drei Bilder reichen: der Eingang eines Effekts bleibt
   * stehen, die Pässe schreiben abwechselnd in die beiden anderen. `rotation`: Drehung des Inhalts
   * bis zur Anzeigerichtung (Grad im Uhrzeigersinn, `info.w`) – Masken liegen in Anzeigerichtung.
   * `snapshot: "save"` kopiert den Eingang eines Effekts in ein eigenes Bild (die drei rotieren),
   * `"use"` bindet es als `orig` – wie im Export (`run_chain`).
   */
  private runEffectChain(
    encoder: GPUCommandEncoder,
    slot: string,
    effects: VideoLayer["effects"],
    pool: GPUTexture[],
    width: number,
    height: number,
    seconds: number,
    rotation: number,
    buffers: GPUBuffer[],
    clipId?: string,
  ): GPUTexture {
    let input = pool[0];
    let saved: GPUTexture | null = null;
    const { device } = this;
    const probe =
      !this.pass.scopesOnly && clipId !== undefined && this.probeRequest?.req.clipId === clipId;
    const before = new Set(probe ? this.probeRequest?.req.before : []);
    for (const effect of effects) {
      if (probe && !(effect.instance !== undefined && before.has(effect.instance))) {
        this.capture(encoder, input, rotation, buffers);
      }
      if (
        this.pass.bypassColor &&
        (GRADING_EFFECTS.has(effect.effectId) || effect.snapshot === "use")
      ) {
        continue;
      }
      if (effect.snapshot === "save") {
        saved = this.texture(this.snapshots.get(slot), width, height);
        this.snapshots.set(slot, saved);
        encoder.copyTextureToTexture({ texture: input }, { texture: saved }, [width, height]);
      }
      const orig = effect.snapshot === "use" && saved ? saved : input;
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
      device.queue.writeBuffer(info, 0, new Float32Array([width, height, seconds, rotation]));
      buffers.push(fx, info);
      // Effekt mit Datei (LUT): solange sie lädt oder fehlt, bleibt das Bild unverändert.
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
              { binding: 2, resource: orig.createView() },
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
    if (probe) this.capture(encoder, input, rotation, buffers);
    return input;
  }

  /** Zwischenbilder der Anpassungsclips (Bildgröße), wiederverwendet. */
  private adjustTextures: GPUTexture[] = [];
  /** Glas-Masken je Ebene: Eingang (Ebenengröße) und Maske (Bildgröße), wiederverwendet. */
  private maskTextures: [GPUTexture, GPUTexture][] = [];
  private fullQuad: GPUBuffer | null = null;

  /**
   * Anpassungsclip bzw. Hintergrund-Unschärfe (`mask`): Bild → linear, Effekte darauf, Ergebnis mit
   * Deckkraft wieder darüber – nur wo Medien liegen und (falls `mask`) nur innerhalb der Maske.
   */
  private applyAdjustment(
    encoder: GPUCommandEncoder,
    adj: Pick<AdjustmentLayer, "effects" | "time" | "opacity">,
    frame: GPUTexture,
    buffers: GPUBuffer[],
    mask?: GPUTexture,
  ): void {
    const { device, pipelines } = this;
    const { width, height } = frame;
    for (let k = 0; k < 5; k++)
      this.adjustTextures[k] = this.texture(this.adjustTextures[k], width, height);
    const base = this.adjustTextures[0];
    // Bild davor (linear, Alpha = Deckung durch Medien) bleibt für den Deckungs-Pass stehen.
    const before = this.adjustTextures[3];
    const toLinear = encoder.beginRenderPass({
      colorAttachments: [{ view: before.createView(), loadOp: "clear", storeOp: "store" }],
    });
    toLinear.setPipeline(pipelines.frameToLinear);
    toLinear.setBindGroup(
      0,
      device.createBindGroup({
        layout: pipelines.frameToLinear.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: frame.createView() }],
      }),
    );
    toLinear.draw(3);
    toLinear.end();
    encoder.copyTextureToTexture({ texture: before }, { texture: base }, [width, height]);
    const result = this.runEffectChain(
      encoder,
      "adjustment",
      adj.effects,
      [base, this.adjustTextures[1], this.adjustTextures[2]],
      width,
      height,
      adj.time / FLICKS_PER_SECOND,
      0,
      buffers,
    );
    // Nur wo darunter Medien liegen: Farbe der Kette, Deckung von davor (wie im Export).
    const covered = this.adjustTextures[4];
    const pass = encoder.beginRenderPass({
      colorAttachments: [{ view: covered.createView(), loadOp: "clear", storeOp: "store" }],
    });
    const coverage = mask ? pipelines.coverageMasked : pipelines.coverage;
    pass.setPipeline(coverage);
    pass.setBindGroup(
      0,
      device.createBindGroup({
        layout: coverage.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: result.createView() },
          { binding: 1, resource: before.createView() },
          ...(mask ? [{ binding: 2, resource: mask.createView() }] : []),
        ],
      }),
    );
    pass.draw(3);
    pass.end();
    this.drawFullFrame(encoder, covered, frame, adj.opacity, buffers);
  }

  /** Lineares Vollbild mit Deckkraft über `frame` (Ecken wie `layer_quad`), wie im Export. */
  private drawFullFrame(
    encoder: GPUCommandEncoder,
    source: GPUTexture,
    frame: GPUTexture,
    opacity: number,
    buffers: GPUBuffer[],
  ): void {
    const { device, pipelines } = this;
    this.fullQuad ??= (() => {
      const b = device.createBuffer({
        size: 128,
        usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
      });
      // Ecken wie `layer_quad`, im Eckformat von `compose_geometry` (ohne Stil).
      device.queue.writeBuffer(
        b,
        0,
        new Float32Array([
          ...[-1, 1, 0, 0, 0, 0, 0, 0],
          ...[-1, -1, 0, 1, 0, 0, 0, 0],
          ...[1, 1, 1, 0, 0, 0, 0, 0],
          ...[1, -1, 1, 1, 0, 0, 0, 0],
        ]),
      );
      return b;
    })();
    const uniform = device.createBuffer({
      size: COMPOSE_UNIFORM * 4,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    const values = new Float32Array(COMPOSE_UNIFORM);
    values[0] = opacity;
    device.queue.writeBuffer(uniform, 0, values);
    buffers.push(uniform);
    const pass = encoder.beginRenderPass({
      colorAttachments: [{ view: frame.createView(), loadOp: "load", storeOp: "store" }],
    });
    pass.setPipeline(pipelines.compose);
    pass.setBindGroup(
      0,
      device.createBindGroup({
        layout: pipelines.compose.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: this.sampler },
          { binding: 1, resource: source.createView() },
          { binding: 2, resource: { buffer: uniform } },
        ],
      }),
    );
    pass.setVertexBuffer(0, this.fullQuad);
    pass.draw(4);
    pass.end();
  }

  /** Pipelines der Übergänge (gl-transitions): eigene Vertex-Stufe + fertiger Fragment-Shader. */
  private readonly transitionPipelines = new Map<string, GPURenderPipeline | null>();
  private transitionVs: GPUShaderModule | null = null;
  /** Zwischenbilder eines Übergangs (Bildgröße): Seite A, Seite B, Ergebnis, Ergebnis linear. */
  private transitionTextures: GPUTexture[] = [];

  private transitionPipeline(effectId: string): GPURenderPipeline | null {
    const cached = this.transitionPipelines.get(effectId);
    if (cached !== undefined) return cached;
    const source = effectShader(effectId);
    let p: GPURenderPipeline | null = null;
    if (source) {
      this.transitionVs ??= this.device.createShaderModule({ code: transitionVsWgsl });
      p = this.device.createRenderPipeline({
        layout: "auto",
        vertex: { module: this.transitionVs, entryPoint: "vs_transition" },
        fragment: {
          module: this.device.createShaderModule({ code: source }),
          entryPoint: "main",
          targets: [{ format: WORK_FORMAT }],
        },
        primitive: { topology: "triangle-list" },
      });
    }
    this.transitionPipelines.set(effectId, p);
    return p;
  }

  /**
   * Übergang wie im Export (`draw_transition`): beide Ebenen je als Vollbild (transparent drumherum),
   * Übergangs-Shader, Ergebnis zurück nach linear und über das Bild.
   */
  private drawTransition(
    encoder: GPUCommandEncoder,
    frame: GPUTexture,
    from: { bind: GPUBindGroup; vertices: GPUBuffer },
    to: { bind: GPUBindGroup; vertices: GPUBuffer },
    tr: TransitionLayer,
    buffers: GPUBuffer[],
  ): void {
    const { device, pipelines } = this;
    const { width, height } = frame;
    for (let k = 0; k < 4; k++)
      this.transitionTextures[k] = this.texture(this.transitionTextures[k], width, height);
    const [sideA, sideB, out, linear] = this.transitionTextures;
    const side = (item: { bind: GPUBindGroup; vertices: GPUBuffer }, tex: GPUTexture) => {
      const pass = encoder.beginRenderPass({
        colorAttachments: [
          { view: tex.createView(), clearValue: [0, 0, 0, 0], loadOp: "clear", storeOp: "store" },
        ],
      });
      pass.setPipeline(pipelines.compose);
      pass.setBindGroup(0, item.bind);
      pass.setVertexBuffer(0, item.vertices);
      pass.draw(4);
      pass.end();
    };
    side(from, sideA);
    side(to, sideB);
    const pipeline = this.transitionPipeline(tr.effectId);
    if (!pipeline) {
      // Unbekannter Übergang: harter Schnitt in der Mitte
      side(tr.progress < 0.5 ? from : to, out);
    } else {
      const words = new Uint32Array(Math.max(4, Math.ceil(tr.uniforms.length / 4) * 4));
      words.set(tr.uniforms);
      const uniforms = device.createBuffer({
        size: words.byteLength,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
      device.queue.writeBuffer(uniforms, 0, words);
      buffers.push(uniforms);
      const pass = encoder.beginRenderPass({
        colorAttachments: [
          { view: out.createView(), clearValue: [0, 0, 0, 0], loadOp: "clear", storeOp: "store" },
        ],
      });
      pass.setPipeline(pipeline);
      pass.setBindGroup(
        0,
        device.createBindGroup({
          layout: pipeline.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: { buffer: uniforms } },
            { binding: 1, resource: this.sampler },
            { binding: 2, resource: sideA.createView() },
            { binding: 3, resource: sideB.createView() },
          ],
        }),
      );
      pass.draw(3);
      pass.end();
    }
    const toLinear = encoder.beginRenderPass({
      colorAttachments: [{ view: linear.createView(), loadOp: "clear", storeOp: "store" }],
    });
    toLinear.setPipeline(pipelines.frameToLinear);
    toLinear.setBindGroup(
      0,
      device.createBindGroup({
        layout: pipelines.frameToLinear.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: out.createView() }],
      }),
    );
    toLinear.draw(3);
    toLinear.end();
    this.drawFullFrame(encoder, linear, frame, 1, buffers);
  }

  /** Optionen des gerade laufenden `render` (Effekt-Kette und Messungen lesen sie). */
  private pass: RenderOptions = {};
  private scopes: ScopeRenderer | null = null;

  /** Zeichnet ein Bild. `background` RGBA 0..1 (codiert); Ebenen von unten nach oben. */
  render(
    seqWidth: number,
    seqHeight: number,
    background: number[],
    layers: LayerFrame[],
    adjustments: AdjustmentLayer[] = [],
    transitions: TransitionLayer[] = [],
    options: RenderOptions = {},
  ): void {
    this.pass = options;
    try {
      this.renderFrame(seqWidth, seqHeight, background, layers, adjustments, transitions);
    } finally {
      this.pass = {};
    }
  }

  private renderFrame(
    seqWidth: number,
    seqHeight: number,
    background: number[],
    layers: LayerFrame[],
    adjustments: AdjustmentLayer[],
    transitions: TransitionLayer[],
  ): void {
    const { device, pipelines } = this;
    const options = this.pass;
    // Das Canvas kann zwischenzeitlich von einer anderen Engine konfiguriert worden sein
    // (z. B. doppeltes Mounten im React-Dev-Modus) → vor dem Zeichnen wieder übernehmen.
    if (this.context.getConfiguration()?.device !== device) {
      this.context.configure({ device, format: this.format, alphaMode: "opaque" });
    }
    while (this.vertexBuffers.length < layers.length) {
      this.vertexBuffers.push(
        device.createBuffer({
          size: COMPOSE_VERTICES * 4,
          usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
        }),
      );
      this.uniformBuffers.push(
        device.createBuffer({
          size: COMPOSE_UNIFORM * 4,
          usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
        }),
      );
    }
    const { canvas } = this.context;
    this.frameTexture = this.texture(this.frameTexture, canvas.width, canvas.height);
    const encoder = device.createCommandEncoder();

    // 1. Eingang je Ebene: Quelle 1:1 → linear (Float16), dann ihre Effekte.
    const buffers: GPUBuffer[] = [];
    const results: GPUTexture[] = [];
    const inputPass = (frame: VideoFrame | RasterImage, tex: GPUTexture, stacked = false) => {
      const pass = encoder.beginRenderPass({
        colorAttachments: [{ view: tex.createView(), loadOp: "clear", storeOp: "store" }],
      });
      if ("rgba" in frame) {
        // Rasterbild: als RGBA-8-Textur hochladen (wie der Export), nicht als VideoFrame.
        const image = device.createTexture({
          size: [frame.displayWidth, frame.displayHeight],
          format: "rgba8unorm",
          usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
        });
        device.queue.writeTexture(
          { texture: image },
          frame.rgba,
          { bytesPerRow: frame.displayWidth * 4 },
          [frame.displayWidth, frame.displayHeight],
        );
        uploads.push(image);
        pass.setPipeline(pipelines.inputImage);
        pass.setBindGroup(
          0,
          device.createBindGroup({
            layout: pipelines.inputImage.getBindGroupLayout(0),
            entries: [{ binding: 0, resource: image.createView() }],
          }),
        );
      } else {
        const pipeline = stacked ? pipelines.inputStacked : pipelines.input;
        pass.setPipeline(pipeline);
        pass.setBindGroup(
          0,
          device.createBindGroup({
            layout: pipeline.getBindGroupLayout(0),
            entries: [{ binding: 0, resource: device.importExternalTexture({ source: frame }) }],
          }),
        );
      }
      pass.draw(3);
      pass.end();
    };
    const uploads: GPUTexture[] = [];
    layers.forEach((lf, i) => {
      const { frame, next, layer, preRotated } = lf;
      const [w, h] = layerSize(lf);
      const stacked = lf.alphaStacked === true;
      const tex = this.texture(this.layerTextures[i], w, h);
      this.layerTextures[i] = tex;
      // Mischen (Zeitlupe): beide Bilder linear, gemischt in das Ebenenbild.
      if (
        next &&
        layer.blend &&
        next.displayWidth === frame.displayWidth &&
        next.displayHeight === frame.displayHeight
      ) {
        const pair = this.blendTextures[i] ?? [];
        const a = this.texture(pair[0], w, h);
        const b = this.texture(pair[1], w, h);
        this.blendTextures[i] = [a, b];
        inputPass(frame, a, stacked);
        inputPass(next, b, stacked);
        const weight = device.createBuffer({
          size: 16,
          usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
        });
        device.queue.writeBuffer(weight, 0, new Float32Array([layer.blend.weight, 0, 0, 0]));
        buffers.push(weight);
        const pass = encoder.beginRenderPass({
          colorAttachments: [{ view: tex.createView(), loadOp: "clear", storeOp: "store" }],
        });
        pass.setPipeline(pipelines.blend);
        pass.setBindGroup(
          0,
          device.createBindGroup({
            layout: pipelines.blend.getBindGroupLayout(0),
            entries: [
              { binding: 0, resource: a.createView() },
              { binding: 1, resource: b.createView() },
              { binding: 2, resource: { buffer: weight } },
            ],
          }),
        );
        pass.draw(3);
        pass.end();
      } else {
        inputPass(frame, tex, stacked);
      }
      const rotation = preRotated ? 0 : layer.sourceRotation;
      if (layer.effects.length > 0) {
        results[i] = this.runEffects(encoder, i, layer, w, h, rotation, buffers);
      } else {
        results[i] = tex;
        if (!options.scopesOnly && this.probeRequest?.req.clipId === layer.clipId) {
          this.capture(encoder, tex, rotation, buffers);
        }
      }
    });

    // 2. Zusammensetzen auf das Bild (Hintergrund, dann Ebenen) – abschnittsweise: an der Grenze
    //    eines Anpassungsclips wirkt dieser auf das bis dahin Zusammengesetzte (wie im Export).
    const frameTexture = this.frameTexture;
    const composeRun = (from: number, to: number, clear: boolean) => {
      const pass = encoder.beginRenderPass({
        colorAttachments: [
          {
            view: frameTexture.createView(),
            // Alpha 0: Alpha zählt die Deckung durch Medien (wie im Export).
            clearValue: { r: background[0], g: background[1], b: background[2], a: 0 },
            loadOp: clear ? "clear" : "load",
            storeOp: "store",
          },
        ],
      });
      pass.setPipeline(pipelines.compose);
      for (let i = from; i < to; i++) {
        pass.setBindGroup(0, layerBinds[i]);
        pass.setVertexBuffer(0, this.vertexBuffers[i]);
        pass.draw(4);
      }
      pass.end();
    };
    // Übergänge: abgehende Ebene → (kommende, Übergang), über die Clips zugeordnet (wie im Export).
    const indexOf = (clip: string) => layers.findIndex((l) => l.layer.clipId === clip);
    const pairs = new Map<number, [number, TransitionLayer]>();
    const incoming = new Set<number>();
    for (const tr of transitions) {
      const a = indexOf(tr.fromClip);
      const b = indexOf(tr.toClip);
      if (a < 0 || b < 0) continue;
      pairs.set(a, [b, tr]);
      incoming.add(b);
    }
    const composeRange = (from: number, to: number, clear: boolean) => {
      if (clear) composeRun(0, 0, true);
      let run = from;
      for (let i = from; i < to; i++) {
        if (!pairs.has(i) && !incoming.has(i)) continue;
        composeRun(run, i, false);
        const pair = pairs.get(i);
        if (pair) {
          const [b, tr] = pair;
          this.drawTransition(
            encoder,
            frameTexture,
            { bind: layerBinds[i], vertices: this.vertexBuffers[i] },
            { bind: layerBinds[b], vertices: this.vertexBuffers[b] },
            tr,
            buffers,
          );
        }
        run = i + 1;
      }
      composeRun(run, to, false);
    };
    const layerBinds: GPUBindGroup[] = [];
    layers.forEach((lf, i) => {
      const { layer, frame, preRotated } = lf;
      const [w, h] = layerSize(lf);
      const region = "region" in frame ? frame.region : undefined;
      // Ecken + Uniform (Deckkraft, Stil) aus vx-core – dieselbe Rechnung wie im Export.
      const geometry = region
        ? this.core.composeGeometryRegion(JSON.stringify(layer), seqWidth, seqHeight, ...region)
        : this.core.composeGeometry(JSON.stringify(layer), w, h, seqWidth, seqHeight, preRotated);
      device.queue.writeBuffer(this.vertexBuffers[i], 0, geometry.subarray(0, COMPOSE_VERTICES));
      device.queue.writeBuffer(this.uniformBuffers[i], 0, geometry.subarray(COMPOSE_VERTICES));
      layerBinds[i] = device.createBindGroup({
        layout: pipelines.compose.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: this.sampler },
          { binding: 1, resource: results[i].createView() },
          { binding: 2, resource: { buffer: this.uniformBuffers[i] } },
        ],
      });
    });
    // Glas-Flächen: Maske durch denselben Eingang und dieselbe Geometrie wie die Ebene (wie im
    // Export), auf eine leere Fläche in Bildgröße.
    const masks = new Map<number, { texture: GPUTexture; radius: number }>();
    layers.forEach((lf, i) => {
      const backdrop = "rgba" in lf.frame ? lf.frame.backdrop : undefined;
      if (!backdrop || !("rgba" in lf.frame)) return;
      const [w, h] = layerSize(lf);
      const input = this.texture(this.maskTextures[i]?.[0], w, h);
      const target = this.texture(
        this.maskTextures[i]?.[1],
        frameTexture.width,
        frameTexture.height,
      );
      this.maskTextures[i] = [input, target];
      inputPass({ ...lf.frame, rgba: backdrop.rgba }, input);
      const bind = device.createBindGroup({
        layout: pipelines.compose.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: this.sampler },
          { binding: 1, resource: input.createView() },
          { binding: 2, resource: { buffer: this.uniformBuffers[i] } },
        ],
      });
      const pass = encoder.beginRenderPass({
        colorAttachments: [{ view: target.createView(), loadOp: "clear", storeOp: "store" }],
      });
      pass.setPipeline(pipelines.compose);
      pass.setBindGroup(0, bind);
      pass.setVertexBuffer(0, this.vertexBuffers[i]);
      pass.draw(4);
      pass.end();
      masks.set(i, { texture: target, radius: backdrop.radius });
    });
    // Schritte zwischen den Ebenen: Anpassungsclips und Glas (vor der Ebene mit Maske), nach Lage
    // geordnet; bei gleicher Lage zuerst die Anpassungsclips (wie im Export).
    const steps = [
      ...adjustments.map((adj) => ({ at: Math.min(adj.below, layers.length), adj, glass: -1 })),
      ...[...masks.keys()].map((i) => ({ at: i, adj: null, glass: i })),
    ].sort((a, b) => a.at - b.at || (a.adj ? 0 : 1) - (b.adj ? 0 : 1));
    let drawn = 0;
    let clear = true;
    for (const step of steps) {
      composeRange(drawn, step.at, clear);
      clear = false;
      drawn = step.at;
      if (step.adj) {
        this.applyAdjustment(encoder, step.adj, frameTexture, buffers);
        continue;
      }
      const glass = masks.get(step.glass);
      if (!glass) continue;
      const effects = JSON.parse(
        this.core.backdropEffects(glass.radius, seqHeight),
      ) as AdjustmentLayer["effects"];
      this.applyAdjustment(
        encoder,
        { effects, time: 0, opacity: 1 },
        frameTexture,
        buffers,
        glass.texture,
      );
    }
    composeRange(drawn, layers.length, clear);

    // 3. Scopes und Sampler lesen das fertige (codierte) Bild.
    if (options.scopes) {
      this.scopes ??= new ScopeRenderer(device);
      this.scopes.run(encoder, frameTexture, options.scopes);
    }
    const sampled = options.sample
      ? queueSample(device, encoder, frameTexture, options.sample.u, options.sample.v)
      : null;

    // 4. Ausgabe in den Canvas.
    if (!options.scopesOnly) {
      const out = encoder.beginRenderPass({
        colorAttachments: [
          {
            view: this.context.getCurrentTexture().createView(),
            loadOp: "clear",
            storeOp: "store",
          },
        ],
      });
      out.setPipeline(pipelines.output);
      out.setBindGroup(
        0,
        device.createBindGroup({
          layout: pipelines.output.getBindGroupLayout(0),
          entries: [{ binding: 0, resource: frameTexture.createView() }],
        }),
      );
      out.draw(3);
      out.end();
    }
    device.queue.submit([encoder.finish()]);
    for (const b of buffers) b.destroy();
    for (const t of uploads) t.destroy();
    if (options.scopes) this.scopes?.finish();
    sampled?.();
    if (!options.scopesOnly) this.finishProbe();
  }

  destroy(): void {
    for (const b of [...this.vertexBuffers, ...this.uniformBuffers]) b.destroy();
    for (const t of [
      ...this.layerTextures,
      ...this.effectTextures.flat(),
      ...this.blendTextures.flat(),
      ...this.adjustTextures,
      ...this.maskTextures.flat(),
      ...this.transitionTextures,
      ...this.snapshots.values(),
    ])
      t.destroy();
    this.fullQuad?.destroy();
    this.frameTexture?.destroy();
    this.scopes?.destroy();
    if (this.context.getConfiguration()?.device === this.device) this.context.unconfigure();
    this.device.destroy();
  }
}

/** Werte je Ebene fürs Zusammensetzen: Ecken (4 × 8) und Uniform `Layer` (16). */
const COMPOSE_VERTICES = 32;
const COMPOSE_UNIFORM = 16;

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
