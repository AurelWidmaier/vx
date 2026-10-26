import { create } from "zustand";

/**
 * Einstellungen der Scopes (Farb-Workspace, Phase 2). App-Einstellung je Nutzer, nicht im Projekt:
 * gespeichert wie das Fenster-Layout im lokalen Speicher. Messwerte des Pixel-Samplers sind
 * flüchtig.
 */

export type ScopeKind = "waveform" | "parade" | "vectorscope" | "histogram";
export const SCOPE_KINDS: readonly ScopeKind[] = ["waveform", "parade", "vectorscope", "histogram"];

export type WaveformMode = "luma" | "rgb" | "ycbcr";
export type ParadeMode = "rgb" | "ycbcr";
export type VectorMode = "yuv" | "hls";
export type HistogramMode = "rgb" | "luma";
/**
 * Codewerte rechts der Pegelachse und im Sampler: 8 bit (0–255), 10 bit (0–1023) oder keine (nur IRE).
 * Links steht immer IRE.
 */
export type ScopeScale = "ire" | "8bit" | "10bit";
export type ScopeMatrix = "601" | "709" | "2020";
export type ScopeResolution = 256 | 512 | 1024;

export interface ScopeSettings {
  /** Sichtbare Scopes, untereinander in der Reihenfolge von `SCOPE_KINDS`. */
  views: ScopeKind[];
  waveform: WaveformMode;
  parade: ParadeMode;
  vectorscope: VectorMode;
  histogram: HistogramMode;
  scale: ScopeScale;
  /** Beschriftung in Video-Pegeln (16–235 bzw. 64–940): so codiert der Export. */
  legal: boolean;
  /** Float: Werte unter 0 bzw. über 1 (vor dem Abschneiden der Ausgabe) bleiben sichtbar. */
  float: boolean;
  /** Koeffizienten für Luma, YCbCr und Vektorskop. */
  matrix: ScopeMatrix;
  /** Spalten der Waveform bzw. Raster des Vektorskops. */
  resolution: ScopeResolution;
  mono: boolean;
  /** Helligkeit der Spuren (Faktor, 0,25–4). */
  intensity: number;
  /** Beim Abspielen nicht zählen (letztes Bild bleibt stehen). */
  pausedOnly: boolean;
  /** „before“: Bild ohne Farbkorrektur (Grade-Ebenen, Räder, Kurven, HSL, LUT). */
  source: "after" | "before";
}

export const DEFAULT_SCOPE_SETTINGS: ScopeSettings = {
  views: ["waveform", "vectorscope"],
  waveform: "luma",
  parade: "rgb",
  vectorscope: "yuv",
  histogram: "rgb",
  scale: "8bit",
  legal: false,
  float: false,
  matrix: "709",
  resolution: 512,
  mono: false,
  intensity: 1,
  pausedOnly: false,
  source: "after",
};

/** Mitgelieferte Voreinstellungen (setzen nur Ansichten und Modi). */
export const SCOPE_PRESETS = {
  standard: { views: ["waveform", "vectorscope"], waveform: "luma", vectorscope: "yuv" },
  parade: { views: ["parade", "vectorscope"], parade: "rgb", vectorscope: "yuv" },
  exposure: { views: ["waveform", "histogram"], waveform: "luma", histogram: "luma" },
  all: {
    views: ["waveform", "parade", "vectorscope", "histogram"],
    waveform: "luma",
    parade: "rgb",
    histogram: "rgb",
  },
} satisfies Record<string, Partial<ScopeSettings>>;
export type ScopePresetId = keyof typeof SCOPE_PRESETS;

/** Punkt des Pixel-Samplers (Anteile des Bildes) und sein gemessener Wert (codiert, 0..1). */
export interface ScopeSample {
  u: number;
  v: number;
  rgb: [number, number, number] | null;
}

interface ScopeState {
  settings: ScopeSettings;
  update(patch: Partial<ScopeSettings>): void;
  toggleView(kind: ScopeKind): void;
  applyPreset(id: ScopePresetId): void;
  /** Pixel-Sampler aktiv: Klick bzw. Ziehen im Player setzt den Punkt. */
  sampler: boolean;
  setSampler(on: boolean): void;
  sample: ScopeSample | null;
  setSamplePoint(point: { u: number; v: number } | null): void;
  setSampleValue(rgb: [number, number, number]): void;
}

const STORAGE_KEY = "vx.scopes.v1";

function load(): ScopeSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_SCOPE_SETTINGS;
    return sanitize({ ...DEFAULT_SCOPE_SETTINGS, ...(JSON.parse(raw) as Partial<ScopeSettings>) });
  } catch {
    return DEFAULT_SCOPE_SETTINGS;
  }
}

function save(settings: ScopeSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // nicht speicherbar – Einstellungen gelten dann nur bis zum Neustart
  }
}

/** Unbekannte Werte (ältere Fassung, Handarbeit) auf den Standard zurücksetzen. */
export function sanitize(s: ScopeSettings): ScopeSettings {
  const pick = <T>(value: T, allowed: readonly T[], fallback: T): T =>
    allowed.includes(value) ? value : fallback;
  const d = DEFAULT_SCOPE_SETTINGS;
  return {
    views: Array.isArray(s.views) ? SCOPE_KINDS.filter((k) => s.views.includes(k)) : d.views,
    waveform: pick(s.waveform, ["luma", "rgb", "ycbcr"], d.waveform),
    parade: pick(s.parade, ["rgb", "ycbcr"], d.parade),
    vectorscope: pick(s.vectorscope, ["yuv", "hls"], d.vectorscope),
    histogram: pick(s.histogram, ["rgb", "luma"], d.histogram),
    scale: pick(s.scale, ["ire", "8bit", "10bit"], d.scale),
    legal: s.legal === true,
    float: s.float === true,
    matrix: pick(s.matrix, ["601", "709", "2020"], d.matrix),
    resolution: pick(s.resolution, [256, 512, 1024], d.resolution),
    mono: s.mono === true,
    intensity:
      typeof s.intensity === "number" && Number.isFinite(s.intensity)
        ? Math.min(4, Math.max(0.25, s.intensity))
        : d.intensity,
    pausedOnly: s.pausedOnly === true,
    source: pick(s.source, ["after", "before"], d.source),
  };
}

export const useScopes = create<ScopeState>()((set, get) => {
  const update = (patch: Partial<ScopeSettings>) => {
    const settings = sanitize({ ...get().settings, ...patch });
    save(settings);
    set({ settings });
  };
  return {
    settings: load(),
    update,
    toggleView: (kind) => {
      const views = get().settings.views;
      update({ views: views.includes(kind) ? views.filter((k) => k !== kind) : [...views, kind] });
    },
    applyPreset: (id) => update(SCOPE_PRESETS[id] as Partial<ScopeSettings>),
    sampler: false,
    setSampler: (on) => set({ sampler: on }),
    sample: null,
    setSamplePoint: (point) =>
      set((s) => ({
        sample: point
          ? {
              ...point,
              rgb:
                s.sample && s.sample.u === point.u && s.sample.v === point.v ? s.sample.rgb : null,
            }
          : null,
      })),
    setSampleValue: (rgb) => set((s) => (s.sample ? { sample: { ...s.sample, rgb } } : {})),
  };
});
