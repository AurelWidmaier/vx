import { invoke } from "@tauri-apps/api/core";
import type { ParamValue } from "@vx/shared-types";
import { create } from "zustand";
import templatesFile from "../../presets/motion-templates.json";
import { i18n } from "../app/i18n";
import { useUi } from "../app/ui-store";
import { coreIfLoaded } from "../engine/core";
import { evaluateParam } from "../engine/params";
import { sequenceToClip } from "../panels/inspector/clip-time";
import { toast } from "../ui/toast-store";
import type { EditCommand } from "./command";
import { insertMotionClip } from "./commands/timeline";
import { isMotionClip, SCRIPT_PARAM } from "./motion";
import { newId } from "./new-project";
import { selectRootSequence, useEditor } from "./store";
import { FLICKS_PER_SECOND } from "./time";
import { useTransport } from "./transport";

/**
 * Motion-Graphics-Vorlagen: mitgelieferte (`presets/motion-templates.json`, eigenes Design) und eigene
 * (App-Konfiguration `motion-templates.json`, nie im Projekt). Eine Vorlage = Skript + Werte + Länge.
 */
export interface MotionTemplate {
  id: string;
  /** Mitgeliefert: zweisprachig; eigene: der vergebene Name. */
  label: { de: string; en: string };
  /** Länge in Sekunden. */
  duration: number;
  /** Mitgeliefert: Hinweis für Claude (Englisch), wann und wie die Vorlage passt. */
  description?: string;
  script: string;
  /** Werte der Skript-Einstellungen (fehlend = Standard des Skripts). */
  values?: Record<string, ParamValue>;
}

export const MOTION_TEMPLATES = templatesFile.templates as MotionTemplate[];

export const templateLabel = (tpl: MotionTemplate, lang: string) =>
  lang.startsWith("de") ? tpl.label.de : tpl.label.en;

/** Vorlage als Clip am Zeitpunkt `at` (Flicks) einfügen; liefert Befehl und Clip-ID. */
export function templateCommand(
  tpl: MotionTemplate,
  at: number,
  duration = tpl.duration,
): { command: EditCommand; clipId: string } {
  const seq = selectRootSequence(useEditor.getState());
  const clipId = newId("c");
  const command = insertMotionClip(
    seq.id,
    at,
    Math.round(duration * FLICKS_PER_SECOND),
    clipId,
    tpl.script,
    tpl.values ?? {},
  );
  return { command, clipId };
}

/** Vorlage am Kopf einfügen und auswählen (Inspector zeigt die Einstellungen). */
export function addMotionTemplate(tpl: MotionTemplate): void {
  const { command, clipId } = templateCommand(tpl, useTransport.getState().playhead);
  useEditor.getState().dispatch(command);
  useUi.getState().setSelectedClips([clipId]);
}

// ---------------------------------------------------------------------------
// Eigene Vorlagen

interface State {
  templates: MotionTemplate[];
  /** Namensdialog offen (Speichern). */
  dialog: boolean;
}

export const useMotionTemplates = create<State>()(() => ({ templates: [], dialog: false }));

let loading: Promise<void> | null = null;

/** In der App (Tauri)? In Tests und im Browser gibt es keine App-Konfiguration. */
const inTauri = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export function loadMotionTemplates(): Promise<void> {
  if (!inTauri()) return Promise.resolve();
  loading ??= invoke<string | null>("read_motion_templates")
    .then((raw) => {
      const parsed = raw ? (JSON.parse(raw) as { templates?: MotionTemplate[] }) : {};
      useMotionTemplates.setState({
        templates: Array.isArray(parsed.templates) ? parsed.templates : [],
      });
    })
    .catch((err: unknown) => console.warn("Motion-Vorlagen nicht lesbar", err));
  return loading;
}

function persist(templates: MotionTemplate[]): Promise<void> {
  useMotionTemplates.setState({ templates });
  if (!inTauri()) return Promise.resolve();
  return invoke("write_motion_templates", {
    json: JSON.stringify({ version: 1, templates }, null, 1),
  })
    .then(() => undefined)
    .catch((err: unknown) => {
      toast({ kind: "error", title: i18n.t("motion.saveFailed"), message: String(err) });
    });
}

/** Der eine gewählte Motion-Clip (Speichern als Vorlage). */
function selectedMotionClip() {
  const selected = useUi.getState().selectedClips;
  const clips = selectRootSequence(useEditor.getState())
    .tracks.flatMap((t) => t.clips)
    .filter((c) => selected.includes(c.id) && isMotionClip(c));
  return clips.length === 1 && clips[0].type === "generator" ? clips[0] : null;
}

export const canSaveMotionTemplate = () => selectedMotionClip() !== null;

/**
 * Clip als eigene Vorlage speichern: Skript, Werte am Kopf (animierte Werte dort ausgewertet) und
 * Länge. `clipId` fehlt = der gewählte Clip.
 */
export async function saveMotionTemplate(
  name: string,
  clipId?: string,
): Promise<MotionTemplate | null> {
  const seq = selectRootSequence(useEditor.getState());
  const clip = clipId
    ? seq.tracks.flatMap((t) => t.clips).find((c) => c.id === clipId)
    : selectedMotionClip();
  if (!clip || clip.type !== "generator" || !isMotionClip(clip)) return null;
  const script = clip.params[SCRIPT_PARAM]?.value;
  if (typeof script !== "string") return null;
  const core = coreIfLoaded();
  const playhead = useTransport.getState().playhead;
  const inside = playhead >= clip.start && playhead < clip.start + clip.duration;
  const at = inside ? sequenceToClip(clip, playhead) : 0;
  const values: Record<string, ParamValue> = {};
  for (const [k, p] of Object.entries(clip.params)) {
    if (k === SCRIPT_PARAM) continue;
    values[k] = core ? evaluateParam(core, p, p.value, at) : p.value;
  }
  const tpl: MotionTemplate = {
    id: newId("mt"),
    label: { de: name, en: name },
    duration: Math.round((clip.duration / FLICKS_PER_SECOND) * 1000) / 1000,
    script,
    values,
  };
  await loadMotionTemplates();
  await persist([...useMotionTemplates.getState().templates, tpl]);
  return tpl;
}

export function removeMotionTemplate(id: string): void {
  void persist(useMotionTemplates.getState().templates.filter((t) => t.id !== id));
}
