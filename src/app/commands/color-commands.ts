import {
  ArrowUpCircle,
  Layers,
  Palette,
  Pipette,
  RotateCcw,
  Scissors,
  Trash2,
  Wand2,
} from "lucide-react";
import { colorTarget } from "../../editor/color-actions";
import { addGradeLayer, gradeLayers, removeGradeLayer } from "../../editor/commands/grade";
import { setClipParams } from "../../editor/commands/params";
import {
  activeGradeLayer,
  autoGrade,
  canProbe,
  gradeRefOf,
  isLegacyLayer,
  upgradeGradeProcess,
} from "../../editor/grade-actions";
import { newId } from "../../editor/new-project";
import { selectRootSequence, useEditor } from "../../editor/store";
import { defaultParams } from "../../engine/effects";
import { useUi, type PipetteTarget } from "../ui-store";
import type { AppCommand, Binding } from "./types";

const key = (...chords: string[]): Binding[] => chords.map((chord) => ({ kind: "key", chord }));
const inEditor = () => useUi.getState().view === "editor";
const hasGradeTarget = () => inEditor() && colorTarget() !== null;

function togglePipette(target: PipetteTarget): void {
  const ui = useUi.getState();
  ui.setPipetteTarget(target);
  ui.setPipette(ui.pipette === target ? null : target);
}

const pipette = (
  id: string,
  target: PipetteTarget,
  titleKey: string,
  legacyBlocks: boolean,
): AppCommand => ({
  id,
  titleKey,
  category: "color",
  context: "color",
  icon: Pipette,
  enabled: () =>
    inEditor() && canProbe(colorTarget()) && !(legacyBlocks && isLegacyLayer(colorTarget())),
  checked: () => useUi.getState().pipette === target,
  run: () => togglePipette(target),
});

/**
 * Befehle des Farb-Workspace (Kategorie „Farbe“, Tasten frei belegbar). Wirken auf den gewählten
 * Video- bzw. Anpassungsclip und dessen gewählte Grade-Ebene.
 */
