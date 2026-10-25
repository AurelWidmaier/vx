import { EFFECT_MANIFESTS } from "../engine/effects";
import type { LayerStyle, MotionSpec, StickerSpec, TextSpec, VideoLayer } from "@vx/shared-types";
import scenesFile from "../../tests/golden/scenes.json";
import { Compositor } from "../engine/compositor";
import { loadCore } from "../engine/core";
import { decodeStill } from "../engine/preview-engine";
import { registerLut } from "../engine/luts";
import { goldenPattern } from "./golden-patterns";

/**
 * Golden-Test der Vorschau: rendert die Szenen aus `tests/golden/scenes.json` mit dem
 * WebGPU-Compositor und vergleicht Bildpunkt für Bildpunkt mit der Export-Referenz
 * (`tests/golden/out/rust/<name>.rgba`, erzeugt von `examples/golden.rs`). Gestartet über
 * `npm run golden` (Seite `tests/golden/golden.html` im Headless-Browser).
 */

interface SceneLayer {
  pattern: string;
  width: number;
  height: number;
  transform: {
    position?: number[];
    scale?: number[];
    rotation?: number;
    flip?: boolean[];
    crop?: number[];
  };
  opacity: number;
  effects?: { effectId: string; params: Record<string, unknown> }[];
  blend?: { pattern: string; weight: number };
  /** Effekte wie am Clip: Kette über `resolve::layer_effects` (WASM). */
  chain?: boolean;
  /** Drehung der Quelle (Grad im Uhrzeigersinn). */
  sourceRotation?: number;
  /** Sticker-Ebene: SVG aus `tests/golden/stickers/<id>.svg` (vx-text/resvg per WASM). */
  sticker?: StickerSpec;
  /** Text-Ebene: statt des Musters gerasterter Text (vx-text per WASM). */
  text?: TextSpec;
  /** Motion-Ebene: Skript (vx-motion per WASM), Ausschnitt wie in der Vorschau. */
  motion?: MotionSpec;
  /** Bilddatei aus `tests/golden/images/` statt des Musters, geladen wie in der App. */
  image?: string;
  /** Clip-Stil in Szenen-Pixeln (wie `VideoLayer.style`). */
  style?: LayerStyle;
}

interface SceneEffect {
  effectId: string;
  params: Record<string, unknown>;
}

interface Scene {
  name: string;
  width: number;
  height: number;
  background: number[];
  layers: SceneLayer[];
  adjustments?: { below: number; opacity: number; effects: SceneEffect[]; time?: number }[];
  transition?: { effectId?: string; progress: number; params?: Record<string, unknown> };
  /** Für JEDEN Übergang rendern (Name `tr-<id>`). */
  transitionAll?: boolean;
}

export interface GoldenResult {
  name: string;
  /** Größte Abweichung eines Kanals (0..255). */
  maxDiff: number;
  /** Anteil der Bildpunkte mit Abweichung > 2 in einem Kanal. */
  over2: number;
  /** Die stärksten Abweichungen: x, y, Vorschau RGB, Referenz RGB. */
  worst: number[][];
}

async function readCanvas(canvas: HTMLCanvasElement): Promise<Uint8ClampedArray> {
  await new Promise((r) => requestAnimationFrame(() => r(undefined)));
  const copy = document.createElement("canvas");
  copy.width = canvas.width;
  copy.height = canvas.height;
  const g = copy.getContext("2d");
  if (!g) throw new Error("2D-Canvas fehlt");
  g.drawImage(canvas, 0, 0);
  return g.getImageData(0, 0, canvas.width, canvas.height).data;
}

