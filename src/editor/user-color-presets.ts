import { setClipsLut } from "./commands/params";
import { create } from "zustand";
import { i18n } from "../app/i18n";
import { useUi } from "../app/ui-store";
import { coreIfLoaded } from "../engine/core";
import { paramSpec } from "../engine/effects";
import { evaluateParam } from "../engine/params";
import { colorPresetsIpc } from "../ipc/speed-presets";
import { toast } from "../ui/toast-store";
import { liveSelection } from "./clip-actions";
import {
  applyColorPreset,
  isColorEffect,
  parseColorPresets,
  presetFromClip,
  serializeColorPresets,
  type ColorPreset,
} from "./color-presets";
import { sequenceToClipMarker } from "./commands/markers";
import { clipEnd } from "./commands/timeline";
import { newId } from "./new-project";
import { selectRootSequence, useEditor } from "./store";
import { useTransport } from "./transport";

/** Namensdialog: Voreinstellung speichern (aus dem gewählten Clip) oder umbenennen. */
export type ColorPresetDialog = { mode: "save" } | { mode: "rename"; id: string; initial: string };

interface State {
  presets: ColorPreset[];
  dialog: ColorPresetDialog | null;
  setDialog(d: ColorPresetDialog | null): void;
}

/** Eigene Farb-Voreinstellungen – App-Konfiguration, jede Änderung sofort gespeichert. */
export const useColorPresets = create<State>()((set) => ({
  presets: [],
  dialog: null,
  setDialog: (dialog) => set({ dialog }),
}));

let loading: Promise<void> | null = null;

export function loadColorPresets(): Promise<void> {
  loading ??= colorPresetsIpc
    .read()
    .then((raw) => {
      useColorPresets.setState({ presets: raw ? (parseColorPresets(JSON.parse(raw)) ?? []) : [] });
    })
    .catch((err: unknown) => console.warn("Farb-Voreinstellungen nicht lesbar", err));
  return loading;
}

function persist(presets: ColorPreset[]): void {
  useColorPresets.setState({ presets });
  colorPresetsIpc
    .write(serializeColorPresets(presets))
    .catch((err: unknown) =>
      toast({ kind: "error", title: i18n.t("colorPresets.saveFailed"), message: String(err) }),
    );
}

/** Gewählte Videoclips (Ziel von Anwenden). */
function selectedVideo() {
  const ids = new Set(liveSelection());
  return selectRootSequence(useEditor.getState())
    .tracks.flatMap((t) => t.clips)
    .filter((c) => ids.has(c.id) && (c.type !== "media" || c.stream === "video"));
}

export const canSaveColorPreset = (): boolean =>
  selectedVideo().some((c) => c.effects.some((e) => isColorEffect(e.effectId)));

/** Neue Voreinstellung aus dem ersten gewählten Clip (Werte am Abspielkopf). */
export function saveColorPreset(name: string): void {
  const clip = selectedVideo().find((c) => c.effects.some((e) => isColorEffect(e.effectId)));
  if (!clip) return;
  const playhead = useTransport.getState().playhead;
  const at =
    playhead >= clip.start && playhead < clipEnd(clip)
      ? sequenceToClipMarker(clip, playhead)
      : null;
  const core = coreIfLoaded();
  const preset = presetFromClip(clip, newId("cp"), name, (effectId, param) =>
    evaluateParam(
      core,
      clip.effects.find((e) => e.effectId === effectId)?.params[param],
      paramSpec(effectId, param).default,
      at,
    ),
  );
  persist([...useColorPresets.getState().presets, preset]);
  toast({ kind: "success", title: i18n.t("colorPresets.saved", { name }), duration: 2500 });
}

export function renameColorPreset(id: string, name: string): void {
  persist(useColorPresets.getState().presets.map((p) => (p.id === id ? { ...p, name } : p)));
}

export function deleteColorPreset(id: string): void {
  persist(useColorPresets.getState().presets.filter((p) => p.id !== id));
}

/** Auf die gewählten Videoclips anwenden (ein Undo-Schritt); ohne Auswahl ein Hinweis. */
/** LUT-Kachel angeklickt: LUT auf die gewählten Video-/Anpassungsclips. */
export function applyLutToSelection(lut: string): void {
  const targets = selectedVideo().map((c) => c.id);
  if (targets.length === 0) {
    toast({ kind: "info", title: i18n.t("colorPresets.selectFirst"), duration: 3000 });
    return;
  }
  const { dispatch } = useEditor.getState();
  dispatch(setClipsLut(selectRootSequence(useEditor.getState()).id, targets, lut));
  useUi.getState().setSelectedClips(targets);
}

export function applyColorPresetToSelection(id: string): void {
  const preset = useColorPresets.getState().presets.find((p) => p.id === id);
  const targets = selectedVideo().map((c) => c.id);
  if (!preset) return;
  if (targets.length === 0) {
    toast({ kind: "info", title: i18n.t("colorPresets.selectFirst"), duration: 3000 });
    return;
  }
  const { dispatch } = useEditor.getState();
  const seq = selectRootSequence(useEditor.getState());
  dispatch(applyColorPreset(seq.id, targets, preset));
  useUi.getState().setSelectedClips(targets);
}
