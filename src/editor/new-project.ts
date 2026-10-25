import type { ProjectFile, Sequence, Track, TrackKind } from "@vx/shared-types";

export const SCHEMA_VERSION = 11;

/** Kurze, zufÃ¤llige ID mit PrÃ¤fix (`s_â€¦`, `t_â€¦`, `c_â€¦`). 48 Bit Zufall reichen pro Projekt. */
export function newId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`;
}

export const ASPECT_PRESETS = {
  "9:16": { width: 1080, height: 1920 },
  "16:9": { width: 1920, height: 1080 },
  "1:1": { width: 1080, height: 1080 },
} as const;

export type AspectPreset = keyof typeof ASPECT_PRESETS;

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
 * Neues, leeres Projekt: eine Sequenz im gewÃ¤hlten Format mit je einer Video- und Audiospur.
 * Das Modell kennt beliebig viele Spuren; dies ist nur der Startzustand.
 */
export function createNewProject(
  name: string,
  preset: AspectPreset = "9:16",
  now: Date = new Date(),
): ProjectFile {
  const sequence: Sequence = {
    id: newId("s"),
    name,
    format: {
      ...ASPECT_PRESETS[preset],
      frameRate: { num: 30, den: 1 },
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

/** Passendes Preset zur GrÃ¶ÃŸe, sonst `null` (benutzerdefiniertes Format). */
export function presetForSize(width: number, height: number): AspectPreset | null {
  for (const [name, size] of Object.entries(ASPECT_PRESETS) as [
    AspectPreset,
    { width: number; height: number },
  ][]) {
    if (size.width === width && size.height === height) return name;
  }
  return null;
}
