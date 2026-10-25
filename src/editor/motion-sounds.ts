import type { Clip, ParamValue, Sequence } from "@vx/shared-types";
import { i18n } from "../app/i18n";
import { useUi } from "../app/ui-store";
import { loadCore } from "../engine/core";
import { toast } from "../ui/toast-store";
import type { EditCommand } from "./command";
import { isMotionClip, SCRIPT_PARAM } from "./motion";
import { newId } from "./new-project";
import { fetchSfxCatalog, sfxClipCommands, sfxId, sfxMedia } from "./sfx-actions";
import { selectRootSequence, useEditor } from "./store";
import { FLICKS_PER_SECOND } from "./time";

/**
 * Töne zur Bewegung (docs/PLAN-motion-v2.md, MG8): ein Motion-Skript meldet in `fn sfx(c)`, welcher
 * Sound zu welchem Ereignis gehört (wie `vx_motion::SoundCue`). Gerechnet aus denselben Werten wie
 * das Bild – ändern sich Einstellungen oder Länge, wandern die Töne mit.
 */
export interface SoundCue {
  /** Sekunden ab Clipanfang (Ereignis, z. B. Aufprall). */
  at: number;
  sound: string;
  gainDb: number;
}

export interface MotionSoundsCore {
  motionSounds(
    script: string,
    duration: number,
    width: number,
    height: number,
    valuesJson: string,
  ): string;
}

type Result = { ok: true; sounds: SoundCue[] } | { ok: false; error: { message: string } };

export const hasSoundCues = (script: string) => /\bfn\s+sfx\s*\(/.test(script);

/** Skript-Werte eines Motion-Clips (Startwerte der Einstellungen; Keyframes bleiben außen vor). */
function scriptValues(clip: Extract<Clip, { type: "generator" }>): Record<string, ParamValue> {
  const values: Record<string, ParamValue> = {};
  for (const [name, p] of Object.entries(clip.params)) {
    if (name !== SCRIPT_PARAM) values[name] = p.value;
  }
  return values;
}

export function motionSounds(
  core: MotionSoundsCore,
  script: string,
  duration: number,
  width: number,
  height: number,
  values: Record<string, ParamValue>,
): SoundCue[] {
  const r = JSON.parse(
    core.motionSounds(script, duration, width, height, JSON.stringify(values)),
  ) as Result;
  if (!r.ok) throw new Error(r.error.message);
  return r.sounds;
}

/** Töne eines Motion-Clips in Timeline-Sekunden. */
export async function clipSoundCues(seq: Sequence, clip: Clip): Promise<SoundCue[]> {
  if (clip.type !== "generator" || !isMotionClip(clip)) return [];
  const script = clip.params[SCRIPT_PARAM]?.value;
  if (typeof script !== "string" || !hasSoundCues(script)) return [];
  const cues = motionSounds(
    await loadCore(),
    script,
    clip.duration / FLICKS_PER_SECOND,
    seq.format.width,
    seq.format.height,
    scriptValues(clip),
  );
  return cues.map((c) => ({ ...c, at: clip.start / FLICKS_PER_SECOND + c.at }));
}

/**
 * Befehle, die die Töne der Motion-Clips `clips` auf freie Tonspuren legen. Sounds werden bei Bedarf
 * erzeugt bzw. geladen und importiert; unbekannte Namen landen in `missing`.
 */
export async function motionSoundCommands(
  seq: () => Sequence,
  clips: Clip[],
  opts: { quiet?: boolean } = {},
): Promise<{ commands: EditCommand[]; placed: SoundCue[]; missing: string[] }> {
  const cues = (await Promise.all(clips.map((c) => clipSoundCues(seq(), c)))).flat();
  const commands: EditCommand[] = [];
  const placed: SoundCue[] = [];
  const missing: string[] = [];
  if (cues.length === 0) return { commands, placed, missing };
  const catalog = (await fetchSfxCatalog()).sounds;
  const assets = new Map<string, Awaited<ReturnType<typeof sfxMedia>>>();
  for (const cue of cues) {
    const entry = catalog.find((s) => s.id === sfxId(cue.sound));
    if (!entry) {
      if (!missing.includes(cue.sound)) missing.push(cue.sound);
      continue;
    }
    let asset = assets.get(entry.id);
    if (!asset) {
      asset = await sfxMedia(entry.id, opts);
      assets.set(entry.id, asset);
    }
    // Die Sequenz erst nach dem Import lesen (Import ändert das Projekt).
    commands.push(...sfxClipCommands(seq(), entry, asset, cue.at, cue.gainDb).commands);
    placed.push(cue);
  }
  return { commands, placed, missing };
}

// ---------------------------------------------------------------------------
// App-Befehl „Sounds hinzufügen“ (Inspector eines Motion-Clips)

function selectedSoundClips(): Clip[] {
  const selected = useUi.getState().selectedClips;
  return selectRootSequence(useEditor.getState())
    .tracks.flatMap((t) => t.clips)
    .filter((c) => {
      if (!selected.includes(c.id) || c.type !== "generator" || !isMotionClip(c)) return false;
      const script = c.params[SCRIPT_PARAM]?.value;
      return typeof script === "string" && hasSoundCues(script);
    });
}

export const canAddMotionSounds = () =>
  "__TAURI_INTERNALS__" in window && selectedSoundClips().length > 0;

/** Töne der gewählten Motion-Clips einfügen – ein Undo-Schritt. */
export async function addMotionSounds(): Promise<void> {
  try {
    const { commands, placed, missing } = await motionSoundCommands(
      () => selectRootSequence(useEditor.getState()),
      selectedSoundClips(),
    );
    const { dispatch, endGesture } = useEditor.getState();
    const mergeKey = `motion-sfx:${newId("g")}`;
    for (const c of commands) dispatch({ ...c, mergeKey });
    endGesture();
    if (missing.length > 0) {
      toast({
        kind: "warning",
        title: i18n.t("motion.soundsMissing", { names: missing.join(", ") }),
      });
    } else if (placed.length > 0) {
      toast({ kind: "success", title: i18n.t("motion.soundsAdded", { count: placed.length }) });
    }
  } catch (err) {
    toast({ kind: "error", title: i18n.t("motion.soundsFailed"), message: String(err) });
  }
}
