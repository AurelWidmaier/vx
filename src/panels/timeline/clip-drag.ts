import type { Clip, ProjectFile, Sequence } from "@vx/shared-types";
import { produce } from "immer";
import { create } from "zustand";
import { useUi } from "../../app/ui-store";
import { clampTrim, moveClips, trimClip, withLinked, type Edge } from "../../editor/commands/clips";
import { allMarkerTimes } from "../../editor/commands/markers";
import { clipEnd, isAdjustmentClip, mainTrack } from "../../editor/commands/timeline";
import { selectRootSequence, useEditor } from "../../editor/store";
import { FLICKS_PER_SECOND, frameToFlicks } from "../../editor/time";
import { usePlayerPreview, useTransport } from "../../editor/transport";
import { startEdgeAutoScroll } from "../../ui/edge-auto-scroll";
import { snapDelta } from "./snapping";
import { useTimelineView } from "./view-store";

/**
 * Verschieben und Trimmen von Clips in der Timeline. Während des Ziehens ändert sich nur eine
 * Vorschau; erst beim Loslassen entsteht EIN Befehl (= ein Undo-Schritt).
 */
/** Gemeinsam für beide Arten: Einrastpunkt (Hilfslinie) und Mauszeiger (Tooltip). */
interface DragInfo {
  ids: string[];
  delta: number;
  snapAt: number | null;
  pointer: { x: number; y: number };
}

export type ClipPreview =
  | (DragInfo & { kind: "move"; primaryId: string; targetTrackId: string | null })
  | (DragInfo & { kind: "trim"; clipId: string; edge: Edge; duration: number });

export const useClipPreview = create<{ preview: ClipPreview | null }>()(() => ({ preview: null }));

/** Greifzone an den Clip-Kanten für das Trimmen (bei schmalen Clips höchstens ein Drittel). */
export const EDGE_PX = 12;
/** Erst ab dieser Mausbewegung wird aus einem Klick ein Ziehen. */
const DRAG_THRESHOLD = 4;

/** Einrastziele: Anfang, Abspielkopf, Marker und die Kanten aller anderen Clips. */
function snapTargets(seq: Sequence, exclude: Set<string>): number[] {
  const targets = [0, useTransport.getState().playhead, ...allMarkerTimes(seq)];
  for (const t of seq.tracks) {
    for (const c of t.clips) if (!exclude.has(c.id)) targets.push(c.start, clipEnd(c));
  }
  return targets;
}

/**
 * Der Player zeigt beim Trimmen das Bild an der neuen Kante: erstes Bild bei „start“, letztes bei
 * „end“. Dafür wird der Trim nur gerechnet (kein Befehl, kein Undo) und als Projektstand übergeben.
 */
function showTrimEdge(
  project: ProjectFile,
  seqId: string,
  clipId: string,
  edge: Edge,
  delta: number,
  magnetic: boolean,
  linked: boolean,
): void {
  const next = produce(project, (draft) => {
    trimClip({ sequenceId: seqId, clipId, edge, delta, magnetic, linked }).apply(draft);
  });
  const seq = next.sequences[seqId];
  const clip = seq.tracks.flatMap((t) => t.clips).find((c) => c.id === clipId);
  if (!clip) return;
  const lastFrame = frameToFlicks(1, seq.format.frameRate);
  const time = edge === "start" ? clip.start : Math.max(clip.start, clipEnd(clip) - lastFrame);
  usePlayerPreview.setState({ frame: { project: next, time } });
}

function trackKindAt(x: number, y: number): { id: string; kind: string } | null {
  const lane = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-track-id]");
  if (!lane?.dataset.trackId) return null;
  return { id: lane.dataset.trackId, kind: lane.dataset.trackKind ?? "" };
}

/** Auswahl beim Anklicken: Clip samt verknüpften Partnern; Strg/Cmd schaltet hinzu/weg. */
function selectOnPress(seq: Sequence, clip: Clip, additive: boolean): string[] {
  const { selectedClips, setSelectedClips, setSelectedMedia } = useUi.getState();
  const group = withLinked(seq, [clip.id], useUi.getState().linked);
  setSelectedMedia([]);
  if (additive) {
    const has = selectedClips.includes(clip.id);
    const next = has
      ? selectedClips.filter((id) => !group.includes(id))
      : [...new Set([...selectedClips, ...group])];
    setSelectedClips(next);
    return next;
  }
  if (selectedClips.includes(clip.id)) return selectedClips; // Mehrfachauswahl gemeinsam ziehen
  setSelectedClips(group);
  return group;
}

