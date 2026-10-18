import type { MarkerColor } from "@vx/shared-types";
import { i18n } from "../app/i18n";
import { useUi } from "../app/ui-store";
import type { MenuEntry } from "../ui/menu-store";
import { liveSelection } from "./clip-actions";
import {
  MARKER_COLORS,
  adjacentMarker,
  deleteMarkers,
  nextMarkerColor,
  toggleClipMarkers,
  toggleSequenceMarker,
  updateMarker,
  type MarkerRef,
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

/** Marker-Dialog öffnen, optional mit einem Marker im Fokus (Doppelklick auf Fähnchen/Dreieck). */
export function openMarkerList(focus?: MarkerRef): void {
  useUi.getState().setMarkerDialog({ focus: focus ?? null });
}

/** Kontextmenü eines Markers: Bearbeiten, Farbe, Löschen, Liste. */
export function markerMenuEntries(ref: MarkerRef, current: MarkerColor): MenuEntry[] {
  const { project, dispatch } = useEditor.getState();
  const sid = project.rootSequenceId;
  return [
    { label: i18n.t("markers.edit"), onSelect: () => openMarkerList(ref) },
    {
      kind: "submenu",
      label: i18n.t("markers.color"),
      items: MARKER_COLORS.map((color) => ({
        label: i18n.t(`markers.colors.${color}`),
        checked: color === current,
        onSelect: () => {
          dispatch(updateMarker(sid, ref, { color }));
          useUi.getState().setMarkerColor(color);
        },
      })),
    },
    { kind: "separator" },
    {
      label: i18n.t("markers.delete"),
      danger: true,
      onSelect: () => dispatch(deleteMarkers(sid, [ref])),
    },
  ];
}
