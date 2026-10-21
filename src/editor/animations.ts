import type { AnimationKind, AnimationPreset } from "@vx/shared-types";
import presetFile from "../../presets/animations/animate.json";

/**
 * Animationsvorlagen (dieselbe Datei wie `vx_core::animation`, gerechnet wird dort). Hier nur, was
 * die Oberfläche braucht: Listen je Art, Namen, Vorschau-Keyframes für die Kacheln.
 */
export const ANIMATION_PRESETS = presetFile.presets as unknown as AnimationPreset[];
export const PIXEL_REFERENCE = presetFile.pixelReference;

export function animationPresets(kind: AnimationKind): AnimationPreset[] {
  return ANIMATION_PRESETS.filter((p) => p.kind === kind);
}

export function animationPreset(id: string): AnimationPreset | undefined {
  return ANIMATION_PRESETS.find((p) => p.id === id);
}

type Lang = "de" | "en";

const BASE: Record<string, Record<Lang, [string, string]>> = {
  // [Ein, Aus]
  fade: { de: ["Einblenden", "Ausblenden"], en: ["Fade in", "Fade out"] },
  slide: { de: ["Hereingleiten", "Hinausgleiten"], en: ["Slide in", "Slide out"] },
  zoom: { de: ["Zoom rein", "Zoom raus"], en: ["Zoom in", "Zoom out"] },
  bounce: { de: ["Hineinfedern", "Hinausfedern"], en: ["Bounce in", "Bounce out"] },
  back: { de: ["Anflug", "Abflug"], en: ["Back in", "Back out"] },
  rotate: { de: ["Hineindrehen", "Hinausdrehen"], en: ["Rotate in", "Rotate out"] },
  roll: { de: ["Hereinrollen", "Hinausrollen"], en: ["Roll in", "Roll out"] },
};

const SINGLE: Record<string, Record<Lang, string>> = {
  hinge: { de: "Scharnier", en: "Hinge" },
  jackInTheBox: { de: "Springteufel", en: "Jack in the box" },
  bounce: { de: "Hüpfen", en: "Bounce" },
  flash: { de: "Blinken", en: "Flash" },
  heartBeat: { de: "Herzschlag", en: "Heartbeat" },
  pulse: { de: "Puls", en: "Pulse" },
  rubberBand: { de: "Gummiband", en: "Rubber band" },
  shakeX: { de: "Schütteln waagerecht", en: "Shake horizontal" },
  shakeY: { de: "Schütteln senkrecht", en: "Shake vertical" },
  swing: { de: "Pendeln", en: "Swing" },
  tada: { de: "Tada", en: "Tada" },
  wobble: { de: "Wackeln", en: "Wobble" },
};

// CSS-Namen: „…InDown“ kommt von oben (bewegt sich nach unten), „…OutDown“ geht nach unten.
const DIR: Record<string, Record<Lang, [string, string]>> = {
  Left: { de: ["von links", "nach links"], en: ["from left", "to left"] },
  Right: { de: ["von rechts", "nach rechts"], en: ["from right", "to right"] },
  Down: { de: ["von oben", "nach unten"], en: ["from top", "down"] },
  Up: { de: ["von unten", "nach oben"], en: ["from bottom", "up"] },
  TopLeft: { de: ["von oben links", "nach oben links"], en: ["from top left", "to top left"] },
  TopRight: { de: ["von oben rechts", "nach oben rechts"], en: ["from top right", "to top right"] },
  BottomLeft: {
    de: ["von unten links", "nach unten links"],
    en: ["from bottom left", "to bottom left"],
  },
  BottomRight: {
    de: ["von unten rechts", "nach unten rechts"],
    en: ["from bottom right", "to bottom right"],
  },
};

// Drehungen: Richtungswort = Drehpunkt
const PIVOT: Record<string, Record<Lang, string>> = {
  DownLeft: { de: "unten links", en: "bottom left" },
  DownRight: { de: "unten rechts", en: "bottom right" },
  UpLeft: { de: "oben links", en: "top left" },
  UpRight: { de: "oben rechts", en: "top right" },
};

/** Anzeigename einer Vorlage aus ihrer Kennung (z. B. `fadeInLeftBig` → „Einblenden von links (weit)“). */
export function animationLabel(id: string, language: string): string {
  const lang: Lang = language.startsWith("de") ? "de" : "en";
  if (SINGLE[id]) return SINGLE[id][lang];
  const m = id.match(/^([a-z]+)(In|Out)([A-Z][A-Za-z]*?)?(Big)?$/);
  if (!m || !BASE[m[1]]) return id;
  const [, base, io, dir, big] = m;
  const k = io === "In" ? 0 : 1;
  let label = BASE[base][lang][k];
  if (dir && base === "rotate" && PIVOT[dir]) label += ` (${PIVOT[dir][lang]})`;
  else if (dir && DIR[dir]) label += ` ${DIR[dir][lang][k]}`;
  if (big) label += lang === "de" ? " (weit)" : " (far)";
  return label;
}

/**
 * Keyframes für die Kachel-Vorschau (Web Animations API) aus derselben Vorlage: Verschiebung in
 * Prozent der Kachel bzw. Referenz-Pixel auf `size` umgerechnet, Drehung, Größe, Deckkraft, Kurve.
 */
export function previewKeyframes(preset: AnimationPreset, size: number): Keyframe[] {
  const k = size / PIXEL_REFERENCE;
  const ease = (e?: number[]) => (e ? `cubic-bezier(${e.join(",")})` : undefined);
  return preset.keyframes.map((f) => {
    const frame: Keyframe = { offset: f.t };
    const e = ease(f.ease ?? preset.ease);
    if (e) frame.easing = e;
    if (f.opacity !== undefined) frame.opacity = f.opacity;
    if (f.transform) {
      const t = f.transform;
      frame.transform =
        `translate(${t.move[0] * 100}%, ${t.move[1] * 100}%) ` +
        `translate(${t.movePx[0] * k}px, ${t.movePx[1] * k}px) ` +
        `rotate(${t.rotate}deg) scale(${t.scale[0]}, ${t.scale[1]})`;
    }
    return frame;
  });
}
