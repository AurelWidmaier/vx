import type { Clip, CurveMode, SpeedPoint } from "@vx/shared-types";
import builtinFile from "../../presets/speed-curves.json";
import { newId } from "./new-project";
import { MAX_CURVE_SPEED, MIN_CURVE_SPEED } from "./timemap";

/** Punkt einer Vorlage (ohne ID; x = Anteil der Quellstrecke, 0 … 1). */
export interface PresetPoint {
  x: number;
  speed: number;
  mode?: CurveMode;
}

/**
 * Vorlage einer Tempo-Kurve. Mitgelieferte Vorlagen stehen in `presets/speed-curves.json` (Name über
 * i18n `speedPresets.<id>`), eigene in `speed-presets.json` im Konfigurationsordner (mit `name`).
 */
export interface SpeedPreset {
  id: string;
  /** Nur eigene Vorlagen: vom Nutzer vergebener Name. */
  name?: string;
  points: PresetPoint[];
}

/** Keine Kurve (festes Tempo). */
export const NONE_PRESET = "none";
/** Frei bearbeitete Kurve; als Vorlage: flach 1× mit drei Punkten zum Ziehen. */
export const CUSTOM_PRESET = "custom";
/** Eigene Vorlagen: ID-Präfix (trennt sie von den mitgelieferten). */
export const USER_PRESET_PREFIX = "user-";

export const PRESET_FILE_VERSION = 1;

const MODES: readonly CurveMode[] = ["smooth", "linear", "hold"];

/** Gleiche Invarianten wie `vx_core::validate` für Kurven, plus Tempo-Bereich der Kurve. */
export function validPresetPoints(points: readonly PresetPoint[]): boolean {
  return (
    points.length >= 2 &&
    points[0].x === 0 &&
    points[points.length - 1].x === 1 &&
    points.every((p, i) => i === 0 || p.x > points[i - 1].x) &&
    points.every(
      (p) =>
        Number.isFinite(p.speed) &&
        p.speed >= MIN_CURVE_SPEED &&
        p.speed <= MAX_CURVE_SPEED &&
        (p.mode === undefined || MODES.includes(p.mode)),
    )
  );
}

function parsePoint(v: unknown): PresetPoint | null {
  if (typeof v !== "object" || v === null) return null;
  const { x, speed, mode } = v as Record<string, unknown>;
  if (typeof x !== "number" || typeof speed !== "number") return null;
  if (mode !== undefined && !MODES.includes(mode as CurveMode)) return null;
  return { x, speed, ...(mode !== undefined && { mode: mode as CurveMode }) };
}

/**
 * Vorlagen-Datei lesen (mitgeliefert, eigene, Import). Ungültige Einträge werden übersprungen statt
 * die ganze Datei zu verwerfen; eine neuere Dateiversion wird abgelehnt (`null`).
 */
export function parsePresetFile(json: unknown): SpeedPreset[] | null {
  if (typeof json !== "object" || json === null) return null;
  const { schemaVersion, presets } = json as Record<string, unknown>;
  if (typeof schemaVersion !== "number" || schemaVersion > PRESET_FILE_VERSION) return null;
  if (!Array.isArray(presets)) return null;
  const out: SpeedPreset[] = [];
  for (const raw of presets as unknown[]) {
    if (typeof raw !== "object" || raw === null) continue;
    const { id, name, points } = raw as Record<string, unknown>;
    if (typeof id !== "string" || !Array.isArray(points)) continue;
    const parsed = (points as unknown[]).map(parsePoint);
    if (parsed.some((p) => p === null)) continue;
    const pts = parsed as PresetPoint[];
    if (!validPresetPoints(pts)) continue;
    out.push({ id, ...(typeof name === "string" && { name }), points: pts });
  }
  return out;
}

export function serializePresetFile(presets: readonly SpeedPreset[]): string {
  return JSON.stringify({ schemaVersion: PRESET_FILE_VERSION, presets }, null, 2);
}

/** Mitgelieferte Vorlagen (Reihenfolge = Raster nach „Keine“). */
export const BUILTIN_SPEED_PRESETS: readonly SpeedPreset[] = parsePresetFile(builtinFile) ?? [];

/** Vorlagen-Punkte → Modell-Punkte mit neuen IDs. */
export function presetPoints(points: readonly PresetPoint[]): SpeedPoint[] {
  return points.map((p) => ({ id: newId("sp"), x: p.x, speed: p.speed, mode: p.mode ?? "smooth" }));
}

/** Modell-Punkte → Vorlagen-Punkte (zum Speichern als eigene Vorlage). */
export function toPresetPoints(points: readonly SpeedPoint[]): PresetPoint[] {
  return points.map(({ x, speed, mode }) => ({ x, speed, mode }));
}

function samePoints(a: readonly PresetPoint[], b: readonly SpeedPoint[]): boolean {
  return (
    a.length === b.length &&
    a.every(
      (q, i) =>
        Math.abs(q.x - b[i].x) < 1e-9 &&
        Math.abs(q.speed - b[i].speed) < 1e-9 &&
        (q.mode ?? "smooth") === b[i].mode,
    )
  );
}

export function findPreset(
  id: string | undefined,
  user: readonly SpeedPreset[],
): SpeedPreset | undefined {
  if (id === undefined) return undefined;
  return BUILTIN_SPEED_PRESETS.find((p) => p.id === id) ?? user.find((p) => p.id === id);
}

/**
 * Welche Kachel ist markiert? Festes Tempo → „Keine“; Kurve unverändert aus einer Vorlage → diese;
 * jede Änderung (oder unbekannte Herkunft) → „Benutzerdefiniert“.
 */
export function selectedPresetId(clip: Clip, user: readonly SpeedPreset[]): string {
  if (clip.type !== "media" || clip.timeMap.kind !== "curve") return NONE_PRESET;
  const base = findPreset(clip.timeMap.basePresetId, user);
  return base && samePoints(base.points, clip.timeMap.points) ? base.id : CUSTOM_PRESET;
}

/** „Zurücksetzen“: Punkte der Herkunfts-Vorlage, ohne (bzw. gelöschte) Vorlage flach 1×. */
export function resetTarget(clip: Clip, user: readonly SpeedPreset[]): SpeedPreset {
  const id =
    clip.type === "media" && clip.timeMap.kind === "curve" ? clip.timeMap.basePresetId : undefined;
  return (
    findPreset(id, user) ??
    findPreset(CUSTOM_PRESET, user) ?? {
      id: CUSTOM_PRESET,
      points: [
        { x: 0, speed: 1 },
        { x: 1, speed: 1 },
      ],
    }
  );
}

/** Kurve des Clips weicht von ihrer Vorlage ab (dann ist „Zurücksetzen“ möglich). */
export function curveIsModified(clip: Clip, user: readonly SpeedPreset[]): boolean {
  if (clip.type !== "media" || clip.timeMap.kind !== "curve") return false;
  return !samePoints(resetTarget(clip, user).points, clip.timeMap.points);
}