export const COLOR_COMMANDS: AppCommand[] = [
  {
    id: "workspace.edit",
    titleKey: "cmd.workspace.edit",
    category: "color",
    context: "global",
    icon: Scissors,
    defaultBindings: key("Alt+1"),
    enabled: inEditor,
    checked: () => useUi.getState().workspace === "edit",
    run: () => useUi.getState().setWorkspace("edit"),
  },
  {
    id: "workspace.color",
    titleKey: "cmd.workspace.color",
    category: "color",
    context: "global",
    icon: Palette,
    defaultBindings: key("Alt+2"),
    enabled: inEditor,
    checked: () => useUi.getState().workspace === "color",
    run: () => useUi.getState().setWorkspace("color"),
  },
  {
    id: "color.openWorkspace",
    titleKey: "cmd.color.openWorkspace",
    category: "color",
    context: "global",
    icon: Palette,
    enabled: hasGradeTarget,
    run: () => useUi.getState().setWorkspace("color"),
  },
  {
    id: "color.auto",
    titleKey: "cmd.color.auto",
    category: "color",
    context: "color",
    icon: Wand2,
    enabled: () => inEditor() && canProbe(colorTarget()),
    run: async () => {
      await autoGrade();
    },
  },
  pipette("color.pipetteWhiteBalance", "grade-wb", "cmd.color.pipetteWhiteBalance", true),
  pipette("color.pipetteBlackPoint", "grade-black", "cmd.color.pipetteBlackPoint", true),
  pipette("color.pipetteWhitePoint", "grade-white", "cmd.color.pipetteWhitePoint", true),
  {
    id: "color.addLayer",
    titleKey: "cmd.color.addLayer",
    category: "color",
    context: "color",
    icon: Layers,
    enabled: hasGradeTarget,
    run: () => {
      const clip = colorTarget();
      if (!clip) return;
      const seq = selectRootSequence(useEditor.getState());
      const { dispatch } = useEditor.getState();
      // Ohne Ebene gibt es die erste nur gedanklich – beide anlegen, damit „+“ eine zweite ergibt.
      if (gradeLayers(clip).length === 0) dispatch(addGradeLayer(seq.id, clip.id, newId("e")));
      const id = newId("e");
      dispatch(addGradeLayer(seq.id, clip.id, id));
      useUi.getState().setGradeLayer(id);
    },
  },
  {
    id: "color.removeLayer",
    titleKey: "cmd.color.removeLayer",
    category: "color",
    context: "color",
    icon: Trash2,
    enabled: () => {
      const clip = colorTarget();
      return inEditor() && clip !== null && activeGradeLayer(clip) !== undefined;
    },
    run: () => {
      const clip = colorTarget();
      const layer = clip ? activeGradeLayer(clip) : undefined;
      if (!clip || !layer) return;
      const seq = selectRootSequence(useEditor.getState());
      useEditor.getState().dispatch(removeGradeLayer(seq.id, clip.id, layer.id));
      useUi.getState().setGradeLayer(null);
    },
  },
  {
    id: "color.resetLayer",
    titleKey: "cmd.color.resetLayer",
    category: "color",
    context: "color",
    icon: RotateCcw,
    enabled: () => {
      const clip = colorTarget();
      return inEditor() && clip !== null && activeGradeLayer(clip) !== undefined;
    },
    run: () => {
      const clip = colorTarget();
      const layer = clip ? activeGradeLayer(clip) : undefined;
      if (!clip || !layer) return;
      const seq = selectRootSequence(useEditor.getState());
      // Name und Verfahren bleiben; alles andere (auch Keyframes) auf Standard.
      useEditor.getState().dispatch({
        labelKey: "commands.resetGradeLayer",
        apply(draft) {
          for (const track of draft.sequences[seq.id]?.tracks ?? []) {
            const c = track.clips.find((x) => x.id === clip.id);
            const e = c?.effects.find((x) => x.id === layer.id);
            if (!e) continue;
            const keep = { name: e.params.name, process: e.params.process };
            e.params = { ...defaultParams("core.grade") };
            if (keep.name) e.params.name = keep.name;
            if (keep.process) e.params.process = keep.process;
          }
        },
      });
    },
  },
  {
    id: "color.upgradeProcess",
    titleKey: "cmd.color.upgradeProcess",
    category: "color",
    context: "color",
    icon: ArrowUpCircle,
    enabled: () => inEditor() && isLegacyLayer(colorTarget()),
    run: upgradeGradeProcess,
  },
  {
    id: "color.toggleLayer",
    titleKey: "cmd.color.toggleLayer",
    category: "color",
    context: "color",
    icon: Layers,
    enabled: () => {
      const clip = colorTarget();
      return inEditor() && clip !== null && activeGradeLayer(clip) !== undefined;
    },
    checked: () => {
      const clip = colorTarget();
      return clip ? activeGradeLayer(clip)?.enabled !== false : false;
    },
    run: () => {
      const clip = colorTarget();
      const layer = clip ? activeGradeLayer(clip) : undefined;
      if (!clip || !layer) return;
      const seq = selectRootSequence(useEditor.getState());
      const enabled = !layer.enabled;
      useEditor.getState().dispatch({
        labelKey: "commands.toggleEffect",
        apply(draft) {
          for (const track of draft.sequences[seq.id]?.tracks ?? []) {
            const e = track.clips
              .find((x) => x.id === clip.id)
              ?.effects.find((x) => x.id === layer.id);
            if (e) e.enabled = enabled;
          }
        },
      });
    },
  },
];

/** Wert(e) der gewählten Ebene setzen – für Knöpfe ohne eigenen Regler. */
export function setActiveGradeValues(values: Parameters<typeof setClipParams>[3]): void {
  const clip = colorTarget();
  if (!clip) return;
  const seq = selectRootSequence(useEditor.getState());
  useEditor
    .getState()
    .dispatch(setClipParams(seq.id, clip.id, gradeRefOf(activeGradeLayer(clip)), values));
}
