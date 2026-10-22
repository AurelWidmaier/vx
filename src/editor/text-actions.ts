import type { Clip, ParamValue } from "@vx/shared-types";
import { useUi } from "../app/ui-store";
import stylesFile from "../../presets/text-styles.json";
import { insertTextClip, isTextClip } from "./commands/timeline";
import { newId } from "./new-project";
import { selectRootSequence, useEditor } from "./store";
import { FLICKS_PER_SECOND } from "./time";
import { useTransport } from "./transport";

/** Länge eines neuen Text-Clips. */
const TEXT_SECONDS = 3;

export interface TextStyle {
  id: string;
  label: { de: string; en: string };
  params: Record<string, ParamValue>;
}

/** Text-Vorlagen (`presets/text-styles.json`, eigenes Design). */
export const TEXT_STYLES = stylesFile.styles as unknown as TextStyle[];

/** Text-Clip am Kopf anlegen (Vorlage `styleId`) und auswählen. */
export function addTextClip(styleId = "default"): void {
  const style = TEXT_STYLES.find((s) => s.id === styleId) ?? TEXT_STYLES[0];
  addTextWithParams(style.params);
}

/** Text-Clip am Kopf mit diesen Werten anlegen (z. B. eigene Voreinstellung) und auswählen. */
export function addTextWithParams(params: Record<string, ParamValue>): void {
  const { dispatch } = useEditor.getState();
  const seq = selectRootSequence(useEditor.getState());
  const id = newId("c");
  dispatch(
    insertTextClip(
      seq.id,
      useTransport.getState().playhead,
      TEXT_SECONDS * FLICKS_PER_SECOND,
      id,
      params,
    ),
  );
  useUi.getState().setSelectedClips([id]);
}

/** Angezeigter Text eines Clips (für die Timeline). */
export function clipText(clip: Clip): string {
  if (!isTextClip(clip) || clip.type !== "generator") return "";
  const v = clip.params.text?.value;
  return typeof v === "string" ? v : "";
}
