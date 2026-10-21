import type { VideoLayer } from "@vx/shared-types";
import { create } from "zustand";
import { Compositor } from "./compositor";
import { loadCore } from "./core";
import { LUT_PREVIEW_URL } from "./lut-thumbs";

/**
 * Vorschaubilder der Bildeffekte (Effekt-Browser): festes Motiv, gerendert mit derselben
 * Effekt-Laufzeit wie Player und Export – als Effekt-Clip über dem Bild (`adjustments`).
 * Ruhebild bei `STILL_TIME`; beim Überfahren eine kurze Bildfolge (Bewegungs-Effekte).
 */
const W = 192;
const H = 108;
/** Zeitpunkt des Ruhebilds (s): zeitabhängige Effekte zeigen hier schon etwas. */
const STILL_TIME = 0.37;
/** Bildfolge beim Überfahren: so viele Bilder im Abstand von 1/10 s. */
export const ANIMATION_FRAMES = 12;

interface ThumbState {
  /** Ruhebild je Effekt. */
  stills: Record<string, string>;
  /** Bildfolge je Effekt (beim ersten Überfahren gerendert). */
  frames: Record<string, string[]>;
}

export const useFxThumbs = create<ThumbState>()(() => ({ stills: {}, frames: {} }));

interface Renderer {
  compositor: Compositor;
  canvas: HTMLCanvasElement;
  frame: VideoFrame;
  core: Awaited<ReturnType<typeof loadCore>>;
}

let renderer: Promise<Renderer> | null = null;
let queue: Promise<void> = Promise.resolve();
const requested = new Set<string>();

function enqueue(key: string, job: () => Promise<void>): void {
  if (requested.has(key)) return;
  requested.add(key);
  queue = queue.then(job).catch((err: unknown) => console.warn(`Effekt-Vorschau ${key}`, err));
}

export function requestFxStill(effectId: string): void {
  enqueue(`${effectId}:still`, async () => {
    const [url] = await render(effectId, [STILL_TIME]);
    useFxThumbs.setState((s) => ({ stills: { ...s.stills, [effectId]: url } }));
  });
}

export function requestFxFrames(effectId: string): void {
  enqueue(`${effectId}:frames`, async () => {
    const times = Array.from({ length: ANIMATION_FRAMES }, (_, i) => i / 10);
    const urls = await render(effectId, times);
    useFxThumbs.setState((s) => ({ frames: { ...s.frames, [effectId]: urls } }));
  });
}

function setup(): Promise<Renderer> {
  renderer ??= (async () => {
    const core = await loadCore();
    const img = new Image();
    img.src = LUT_PREVIEW_URL;
    await img.decode();
    // 16:9 aus der Mitte
    const sw = Math.min(img.naturalWidth, (img.naturalHeight * W) / H);
    const sh = (sw * H) / W;
    const bitmap = await createImageBitmap(
      img,
      (img.naturalWidth - sw) / 2,
      (img.naturalHeight - sh) / 2,
      sw,
      sh,
      { resizeWidth: W, resizeHeight: H, resizeQuality: "high" },
    );
    const frame = new VideoFrame(bitmap, { timestamp: 0 });
    bitmap.close();
    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    // Muss im Dokument hängen, damit WebGPU das Bild darstellt.
    canvas.style.cssText = "position:fixed;left:-10000px;top:0;pointer-events:none";
    document.body.appendChild(canvas);
    const compositor = await Compositor.create(canvas, core);
    return { compositor, canvas, frame, core };
  })();
  return renderer;
}

async function render(effectId: string, times: number[]): Promise<string[]> {
  const { compositor, canvas, frame, core } = await setup();
  const layer: VideoLayer = {
    clipId: "fx-preview",
    mediaId: "fx-preview",
    kind: "image",
    sourceTime: 0,
    sourceRotation: 0,
    transform: {
      position: [0, 0],
      scale: [1, 1],
      rotation: 0,
      flip: [false, false],
      crop: [0, 0, 0, 0],
    },
    opacity: 1,
    effects: [],
  };
  const uniforms = [...core.packEffectUniforms(effectId, "{}")];
  const urls: string[] = [];
  for (const t of times) {
    compositor.render(
      W,
      H,
      [0, 0, 0, 1],
      [{ layer, frame, preRotated: true }],
      [
        {
          below: 1,
          opacity: 1,
          time: Math.round(t * 705_600_000),
          effects: [{ effectId, uniforms }],
        },
      ],
    );
    await new Promise((r) => requestAnimationFrame(() => r(undefined)));
    const copy = document.createElement("canvas");
    copy.width = W;
    copy.height = H;
    copy.getContext("2d")?.drawImage(canvas, 0, 0);
    const blob = await new Promise<Blob | null>((r) => copy.toBlob(r, "image/jpeg", 0.85));
    if (blob) urls.push(URL.createObjectURL(blob));
  }
  return urls;
}
