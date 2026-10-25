import type { Clip, ParamValue } from "@vx/shared-types";
import type { EditCommand } from "./command";
import { EFFECT_MANIFESTS, newEffectInstance } from "../engine/effects";

/**
 * Eigene Farb-Voreinstellungen (Anpassen → „Als Voreinstellung speichern“, Asset-Browser →
 * Anpassen → „Deine“): alle Farbeffekte eines Clips mit festen Werten. Anwenden ersetzt die
 * Farbkorrektur der Zielclips. Gespeichert in `color-presets.json` (App-Konfiguration, nie im Projekt).
 */

export interface ColorPresetEffect {
  effectId: string;
  enabled: boolean;
  params: Record<string, ParamValue>;
}

export interface ColorPreset {
  id: string;
  name: string;
  effects: ColorPresetEffect[];
}

export const COLOR_PRESET_FILE_VERSION = 1;

/** Farbeffekte = Video-Effekte aus den Manifesten (Anpassen, HSL, Kurven, Farbräder, LUT …). */
// Ohne Eingangsfarbraum: der gehört zur Kamera des Clips, nicht zum Look – eine Voreinstellung
// speichert ihn nicht und lässt ihn beim Anwenden stehen. Masken gehören zum Bildausschnitt, nicht
// zur Farbe.
export const isColorEffect = (effectId: string) =>
  EFFECT_MANIFESTS[effectId]?.kind === "video-effect" &&
  effectId !== "core.colorspace" &&
  effectId !== "core.mask";

/**
 * Voreinstellung aus einem Clip: Werte zum Zeitpunkt `at` ausgewertet (`value` liefert sie, damit
 * animierte Parameter den sichtbaren Wert speichern).
 */
export function presetFromClip(
  clip: Clip,
  id: string,
  name: string,
  value: (effectId: string, param: string) => ParamValue,
): ColorPreset {
  return {
    id,
    name,
    effects: clip.effects
      .filter((e) => isColorEffect(e.effectId))
      .map((e) => ({
        effectId: e.effectId,
        enabled: e.enabled,
        params: Object.fromEntries(Object.keys(e.params).map((p) => [p, value(e.effectId, p)])),
      })),
  };
}

/** Datei lesen; ungültige Einträge überspringen, neuere Dateiversion ablehnen (`null`). */
export function parseColorPresets(json: unknown): ColorPreset[] | null {
  if (typeof json !== "object" || json === null) return null;
  const { schemaVersion, presets } = json as Record<string, unknown>;
  if (typeof schemaVersion !== "number" || schemaVersion > COLOR_PRESET_FILE_VERSION) return null;
  if (!Array.isArray(presets)) return null;
  return (presets as unknown[])
    .filter((p): p is ColorPreset => {
      if (typeof p !== "object" || p === null) return false;
      const { id, name, effects } = p as Record<string, unknown>;
      return typeof id === "string" && typeof name === "string" && Array.isArray(effects);
    })
    .map((p) => ({ ...p, effects: p.effects.map(upgradePresetEffect) }));
}

/**
 * Ältere Voreinstellungen kennen noch „Anpassen“ (`core.adjust`): wie die Projekt-Migration (Schema 11)
 * zur Grade-Ebene mit Verfahren „v1“, Belichtung von ±2 Blenden je Einheit in EV.
 */
export function upgradePresetEffect(fx: ColorPresetEffect): ColorPresetEffect {
  if (fx.effectId !== "core.adjust") return fx;
  const params: Record<string, ParamValue> = { ...fx.params, process: "v1" };
  if (typeof params.exposure === "number") params.exposure *= 2;
  return { ...fx, effectId: "core.grade", params };
}

export function serializeColorPresets(presets: readonly ColorPreset[]): string {
  return JSON.stringify({ schemaVersion: COLOR_PRESET_FILE_VERSION, presets }, null, 2);
}

/**
 * Voreinstellung auf Clips anwenden (ein Undo-Schritt): vorhandene Farbeffekte entfallen, die der
 * Voreinstellung kommen mit ihren Werten dazu (unbekannte Effekte/Parameter übersprungen, fehlende
 * Parameter mit Standard). Nur Videoclips mit Bild.
 */
export function applyColorPreset(
  sequenceId: string,
  clipIds: string[],
  preset: ColorPreset,
): EditCommand {
  return {
    labelKey: "commands.applyColorPreset",
    apply(draft) {
      const seq = draft.sequences[sequenceId];
      if (!seq) return;
      const ids = new Set(clipIds);
      for (const track of seq.tracks) {
        if (track.locked) continue;
        for (const clip of track.clips) {
          if (!ids.has(clip.id)) continue;
          if (clip.type === "media" && clip.stream !== "video") continue;
          clip.effects = clip.effects.filter((e) => !isColorEffect(e.effectId));
          for (const fx of preset.effects) {
            if (!isColorEffect(fx.effectId)) continue;
            const instance = newEffectInstance(fx.effectId);
            instance.enabled = fx.enabled;
            for (const [name, value] of Object.entries(fx.params)) {
              if (name in instance.params) instance.params[name] = { value };
            }
            clip.effects.push(instance);
          }
        }
      }
    },
  };
}
