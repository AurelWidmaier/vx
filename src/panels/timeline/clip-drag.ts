import type { Clip, Sequence } from "@vx/shared-types";
import { create } from "zustand";
import { useUi } from "../../app/ui-store";
import { clampTrim, moveClips, trimClip, withLinked, type Edge } from "../../editor/commands/clips";
import { clipEnd } from "../../editor/commands/timeline";
import { selectRootSequence, useEditor } from "../../editor/store";
import { FLICKS_PER_SECOND } from "../../editor/time";
import { useTransport } from "../../editor/transport";
import { useTimelineView } from "./view-store";

/**
 * Verschieben und Trimmen von Clips in der Timeline. Während des Ziehens ändert sich nur eine
 * Vorschau; erst beim Loslassen entsteht EIN Befehl (= ein Undo-Schritt).
 */
export type ClipPreview =
  | { kind: "move"; ids: string[]; primaryId: string; delta: number; targetTrackId: string | null }
  | { kind: "trim"; ids: string[]; edge: Edge; delta: number };

export const useClipPreview = create<{ preview: ClipPreview | null }>()(() => ({ preview: null }));

/** Einrast-Abstand in Bildschirmpixeln. */
const SNAP_PX = 8;
/** Greifzone an den Clip-Kanten für das Trimmen. */
export const EDGE_PX = 6;
const DRAG_THRESHOLD = 3;

function snapEdges(seq: Sequence, exclude: Set<string>): number[] {
  const edges = [0, useTransport.getState().playhead];
  for (const t of seq.tracks) {
    for (const c of t.clips) if (!exclude.has(c.id)) edges.push(c.start, clipEnd(c));
  }
  return edges;
}

/** Verschiebt `delta` so, dass eine der `points` (+delta) auf eine Kante einrastet. */
function snapDelta(delta: number, points: number[], edges: number[], pxPerSecond: number): number {
  const tolerance = (SNAP_PX / pxPerSecond) * FLICKS_PER_SECOND;
  let best = delta;
  let bestDist = tolerance;
  for (const p of points) {
    for (const e of edges) {
      const dist = Math.abs(p + delta - e);
      if (dist < bestDist) {
        bestDist = dist;
        best = e - p;
      }
    }
  }
  return best;
}

function trackKindAt(x: number, y: number): { id: string; kind: string } | null {
  const lane = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-track-id]");
  if (!lane?.dataset.trackId) return null;
  return { id: lane.dataset.trackId, kind: lane.dataset.trackKind ?? "" };
}

/** Auswahl beim Anklicken: Clip samt verknüpften Partnern; Strg/Cmd schaltet hinzu/weg. */
function selectOnPress(seq: Sequence, clip: Clip, additive: boolean): string[] {
  const { selectedClips, setSelectedClips, setSelectedMedia } = useUi.getState();
  const group = withLinked(seq, [clip.id]);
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
  const edge: Edge | null =
    offset < EDGE_PX ? "start" : rect.right - e.clientX < EDGE_PX ? "end" : null;

  const selection = selectOnPress(seq, clip, e.ctrlKey || e.metaKey);
  if (!selection.includes(clip.id)) return; // gerade abgewählt

  const startX = e.clientX;
  const startY = e.clientY;
  const pxPerSecond = useTimelineView.getState().pxPerSecond;
  const magnetic = useUi.getState().magnetic;
  const snapping = useUi.getState().snapping;
  let active = false;

  const ids = edge ? withLinked(seq, [clip.id]) : selection;
  const exclude = new Set(ids);
  const edges = snapEdges(seq, exclude);

  const onMove = (ev: PointerEvent) => {
    if (!active && Math.hypot(ev.clientX - startX, ev.clientY - startY) < DRAG_THRESHOLD) return;
    active = true;
    const raw = ((ev.clientX - startX) / pxPerSecond) * FLICKS_PER_SECOND;
    // Einrasten aus (Schalter) oder Alt gedrückt: frei, nur bildgenau.
    const snapTo = snapping && !ev.altKey ? edges : [];
    if (edge) {
      const point = edge === "start" ? clip.start : clipEnd(clip);
      const snapped = snapDelta(raw, [point], snapTo, pxPerSecond);
      const delta = clampTrim(project, seq, clip.id, edge, snapped, magnetic);
      useClipPreview.setState({ preview: { kind: "trim", ids, edge, delta } });
    } else {
      const delta = snapDelta(raw, [clip.start, clipEnd(clip)], snapTo, pxPerSecond);
      const over = trackKindAt(ev.clientX, ev.clientY);
      const targetTrackId = over && over.kind === trackKind ? over.id : null;
      useClipPreview.setState({
        preview: { kind: "move", ids, primaryId: clip.id, delta, targetTrackId },
      });
    }
  };

  const finish = (commit: boolean) => {
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onCancel);
    window.removeEventListener("keydown", onKey);
    const preview = useClipPreview.getState().preview;
    useClipPreview.setState({ preview: null });
    if (!commit || !active || !preview) return;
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
