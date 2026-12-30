import type {
  MediaAsset,
  ProjectFile,
  Rational,
  Sequence,
  Track,
  TrackKind,
} from "@vx/shared-types";

export const SCHEMA_VERSION = 11;

/** Kurze, zufällige ID mit Präfix (`s_…`, `t_…`, `c_…`). 48 Bit Zufall reichen pro Projekt. */
export function newId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`;
}

export interface FrameSize {
  width: number;
  height: number;
}

/** Kurznamen der gängigen Seitenverhältnisse (auch für die Werkzeuge von Claude). */
export const ASPECT_PRESETS = {
  "9:16": { width: 1080, height: 1920 },
  "16:9": { width: 1920, height: 1080 },
  "1:1": { width: 1080, height: 1080 },
  "4:5": { width: 1080, height: 1350 },
  "4:3": { width: 1440, height: 1080 },
  "21:9": { width: 2560, height: 1080 },
} as const satisfies Record<string, FrameSize>;

export type AspectPreset = keyof typeof ASPECT_PRESETS;

/** Sequenz-Voreinstellungen im Einstellungsdialog, nach Einsatz gruppiert. */
export const SIZE_PRESETS: { group: "wide" | "vertical" | "other"; id: string; size: FrameSize }[] =
  [
    { group: "wide", id: "hd720", size: { width: 1280, height: 720 } },
    { group: "wide", id: "hd1080", size: { width: 1920, height: 1080 } },
    { group: "wide", id: "qhd", size: { width: 2560, height: 1440 } },
    { group: "wide", id: "uhd4k", size: { width: 3840, height: 2160 } },
    { group: "wide", id: "dci2k", size: { width: 2048, height: 1080 } },
    { group: "wide", id: "dci4k", size: { width: 4096, height: 2160 } },
    { group: "vertical", id: "vertical1080", size: { width: 1080, height: 1920 } },
    { group: "vertical", id: "vertical4k", size: { width: 2160, height: 3840 } },
    { group: "vertical", id: "portrait45", size: { width: 1080, height: 1350 } },
    { group: "other", id: "square", size: { width: 1080, height: 1080 } },
    { group: "other", id: "classic43", size: { width: 1440, height: 1080 } },
    { group: "other", id: "ultrawide", size: { width: 2560, height: 1080 } },
  ];

/** Kleinste/größte Kante einer Sequenz (8192 = Texturgrenze gängiger GPUs). */
export const MIN_FRAME_EDGE = 16;
export const MAX_FRAME_EDGE = 8192;

/** Gültige Kantenlänge: ganze, gerade Zahl in den Grenzen (Video-Encoder brauchen gerade Maße). */
export function evenEdge(v: number): number {
  const even = Math.round(v / 2) * 2;
  return Math.min(MAX_FRAME_EDGE, Math.max(MIN_FRAME_EDGE, even));
}

/** Bildraten zur Auswahl (wie in Profi-Schnittprogrammen; 29,97/59,94 mit Drop-Frame-Timecode). */
export const FRAME_RATES: Rational[] = [
  { num: 24000, den: 1001 },
  { num: 24, den: 1 },
  { num: 25, den: 1 },
  { num: 30000, den: 1001 },
  { num: 30, den: 1 },
  { num: 50, den: 1 },
  { num: 60000, den: 1001 },
  { num: 60, den: 1 },
];

export interface SequenceSettings extends FrameSize {
  frameRate: Rational;
}

export const DEFAULT_SETTINGS: SequenceSettings = {
  ...ASPECT_PRESETS["16:9"],
  frameRate: { num: 30, den: 1 },
};

/**
 * Sequenz-Einstellungen passend zu einem Medium („wie erster Clip“): angezeigte Größe (Drehung
 * eingerechnet) und die nächste gängige Bildrate. Zeitlupen-Material (> 60 fps) wird auf 60 begrenzt.
 * `null` ohne Bildanteil bzw. bei Fotos (deren Maße sind keine Sequenzgröße).
 */
export function settingsFromMedia(asset: MediaAsset): SequenceSettings | null {
  const video = asset.info.video;
  if (asset.kind !== "video" || !video) return null;
  const turned = video.rotation % 180 !== 0;
  const fps = video.frameRate.num / video.frameRate.den;
  const nearest = FRAME_RATES.reduce((best, r) =>
    Math.abs(r.num / r.den - fps) < Math.abs(best.num / best.den - fps) ? r : best,
  );
  return {
    width: evenEdge(turned ? video.height : video.width),
    height: evenEdge(turned ? video.width : video.height),
    frameRate: { ...nearest },
  };
}

function emptyTrack(kind: TrackKind, name: string): Track {
  return {
    id: newId("t"),
    kind,
    name,
    muted: false,
    locked: false,
    hidden: false,
    clips: [],
    transitions: [],
    effects: [],
  };
}

/**
 * Neues, leeres Projekt: eine Sequenz mit je einer Video- und Audiospur.
 * Das Modell kennt beliebig viele Spuren; dies ist nur der Startzustand.
 */
export function createNewProject(
  name: string,
  settings: SequenceSettings = DEFAULT_SETTINGS,
  now: Date = new Date(),
): ProjectFile {
  const sequence: Sequence = {
    id: newId("s"),
    name,
    format: {
      width: settings.width,
      height: settings.height,
      frameRate: { ...settings.frameRate },
      sampleRate: 48000,
      background: [0, 0, 0, 1],
    },
    tracks: [emptyTrack("video", "Video 1"), emptyTrack("audio", "Audio 1")],
    markers: [],
  };
  const timestamp = now.toISOString();
  return {
    format: "vx-project",
    schemaVersion: SCHEMA_VERSION,
    id: newId("p"),
    name,
    createdAt: timestamp,
    modifiedAt: timestamp,
    media: {},
    sequences: { [sequence.id]: sequence },
    rootSequenceId: sequence.id,
    colorManagement: false,
  };
}

/** Kurzname des Seitenverhältnisses („16:9“, auch für 4K), sonst `null`. */
export function aspectName(width: number, height: number): AspectPreset | null {
  for (const [name, size] of Object.entries(ASPECT_PRESETS) as [AspectPreset, FrameSize][]) {
    if (Math.abs(width / height - size.width / size.height) < 0.002) return name;
  }
  return null;
}