export async function runGolden(): Promise<GoldenResult[]> {
  const core = await loadCore();
  const results: GoldenResult[] = [];
  // LUTs der Szenen (tests/golden/luts) mit demselben Parser wie der Export einlesen.
  for (const id of ["warm"]) {
    const text = await (await fetch(`/tests/golden/luts/${id}.cube`)).text();
    registerLut(id, new Float32Array(core.parseCubeLut(text)));
  }
  for (const id of ["test"]) {
    const svg = await (await fetch(`/tests/golden/stickers/${id}.svg`)).arrayBuffer();
    core.stickerAdd(id, new Uint8Array(svg));
  }
  const all: Scene[] = [];
  for (const scene of (scenesFile as { scenes: Scene[] }).scenes) {
    if (!scene.transitionAll) {
      all.push(scene);
      continue;
    }
    for (const m of Object.values(EFFECT_MANIFESTS).filter((x) => x.kind === "transition"))
      all.push({
        ...scene,
        name: `tr-${m.id}`,
        transition: {
          ...scene.transition,
          progress: scene.transition?.progress ?? 0.5,
          effectId: m.id,
        },
      });
  }
  for (const scene of all) {
    const canvas = document.createElement("canvas");
    canvas.width = scene.width;
    canvas.height = scene.height;
    document.body.appendChild(canvas);
    const compositor = await Compositor.create(canvas, core);
    // Bilddateien über denselben Weg wie die Vorschau (`decodeStill`).
    const stills = await Promise.all(
      scene.layers.map(async (l) =>
        l.image
          ? decodeStill(await (await fetch(`/tests/golden/images/${l.image}`)).blob(), true)
          : undefined,
      ),
    );
    const frames = scene.layers.map((l, i) => {
      const still = stills[i];
      if (still) return still;
      const sticker = l.sticker ? core.stickerRasterize(l.sticker.id, l.sticker.size) : undefined;
      if (sticker) {
        const raster = {
          displayWidth: sticker.width,
          displayHeight: sticker.height,
          rgba: sticker.rgba,
          close() {},
        };
        sticker.free();
        return raster;
      }
      if (l.motion) {
        const r = core.motionRender(JSON.stringify(l.motion), scene.width, scene.height, 1);
        const backdrop = r.backdrop;
        const raster = {
          displayWidth: r.width,
          displayHeight: r.height,
          rgba: r.rgba,
          ...(backdrop.length > 0
            ? { backdrop: { rgba: backdrop, radius: r.backdropRadius } }
            : {}),
          region: [
            r.x / r.canvasWidth,
            r.y / r.canvasHeight,
            (r.x + r.width) / r.canvasWidth,
            (r.y + r.height) / r.canvasHeight,
          ] as const,
          close() {},
        };
        r.free();
        return raster;
      }
      if (l.text) {
        const img = core.textRasterize(JSON.stringify(l.text));
        const raster = {
          displayWidth: img.width,
          displayHeight: img.height,
          rgba: img.rgba,
          close() {},
        };
        img.free();
        return raster;
      }
      return new VideoFrame(goldenPattern(l.pattern, l.width, l.height), {
        format: "RGBA",
        codedWidth: l.width,
        codedHeight: l.height,
        timestamp: 0,
      });
    });
    const nexts = scene.layers.map((l) =>
      l.blend
        ? new VideoFrame(goldenPattern(l.blend.pattern, l.width, l.height), {
            format: "RGBA",
            codedWidth: l.width,
            codedHeight: l.height,
            timestamp: 0,
          })
        : undefined,
    );
    const layers = scene.layers.map((l, i) => {
      const t = l.transform;
      const layer: VideoLayer = {
        clipId: `c${i}`,
        mediaId: "m",
        kind: l.motion ? "motion" : l.sticker ? "sticker" : l.text ? "text" : "video",
        ...(l.motion ? { motion: l.motion } : {}),
        ...(l.text ? { text: l.text } : {}),
        ...(l.sticker ? { sticker: l.sticker } : {}),
        sourceTime: 0,
        sourceRotation: l.sourceRotation ?? 0,
        transform: {
          position: [t.position?.[0] ?? 0, t.position?.[1] ?? 0],
          scale: [t.scale?.[0] ?? 1, t.scale?.[1] ?? 1],
          rotation: t.rotation ?? 0,
          flip: [t.flip?.[0] ?? false, t.flip?.[1] ?? false],
          crop: [t.crop?.[0] ?? 0, t.crop?.[1] ?? 0, t.crop?.[2] ?? 0, t.crop?.[3] ?? 0],
        },
        opacity: l.opacity,
        // Werte gepackt wie in `resolve()` (vx-core per WASM)
        effects: l.chain
          ? (JSON.parse(
              core.layerEffects(
                JSON.stringify(
                  (l.effects ?? []).map((e, k) => ({
                    id: `e${k}`,
                    effectId: e.effectId,
                    effectVersion: 99,
                    enabled: true,
                    params: Object.fromEntries(
                      Object.entries(e.params).map(([n, v]) => [n, { value: v }]),
                    ),
                  })),
                ),
                false,
              ),
            ) as VideoLayer["effects"])
          : (l.effects ?? []).map((e) => ({
              effectId: e.effectId,
              ...(typeof e.params.lut === "string" ? { resource: e.params.lut } : {}),
              uniforms: [...core.packEffectUniforms(e.effectId, JSON.stringify(e.params))],
            })),
        ...(l.blend ? { blend: { nextTime: 0, weight: l.blend.weight } } : {}),
        ...(l.style ? { style: l.style } : {}),
      };
      // Gedrehte Quelle: Renderer dreht selbst (wie bei Originalen ohne Proxy).
      return { layer, frame: frames[i], next: nexts[i], preRotated: !l.sourceRotation };
    });
    const pack = (e: SceneEffect) => ({
      effectId: e.effectId,
      ...(typeof e.params.lut === "string" ? { resource: e.params.lut } : {}),
      uniforms: [...core.packEffectUniforms(e.effectId, JSON.stringify(e.params))],
    });
    const adjustments = (scene.adjustments ?? []).map((a) => ({
      below: a.below,
      opacity: a.opacity,
      effects: a.effects.map(pack),
      time: Math.round((a.time ?? 0) * 705_600_000),
    }));
    const tr = scene.transition;
    const transitions =
      tr?.effectId !== undefined
        ? [
            {
              from: 0,
              to: 1,
              fromClip: "c0",
              toClip: "c1",
              effectId: tr.effectId,
              uniforms: [
                ...core.packTransition(
                  tr.effectId,
                  JSON.stringify(tr.params ?? {}),
                  tr.progress,
                  scene.width / scene.height,
                ),
              ],
              progress: tr.progress,
            },
          ]
        : [];
    compositor.render(
      scene.width,
      scene.height,
      scene.background,
      layers,
      adjustments,
      transitions,
    );
    const preview = await readCanvas(canvas);
    for (const f of frames) f.close();
    for (const f of nexts) f?.close();
    compositor.destroy();
    canvas.remove();

    const res = await fetch(`/tests/golden/out/rust/${scene.name}.rgba`);
    if (!res.ok) throw new Error(`Referenz ${scene.name} fehlt – erst examples/golden ausführen`);
    const reference = new Uint8Array(await res.arrayBuffer());
    let maxDiff = 0;
    let over = 0;
    const worstList: number[][] = [];
    for (let p = 0; p < scene.width * scene.height; p++) {
      let worst = 0;
      for (let c = 0; c < 3; c++)
        worst = Math.max(worst, Math.abs(preview[p * 4 + c] - reference[p * 4 + c]));
      maxDiff = Math.max(maxDiff, worst);
      if (worst > 2) {
        over++;
        if (worstList.length < 5) {
          const at = (img: ArrayLike<number>) => [img[p * 4], img[p * 4 + 1], img[p * 4 + 2]];
          worstList.push([
            p % scene.width,
            Math.floor(p / scene.width),
            ...at(preview),
            ...at(reference),
          ]);
        }
      }
    }
    results.push({
      name: scene.name,
      maxDiff,
      over2: over / (scene.width * scene.height),
      worst: worstList,
    });
  }
  return results;
}