export function beginClipPointer(
  e: PointerEvent,
  clip: Clip,
  trackKind: string,
  clipEl: HTMLElement,
): void {
  if (e.button !== 0) return;
  e.stopPropagation();
  const project = useEditor.getState().project;
  const seq = selectRootSequence(useEditor.getState());
  const rect = clipEl.getBoundingClientRect();
  const offset = e.clientX - rect.left;
  const zone = Math.min(EDGE_PX, rect.width / 3);
  const edge: Edge | null = offset < zone ? "start" : rect.right - e.clientX < zone ? "end" : null;

  const selection = selectOnPress(seq, clip, e.ctrlKey || e.metaKey);
  if (!selection.includes(clip.id)) return; // gerade abgewählt

  const startX = e.clientX;
  const startY = e.clientY;
  // Auto-Scroll am Rand: der Scrollweg zählt zur Mausbewegung, der Clip bleibt unter der Maus.
  const scroller = clipEl.closest<HTMLElement>("[data-timeline-scroll]");
  const startScroll = scroller?.scrollLeft ?? 0;
  const pxPerSecond = useTimelineView.getState().pxPerSecond;
  const magnetic = useUi.getState().magnetic;
  const linked = useUi.getState().linked;
  const snapping = useUi.getState().snapping;
  let active = false;

  const ids = edge ? withLinked(seq, [clip.id], linked) : selection;
  const exclude = new Set(ids);
  const targets = snapTargets(seq, exclude);
  // Player höchstens einmal pro Bild nachführen (der Projektstand wird dafür serialisiert).
  let edgeFrame = 0;
  let edgeDelta: number | null = null;

  let last: { x: number; y: number; altKey: boolean } | null = null;
  const autoScroll = scroller
    ? startEdgeAutoScroll(scroller, Number(scroller.dataset.laneLeft ?? 0), () => {
        if (last) update(last.x, last.y, last.altKey);
      })
    : null;

  const onMove = (ev: PointerEvent) => {
    if (!active && Math.hypot(ev.clientX - startX, ev.clientY - startY) < DRAG_THRESHOLD) return;
    active = true;
    last = { x: ev.clientX, y: ev.clientY, altKey: ev.altKey };
    update(ev.clientX, ev.clientY, ev.altKey);
    autoScroll?.update(ev.clientX, ev.clientY);
  };

  const update = (x: number, y: number, altKey: boolean) => {
    const scrolled = (scroller?.scrollLeft ?? 0) - startScroll;
    const raw = ((x - startX + scrolled) / pxPerSecond) * FLICKS_PER_SECOND;
    // Einrasten aus (Schalter) oder Alt gedrückt: frei, nur bildgenau.
    const free = !snapping || altKey;
    const pointer = { x, y };
    if (edge) {
      const point = edge === "start" ? clip.start : clipEnd(clip);
      const snap = free ? { delta: raw, at: null } : snapDelta(raw, [point], targets, pxPerSecond);
      const delta = clampTrim(project, seq, clip.id, edge, snap.delta, magnetic, linked);
      // Hilfslinie nur, wenn die Begrenzung den eingerasteten Wert nicht verändert hat.
      const snapAt = delta === snap.delta ? snap.at : null;
      const duration = clip.duration + (edge === "end" ? delta : -delta);
      useClipPreview.setState({
        preview: { kind: "trim", ids, clipId: clip.id, edge, delta, duration, snapAt, pointer },
      });
      if (delta !== edgeDelta) {
        edgeDelta = delta;
        edgeFrame ||= requestAnimationFrame(() => {
          edgeFrame = 0;
          if (edgeDelta !== null)
            showTrimEdge(project, seq.id, clip.id, edge, edgeDelta, magnetic, linked);
        });
      }
    } else {
      const snap = free
        ? { delta: raw, at: null }
        : snapDelta(raw, [clip.start, clipEnd(clip)], targets, pxPerSecond);
      const over = trackKindAt(x, y);
      // Anpassungsclips nie auf die Hauptspur (sie bleiben dann auf ihrer Spur).
      const toMain = over !== null && over.id === mainTrack(seq)?.id && isAdjustmentClip(clip);
      const targetTrackId = over && over.kind === trackKind && !toMain ? over.id : null;
      useClipPreview.setState({
        preview: {
          kind: "move",
          ids,
          primaryId: clip.id,
          delta: snap.delta,
          targetTrackId,
          snapAt: snap.at,
          pointer,
        },
      });
    }
  };

  const finish = (commit: boolean) => {
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onCancel);
    window.removeEventListener("keydown", onKey);
    cancelAnimationFrame(edgeFrame);
    edgeDelta = null;
    autoScroll?.stop();
    const preview = useClipPreview.getState().preview;
    useClipPreview.setState({ preview: null });
    // Der Player kehrt zum Modell zurück – nach einem Befehl schon zum neuen Stand.
    const releasePlayer = () => usePlayerPreview.setState({ frame: null });
    if (!commit || !active || !preview) {
      releasePlayer();
      return;
    }
    const { dispatch } = useEditor.getState();
    if (preview.kind === "trim") {
      if (preview.delta !== 0) {
        dispatch(
          trimClip({
            sequenceId: seq.id,
            clipId: clip.id,
            edge: preview.edge,
            delta: preview.delta,
            magnetic,
            linked,
          }),
        );
      }
    } else {
      const sameTrack =
        preview.targetTrackId === null ||
        seq.tracks.some(
          (t) => t.id === preview.targetTrackId && t.clips.some((c) => c.id === clip.id),
        );
      if (preview.delta !== 0 || !sameTrack) {
        dispatch(
          moveClips({
            sequenceId: seq.id,
            clipIds: preview.ids,
            primaryId: preview.primaryId,
            delta: preview.delta,
            targetTrackId: sameTrack ? null : preview.targetTrackId,
            magnetic,
          }),
        );
      }
    }
    releasePlayer();
  };
  const onUp = () => finish(true);
  const onCancel = () => finish(false);
  const onKey = (ev: KeyboardEvent) => {
    if (ev.key === "Escape") finish(false);
  };
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", onCancel);
  window.addEventListener("keydown", onKey);
}
