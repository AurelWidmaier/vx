import type { Clip } from "@vx/shared-types";
import { useTranslation } from "react-i18next";
import { useUi } from "../../app/ui-store";
import { withLinked } from "../../editor/commands/clips";
import { clipMarkerToSequence, sequenceToClipMarker } from "../../editor/commands/markers";
import {
  EASING_PRESETS,
  clipEasingAt,
  clipKeyframeTimes,
  deleteClipKeyframes,
  moveClipKeyframes,
  setClipKeyframeEasing,
} from "../../editor/commands/params";
import { clipEnd } from "../../editor/commands/timeline";
import { selectRootSequence, useEditor } from "../../editor/store";
import { FLICKS_PER_SECOND, frameToFlicks, snapToFrame } from "../../editor/time";
import { useTransport } from "../../editor/transport";
import { openContextMenu } from "../../ui/menu-store";
import { SNAP_PX } from "./snapping";
import { useTimelineView } from "./view-store";

/** Erst ab dieser Mausbewegung wird aus dem Klick auf eine Raute ein Ziehen. */
const DRAG_THRESHOLD = 3;

/**
 * Keyframes eines Clips als Rauten (senkrecht mittig im Bildstreifen, an ihrer Zeit). Klick springt
 * hin, Ziehen verschiebt (Bildraster, rastet am Abspielkopf ein; ein Ziehen = ein Undo-Schritt),
 * Rechtsklick: Kurve ab diesem Keyframe oder löschen. Eingebetteter Ton zählt mit.
 */
export function ClipKeyframes({
  clip,
  partners,
  start,
  duration,
  toX,
}: {
  clip: Clip;
  partners: readonly Clip[];
  /** Angezeigte Lage (beim Ziehen/Trimmen des Clips schon verschoben). */
  start: number;
  duration: number;
  toX: (flicks: number) => number;
}) {
  const { t } = useTranslation();
  const show = useUi((s) => s.showKeyframes);
  if (!show) return null;

  const sequenceId = () => selectRootSequence(useEditor.getState()).id;

  const onPointerDown = (e: React.PointerEvent, kt: number) => {
    if (e.button !== 0) return;
    e.stopPropagation(); // nicht den Clip ziehen
    e.preventDefault();
    const seq = selectRootSequence(useEditor.getState());
    useUi.getState().setSelectedClips(withLinked(seq, [clip.id], useUi.getState().linked));
    const startX = e.clientX;
    const origin = clipMarkerToSequence(clip, kt);
    const pps = useTimelineView.getState().pxPerSecond;
    const rate = seq.format.frameRate;
    const lastFrame = clipEnd(clip) - frameToFlicks(1, rate);
    // Einrasten am Kopf, wie er beim Start stand: beim Ziehen wird der Kopf mitgeführt (Player zeigt
    // das Bild) – am mitgeführten Kopf würde die Raute sonst hängen bleiben.
    const playhead = useTransport.getState().playhead;
    let current = kt;
    let dragging = false;

    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      if (!dragging && Math.abs(dx) < DRAG_THRESHOLD) return;
      dragging = true;
      let at = origin + (dx / pps) * FLICKS_PER_SECOND;
      const snap = useUi.getState().snapping && !ev.altKey;
      at =
        snap && Math.abs(at - playhead) <= (SNAP_PX / pps) * FLICKS_PER_SECOND
          ? playhead
          : snapToFrame(at, rate);
      at = Math.min(lastFrame, Math.max(clip.start, at));
      const next = sequenceToClipMarker(clip, at);
      if (next === current) return;
      useEditor
        .getState()
        .dispatch(moveClipKeyframes(sequenceId(), clip.id, current, next, "drag"));
      current = next;
      useTransport.getState().setPlayhead(at); // Player zeigt das Bild an der neuen Stelle
    };
    const up = (ev: PointerEvent) => {
      // Die letzte Bewegung kann zusammengefasst erst nach dem Loslassen kommen → Endlage hier übernehmen.
      move(ev);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      if (dragging) useEditor.getState().endGesture();
      else useTransport.getState().setPlayhead(origin);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const onContextMenu = (e: React.MouseEvent, kt: number) => {
    e.stopPropagation();
    const seq = selectRootSequence(useEditor.getState());
    const current = clipEasingAt(seq, clip.id, kt);
    const { dispatch } = useEditor.getState();
    openContextMenu(e, [
      ...EASING_PRESETS.map((preset) => ({
        label: t(`keyframes.easing.${preset}`),
        checked: preset === current,
        onSelect: () => dispatch(setClipKeyframeEasing(seq.id, clip.id, kt, preset)),
      })),
      { kind: "separator" as const },
      {
        label: t("keyframes.delete"),
        danger: true,
        onSelect: () => dispatch(deleteClipKeyframes(seq.id, clip.id, kt)),
      },
    ]);
  };

  return (
    <>
      {clipKeyframeTimes(clip, partners).map((kt) => {
        const at = clipMarkerToSequence(clip, kt);
        if (at < start || at > start + duration) return null;
        return (
          <span
            key={kt}
            className="clip__keyframe"
            style={{ left: toX(at) - toX(start) }}
            title={t("keyframes.jump")}
            onPointerDown={(e) => onPointerDown(e, kt)}
            onContextMenu={(e) => onContextMenu(e, kt)}
          />
        );
      })}
    </>
  );
}
