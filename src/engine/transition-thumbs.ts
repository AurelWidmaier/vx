import type { VideoLayer } from "@vx/shared-types";
import { create } from "zustand";
import { Compositor } from "./compositor";
import { loadCore } from "./core";
import { LUT_PREVIEW_URL } from "./lut-thumbs";

/**
 * Vorschaubilder der Übergangs-Kacheln: zwei Motive (das Vorschaubild und seine gespiegelte,
 * farbverschobene Fassung) bei 45 % Fortschritt, mit derselben Laufzeit gerendert wie Player und
 * Export – die Kachel zeigt also genau den späteren Übergang.
 */
const W = 160;
const H = 90;
const PROGRESS = 0.45;

export const useTransitionThumbs = create<{ urls: Record<string, string | null> }>()(() => ({
  urls: {},
}));

interface Renderer {
  compositor: Compositor;
  canvas: HTMLCanvasElement;
  from: VideoFrame;
  to: VideoFrame;
  core: Awaited<ReturnType<typeof loadCore>>;
}

let renderer: Promise<Renderer> | null = null;
let queue: Promise<void> = Promise.resolve();
const requested = new Set<string>();

export function requestTransitionThumb(effectId: string): void {
  if (requested.has(effectId)) return;
  requested.add(effectId);
  queue = queue
    .then(() => render(effectId))
    .catch((err: unknown) => {
      console.warn(`Übergangs-Vorschau ${effectId} fehlgeschlagen`, err);
      useTransitionThumbs.setState((s) => ({ urls: { ...s.urls, [effectId]: null } }));
    });
}

/** Motiv als Bild der Kachelgröße (Mitte, „cover“), optional gespiegelt und farbverschoben. */
function motif(img: HTMLImageElement, variant: boolean): VideoFrame {
  const c = new OffscreenCanvas(W, H);
  const g = c.getContext("2d");
  if (!g) throw new Error("2D fehlt");
  const scale = Math.max(W / img.naturalWidth, H / img.naturalHeight);
  const w = img.naturalWidth * scale;
  const h = img.naturalHeight * scale;
  if (variant) {
    g.translate(W, 0);
    g.scale(-1, 1);
    g.filter = "hue-rotate(150deg) saturate(1.3)";
  }
  g.drawImage(img, (W - w) / 2, (H - h) / 2, w, h);
  return new VideoFrame(c, { timestamp: 0 });
}

function setup(): Promise<Renderer> {
  renderer ??= (async () => {
    const core = await loadCore();
    const img = new Image();
    img.src = LUT_PREVIEW_URL;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    canvas.style.cssText = "position:fixed;left:-10000px;top:0;pointer-events:none";
    document.body.appendChild(canvas);
    const compositor = await Compositor.create(canvas, core);
    return { compositor, canvas, from: motif(img, false), to: motif(img, true), core };
  })();
  return renderer;
}

const layer = (clipId: string): VideoLayer => ({
  clipId,
  mediaId: clipId,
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
});

async function render(effectId: string): Promise<void> {
  const { compositor, canvas, from, to, core } = await setup();
  compositor.render(
    W,
    H,
    [0, 0, 0, 1],
    [
      { layer: layer("a"), frame: from, preRotated: true },
      { layer: layer("b"), frame: to, preRotated: true },
    ],
    [],
    [
      {
        from: 0,
        to: 1,
        fromClip: "a",
        toClip: "b",
        effectId,
        uniforms: [...core.packTransition(effectId, "{}", PROGRESS, W / H)],
        progress: PROGRESS,
      },
    ],
  );
  await new Promise((r) => requestAnimationFrame(() => r(undefined)));
  const copy = document.createElement("canvas");
  copy.width = W;
  copy.height = H;
  copy.getContext("2d")?.drawImage(canvas, 0, 0);
  const blob = await new Promise<Blob | null>((r) => copy.toBlob(r, "image/jpeg", 0.88));
  const url = blob ? URL.createObjectURL(blob) : null;
  useTransitionThumbs.setState((s) => ({ urls: { ...s.urls, [effectId]: url } }));
}
