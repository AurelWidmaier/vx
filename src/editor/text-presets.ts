import { invoke } from "@tauri-apps/api/core";
import type { Clip, ParamValue } from "@vx/shared-types";
import { create } from "zustand";
import looksFile from "../../presets/text-looks.json";
import { i18n } from "../app/i18n";
import { useUi } from "../app/ui-store";
import { coreIfLoaded } from "../engine/core";
import { paramSpec } from "../engine/effects";
import { evaluateParam } from "../engine/params";
import { toast } from "../ui/toast-store";
import { setGeneratorParams } from "./commands/params";
import { isTextClip, TEXT_GENERATOR } from "./commands/timeline";
import { sequenceToClip } from "../panels/inspector/clip-time";
import { newId } from "./new-project";
import { selectRootSequence, useEditor } from "./store";
import { useTransport } from "./transport";

type Values = Record<string, ParamValue>;

/** Aussehen eines Texts (ohne Inhalt, Schrift, Größe, Lage): was ein Look setzt bzw. zurücksetzt. */
export const LOOK_KEYS = [
  "color",
  "strokeOn",
  "strokeWidth",
  "strokeColor",
  "backgroundOn",
  "background",
  "backgroundColor",
  "backgroundRadius",
  "shadowOn",
  "shadowOpacity",
  "shadowColor",
  "shadowOffset",
  "shadowBlur",
  "glowOn",
  "glow",
  "glowColor",
  "glowRadius",
];

export interface TextLook {
  id: string;
  params: Values;
}

/** „Voreingestellter Stil“ (`presets/text-looks.json`, eigenes Design). */
export const TEXT_LOOKS = looksFile.looks as unknown as TextLook[];

/** Werte eines Looks: alle Aussehen-Werte auf Standard, darüber die des Looks. */
export function lookValues(look: TextLook): Values {
  const values: Values = {};
  for (const k of LOOK_KEYS) values[k] = paramSpec(TEXT_GENERATOR, k).default;
  return { ...values, ...look.params };
}

/** Gewählte Text-Clips (für Looks und Voreinstellungen). */
function selectedTextClips(): Clip[] {
  const selected = useUi.getState().selectedClips;
  return selectRootSequence(useEditor.getState())
    .tracks.flatMap((t) => t.clips)
    .filter((c) => selected.includes(c.id) && isTextClip(c));
}

/** Werte auf alle gewählten Text-Clips anwenden (ein Undo-Schritt je Clip). */
function applyToSelected(values: Values): void {
  const { dispatch } = useEditor.getState();
  const seq = selectRootSequence(useEditor.getState());
  for (const clip of selectedTextClips()) dispatch(setGeneratorParams(seq.id, clip.id, values));
}

export const applyLook = (look: TextLook) => applyToSelected(lookValues(look));

// ---------------------------------------------------------------------------
// Eigene Voreinstellungen (App-Konfiguration `text-presets.json`)

export interface TextPreset {
  id: string;
  name: string;
  /** Alle Text-Werte außer dem Inhalt. */
  params: Values;
}

interface PresetState {
  presets: TextPreset[];
  /** Namensdialog offen (Speichern). */
  dialog: boolean;
}

export const useTextPresets = create<PresetState>()(() => ({ presets: [], dialog: false }));

let loading: Promise<void> | null = null;

export function loadTextPresets(): Promise<void> {
  if (!("__TAURI_INTERNALS__" in window)) return Promise.resolve();
  loading ??= invoke<string | null>("read_text_presets")
    .then((raw) => {
      const parsed = raw ? (JSON.parse(raw) as { presets?: TextPreset[] }) : {};
      useTextPresets.setState({ presets: Array.isArray(parsed.presets) ? parsed.presets : [] });
    })
    .catch((err: unknown) => console.warn("Text-Voreinstellungen nicht lesbar", err));
  return loading;
}

function persist(presets: TextPreset[]): void {
  useTextPresets.setState({ presets });
  invoke("write_text_presets", { json: JSON.stringify({ version: 1, presets }, null, 1) }).catch(
    (err: unknown) =>
      toast({ kind: "error", title: i18n.t("textPresets.saveFailed"), message: String(err) }),
  );
}

export const canSaveTextPreset = () => selectedTextClips().length === 1;

/** Werte des gewählten Text-Clips am Kopf als Voreinstellung speichern (ohne Inhalt). */
export function saveTextPreset(name: string): void {
  const [clip] = selectedTextClips();
  if (!clip || clip.type !== "generator") return;
  const core = coreIfLoaded();
  const playhead = useTransport.getState().playhead;
  const inside = playhead >= clip.start && playhead < clip.start + clip.duration;
  const at = inside ? sequenceToClip(clip, playhead) : 0;
  const params: Values = {};
  for (const [k, p] of Object.entries(clip.params)) {
    if (k === "text") continue;
    params[k] = core ? evaluateParam(core, p, p.value, at) : p.value;
  }
  void loadTextPresets().then(() =>
    persist([...useTextPresets.getState().presets, { id: newId("tp"), name, params }]),
  );
}

export function removeTextPreset(id: string): void {
  persist(useTextPresets.getState().presets.filter((p) => p.id !== id));
}

/** Voreinstellung auf die gewählten Text-Clips anwenden (Inhalt bleibt). */
export const applyTextPreset = (preset: TextPreset) => applyToSelected(preset.params);
