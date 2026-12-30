import { create } from "zustand";
import { useUi } from "../app/ui-store";
import { startEdgeAutoScroll } from "../ui/edge-auto-scroll";
import type { MediaAsset, Sequence } from "@vx/shared-types";
import { lockCursor } from "../ui/drag-cursor";
import type { EditCommand } from "./command";
import { insertMediaClip } from "./commands/timeline";
import { dispatchMediaInsert } from "./media-insert";
import { previewCommand } from "./preview-command";
import { useEditor } from "./store";
import { hitTracks, laneRects } from "./track-hit";

/**
 * Ziehen von Medien aus dem Pool in die Timeline – mit Pointer-Events statt HTML5-Drag&Drop
 * (das belegt Tauri für Datei-Drops aus dem Explorer). Die Timeline wird nur über
 * DOM-Attribute gefunden, damit Pool und Timeline nichts voneinander importieren:
 * - `data-timeline-lanes` + `data-px-per-second` auf dem Container der Spuren,
 * - `data-track-id` + `data-track-kind` auf jeder Spur,
 * - `data-timeline-scroll` + `data-lane-left` auf dem Scrollbereich (Auto-Scroll am Rand).
 */
export interface DropTarget {
  trackId: string | null;
  /** Neue Spur an dieser Stelle in `sequence.tracks` (Rand einer Spur bzw. darüber/darunter). */
  newTrackAt?: number;
  /** Einfügelinie der neuen Spur (Bildschirm-y). */
  lineY?: number;
  /** Zeit unter dem Mauszeiger in Flicks. */
  at: number;
}

interface MediaDragState {
  mediaId: string | null;
  x: number;
  y: number;
  target: DropTarget | null;
  /** Sequenz, wie sie nach dem Loslassen aussähe (der neue Clip heißt `GHOST_IDS.video|audio`). */
  result: Sequence | null;
}

export const GHOST_IDS = { video: "drag-preview", audio: "drag-preview-audio" };

export const useMediaDrag = create<MediaDragState>()(() => ({
  mediaId: null,
  x: 0,
  y: 0,
  target: null,
  result: null,
}));

/** Wie weit sich die Maus bewegen muss, bevor aus einem Klick ein Ziehen wird. */
const DRAG_THRESHOLD = 4;

function findTarget(mediaId: string, x: number, y: number): DropTarget | null {
  const lanes = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-timeline-lanes]");
  if (!lanes) return null;
  const { project } = useEditor.getState();
  const seq = project.sequences[project.rootSequenceId];
  const asset = project.media[mediaId] as MediaAsset | undefined;
  const kind = asset?.kind === "audio" ? "audio" : "video";
  const laneLeft = Number(
    lanes.closest<HTMLElement>("[data-timeline-scroll]")?.dataset.laneLeft ?? 0,
  );
  const left = lanes.getBoundingClientRect().left + laneLeft;
  const seconds = Math.max(0, (x - left) / Number(lanes.dataset.pxPerSecond));
  // Leere Timeline: überall ablegen heißt „auf die Hauptspur“.
  const empty = seq.tracks.every((t) => t.clips.length === 0);
  const hit = empty ? null : hitTracks(y, kind, laneRects(lanes), seq);
  return {
    trackId: hit?.trackId ?? null,
    newTrackAt: hit?.newTrackAt,
    lineY: hit?.lineY,
    at: Math.round(seconds * 705_600_000),
  };
}

function dropCommand(mediaId: string, target: DropTarget, ids?: typeof GHOST_IDS): EditCommand {
  const { magnetic, autoFormat } = useUi.getState();
  return insertMediaClip({
    sequenceId: useEditor.getState().project.rootSequenceId,
    mediaId,
    trackId: target.trackId,
    newTrackAt: target.newTrackAt,
    at: target.at,
    magnetic,
    matchFormat: autoFormat,
    ids,
  });
}

/** Am `pointerdown` einer Medienkachel aufrufen. */
export function beginMediaDrag(mediaId: string, e: PointerEvent): void {
  if (e.button !== 0) return;
  const startX = e.clientX;
  const startY = e.clientY;
  let dragging = false;
  let last = { x: startX, y: startY };
  let unlock: (() => void) | null = null;
  const show = () => {
    const target = findTarget(mediaId, last.x, last.y);
    const { project } = useEditor.getState();
    const result = target
      ? previewCommand(project, dropCommand(mediaId, target, GHOST_IDS)).sequences[
          project.rootSequenceId
        ]
      : null;
    useMediaDrag.setState({ mediaId, x: last.x, y: last.y, target, result });
  };
  const scroller = document.querySelector<HTMLElement>("[data-timeline-scroll]");
  const autoScroll = scroller
    ? startEdgeAutoScroll(scroller, Number(scroller.dataset.laneLeft ?? 0), show)
    : null;

  const onMove = (ev: PointerEvent) => {
    if (!dragging && Math.hypot(ev.clientX - startX, ev.clientY - startY) < DRAG_THRESHOLD) return;
    if (!dragging) unlock = lockCursor("grabbing");
    dragging = true;
    last = { x: ev.clientX, y: ev.clientY };
    show();
    autoScroll?.update(ev.clientX, ev.clientY);
  };
  const finish = (ev: PointerEvent, cancelled: boolean) => {
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onCancel);
    window.removeEventListener("keydown", onKey);
    autoScroll?.stop();
    unlock?.();
    const target = dragging && !cancelled ? findTarget(mediaId, ev.clientX, ev.clientY) : null;
    useMediaDrag.setState({ mediaId: null, target: null, result: null });
    if (target) dispatchMediaInsert(dropCommand(mediaId, target));
  };
  const onUp = (ev: PointerEvent) => finish(ev, false);
  const onCancel = (ev: PointerEvent) => finish(ev, true);
  const onKey = (ev: KeyboardEvent) => {
    if (ev.key === "Escape") finish(new PointerEvent("pointerup"), true);
  };
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", onCancel);
  window.addEventListener("keydown", onKey);
}
