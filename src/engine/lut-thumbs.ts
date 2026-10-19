import type { VideoLayer } from "@vx/shared-types";
import { create } from "zustand";
import defaultPreview from "../assets/lut-preview-default.jpg";
import { Compositor } from "./compositor";
import { loadCore } from "./core";
import { loadLut } from "./luts";

/**
 * Vorschaubilder der LUT-Kacheln: ein festes Motiv, mit derselben Effekt-Laufzeit gerendert wie
 * Player und Export (WebGPU, `core.lut`) – die Kachel zeigt also genau das spätere Ergebnis.
 * Eigenes Motiv: ein Bild (jpg/png/webp) in `presets/LUTs/` legen, sonst das eingebaute.
 */
const userPreview = Object.values(
  import.meta.glob<string>("../../presets/LUTs/*.{jpg,jpeg,png,webp}", {
    eager: true,
    query: "?url",
    import: "default",
  }),
)[0];

export const LUT_PREVIEW_URL: string = userPreview ?? defaultPreview;

/** Kantenlänge der gerenderten Vorschau (Kachel ~ 86 px, doppelte Dichte). */
const SIZE = 176;

interface ThumbState {
  /** Bild-URL je LUT-Kennung; `null` = LUT unbrauchbar. */
  urls: Record<string, string | null>;
}

export const useLutThumbs = create<ThumbState>()(() => ({ urls: {} }));

interface Renderer {
  compositor: Compositor;
  canvas: HTMLCanvasElement;
  frame: VideoFrame;
  core: Awaited<ReturnType<typeof loadCore>>;
}

let renderer: Promise<Renderer> | null = null;
let queue: Promise<void> = Promise.resolve();
const requested = new Set<string>();

/** Vorschau einer LUT anfordern (einmal je Kennung, nacheinander gerendert). */
export function requestLutThumb(id: string): void {
  if (requested.has(id)) return;
  requested.add(id);
  queue = queue
    .then(() => renderThumb(id))
    .catch((err: unknown) => {
      console.warn(`LUT-Vorschau ${id} fehlgeschlagen`, err);
      useLutThumbs.setState((s) => ({ urls: { ...s.urls, [id]: null } }));
    });
}

function setup(): Promise<Renderer> {
  renderer ??= (async () => {
    const core = await loadCore();
    const img = new Image();
    img.src = LUT_PREVIEW_URL;
    await img.decode();
    // Quadratisch aus der Mitte, auf die Kachelgröße verkleinert.
    const side = Math.min(img.naturalWidth, img.naturalHeight);
    const bitmap = await createImageBitmap(
      img,
      (img.naturalWidth - side) / 2,
      (img.naturalHeight - side) / 2,
      side,
      side,
      { resizeWidth: SIZE, resizeHeight: SIZE, resizeQuality: "high" },
    );
    const frame = new VideoFrame(bitmap, { timestamp: 0 });
    bitmap.close();
    const canvas = document.createElement("canvas");
    canvas.width = SIZE;
    canvas.height = SIZE;
    // Muss im Dokument hängen, damit WebGPU das Bild darstellt (sonst liest drawImage nichts).
    canvas.style.cssText = "position:fixed;left:-10000px;top:0;pointer-events:none";
    document.body.appendChild(canvas);
    const compositor = await Compositor.create(canvas, core);
    return { compositor, canvas, frame, core };
  })();
  return renderer;
}

async function renderThumb(id: string): Promise<void> {
  const lut = await loadLut(id);
  if (!lut) {
    useLutThumbs.setState((s) => ({ urls: { ...s.urls, [id]: null } }));
    return;
  }
  const { compositor, canvas, frame, core } = await setup();
  const layer: VideoLayer = {
    clipId: "lut-preview",
    mediaId: "lut-preview",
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
    effects: [
      {
        effectId: "core.lut",
        resource: id,
        uniforms: [
          ...core.packEffectUniforms("core.lut", JSON.stringify({ lut: id, intensity: 1 })),
        ],
      },
    ],
  };
  compositor.render(SIZE, SIZE, [0, 0, 0, 1], [{ layer, frame, preRotated: true }]);
  await new Promise((r) => requestAnimationFrame(() => r(undefined)));
  const copy = document.createElement("canvas");
  copy.width = SIZE;
  copy.height = SIZE;
  copy.getContext("2d")?.drawImage(canvas, 0, 0);
  const blob = await new Promise<Blob | null>((r) => copy.toBlob(r, "image/jpeg", 0.9));
  const url = blob ? URL.createObjectURL(blob) : null;
  useLutThumbs.setState((s) => ({ urls: { ...s.urls, [id]: url } }));
}
