import { useUi } from "../app/ui-store";
import { liveSelection } from "./clip-actions";
import {
  adjacentMarker,
  nextMarkerColor,
  toggleClipMarkers,
  toggleSequenceMarker,
} from "./commands/markers";
import { clipEnd } from "./commands/timeline";
import { selectRootSequence, useEditor } from "./store";
import { useTransport } from "./transport";

/**
 * M: Marker am Abspielkopf. Sind Clips ausgewählt, die unter dem Kopf liegen, bekommen sie einen
 * Clip-Marker (eingebetteter Ton nicht – er gehört zum Videoclip), sonst die Sequenz. `newColor`
 * (Alt+M): vorher zur nächsten Farbe wechseln; sie bleibt für die folgenden Marker.
 */
export function addMarkerAtPlayhead(newColor: boolean): void {
  const ui = useUi.getState();
  if (newColor) ui.setMarkerColor(nextMarkerColor(ui.markerColor));
  const color = useUi.getState().markerColor;
  const { project, dispatch } = useEditor.getState();
  const seq = selectRootSequence(useEditor.getState());
  const t = useTransport.getState().playhead;
  const selected = new Set(liveSelection());
  const onClips = seq.tracks
    .flatMap((tr) => tr.clips)
    .filter(
      (c) =>
        selected.has(c.id) &&
        !(c.type === "media" && c.embedded === true) &&
        c.start <= t &&
        t < clipEnd(c),
    )
    .map((c) => c.id);
  dispatch(
    onClips.length > 0
      ? toggleClipMarkers(project.rootSequenceId, onClips, t, color)
      : toggleSequenceMarker(project.rootSequenceId, t, color),
  );
}

/** Umschalt+M / Strg+Umschalt+M: zum nächsten bzw. vorherigen Marker springen. */
export function jumpToMarker(dir: 1 | -1): boolean {
  const seq = selectRootSequence(useEditor.getState());
  const target = adjacentMarker(seq, useTransport.getState().playhead, dir);
  if (target === null) return false;
  useTransport.getState().setPlayhead(target);
  return true;
}
