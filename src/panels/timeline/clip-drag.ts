import type { Clip, ProjectFile, Sequence, TrackKind } from "@vx/shared-types";
import { create } from "zustand";
import { useUi } from "../../app/ui-store";
import type { EditCommand } from "../../editor/command";
import {
  clampRoll,
  clampSlide,
  clampSlip,
  clampTrim,
  isEmbedded,
  moveClips,
  neighborOf,
  rollEdit,
  slideClip,
  slipClip,
  trimClip,
  withLinked,
  type Edge,
} from "../../editor/commands/clips";
import { allMarkerTimes } from "../../editor/commands/markers";
import { clipEnd, isSourceless, mainTrack } from "../../editor/commands/timeline";
import { previewCommand } from "../../editor/preview-command";
import { selectRootSequence, useEditor } from "../../editor/store";
import { FLICKS_PER_SECOND, frameToFlicks } from "../../editor/time";
import { averageSpeed } from "../../editor/timemap";
import { hitTracks, laneRects, type TrackHit } from "../../editor/track-hit";
import { usePlayerPreview, useTransport } from "../../editor/transport";
import { lockCursor, type DragCursor } from "../../ui/drag-cursor";
import { startEdgeAutoScroll } from "../../ui/edge-auto-scroll";
import { snapDelta } from "./snapping";
import { useTimelineView } from "./view-store";

/**
 * Gesten auf Clips: Verschieben, Trimmen, Rollen, Slip, Slide. Während des Ziehens wird der Befehl nur
 * gerechnet (`previewCommand`) und die Timeline zeigt dessen ECHTES Ergebnis: Nachbarn rücken, nichts
 * liegt übereinander. Beim Loslassen entsteht genau dieser EINE Befehl (= ein Undo-Schritt).
 */

/** Ein gezogener Clip, der unter der Maus schwebt (die Lücke im Ergebnis zeigt den Landeplatz). */
export interface FloatingClip {
  clip: Clip;
  trackKind: TrackKind;
  /** Lage in der Zeilenfläche (px). */
  top: number;
  height: number;
}

export interface ClipPreview {
  kind: "move" | "trim" | "roll" | "slip" | "slide";
  /** Bewegte Clips (inkl. Partner). */
  ids: string[];
  /** Sequenz nach dem Loslassen. */
  result: Sequence;
  /** Zeit, an der eingerastet ist (Hilfslinie). */
  snapAt: number | null;
  pointer: { x: number; y: number };
  delta: number;
  /** Neue Cliplänge (nur Trimmen). */
  duration?: number;
  floating: FloatingClip[];
  /** Einfügelinie für eine neue Spur (px in der Zeilenfläche). */
  newTrackY: number | null;
}

export const useClipPreview = create<{ preview: ClipPreview | null }>()(() => ({ preview: null }));

/** Erst ab dieser Mausbewegung wird aus einem Klick ein Ziehen. */
const DRAG_THRESHOLD = 4;

/** Einrastziele: Anfang, Abspielkopf, Marker und die Kanten aller anderen Clips. */
function snapTargets(seq: Sequence, exclude: ReadonlySet<string>): number[] {
  const targets = [0, useTransport.getState().playhead, ...allMarkerTimes(seq)];
  for (const t of seq.tracks) {
    for (const c of t.clips) if (!exclude.has(c.id)) targets.push(c.start, clipEnd(c));
  }
  return targets;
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

/** Stand am Anfang einer Geste (das Modell ändert sich bis zum Loslassen nicht). */
interface Context {
  project: ProjectFile;
  seq: Sequence;
  magnetic: boolean;
  linked: boolean;
  pxPerSecond: number;
}

/** Mausposition relativ zum Start; `delta` = Zeitversatz inkl. Scrollweg. */
interface Pointer {
  x: number;
  y: number;
  dy: number;
  delta: number;
  /** Einrasten aus (Schalter) oder Alt gedrückt. */
  free: boolean;
}

interface Step {
  command: EditCommand | null;
  kind: ClipPreview["kind"];
  ids: string[];
  delta: number;
  snapAt?: number | null;
  duration?: number;
  /** Bild für den Player: Zeit im Ergebnis. */
  playerTime?(result: Sequence): number | null;
  floating?(result: Sequence): FloatingClip[];
  newTrackY?: number | null;
}

const context = (): Context => {
  const { magnetic, linked } = useUi.getState();
  return {
    project: useEditor.getState().project,
    seq: selectRootSequence(useEditor.getState()),
    magnetic,
    linked,
    pxPerSecond: useTimelineView.getState().pxPerSecond,
  };
};

const findClip = (seq: Sequence, id: string) =>
  seq.tracks.flatMap((t) => t.clips).find((c) => c.id === id);

/** Gemeinsamer Ablauf aller Gesten: Schwelle, Bildtakt, Auto-Scroll, Zeiger, Esc, Übernehmen. */
function runDrag(
  e: PointerEvent,
  el: HTMLElement,
  cursor: DragCursor,
  ctx: Context,
  compute: (p: Pointer) => Step,
): void {
  const scroller = el.closest<HTMLElement>("[data-timeline-scroll]");
  const startScroll = scroller?.scrollLeft ?? 0;
  const snapping = useUi.getState().snapping;
  let active = false;
  let unlock: (() => void) | null = null;
  let last = { x: e.clientX, y: e.clientY, alt: e.altKey };
  let command: EditCommand | null = null;
  let frame = 0;

  // Höchstens einmal pro Bild rechnen – Mäuse melden bis zu 1000 Bewegungen pro Sekunde.
  const update = () => {
    frame = 0;
    const scrolled = (scroller?.scrollLeft ?? 0) - startScroll;
    const step = compute({
      x: last.x,
      y: last.y,
      dy: last.y - e.clientY,
      delta: ((last.x - e.clientX + scrolled) / ctx.pxPerSecond) * FLICKS_PER_SECOND,
      free: !snapping || last.alt,
    });
    command = step.command;
    const project = step.command ? previewCommand(ctx.project, step.command) : ctx.project;
    const result = project.sequences[ctx.seq.id];
    useClipPreview.setState({
      preview: {
        kind: step.kind,
        ids: step.ids,
        result,
        snapAt: step.snapAt ?? null,
        pointer: { x: last.x, y: last.y },
        delta: step.delta,
        duration: step.duration,
        floating: step.floating?.(result) ?? [],
        newTrackY: step.newTrackY ?? null,
      },
    });
    const time = step.playerTime?.(result);
    if (time !== undefined && time !== null) {
      usePlayerPreview.setState({ frame: { project, time } });
    }
  };
  const schedule = () => (frame ||= requestAnimationFrame(update));
  const autoScroll = scroller
    ? startEdgeAutoScroll(scroller, Number(scroller.dataset.laneLeft ?? 0), schedule)
    : null;

  const onMove = (ev: PointerEvent) => {
    if (!active) {
      if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < DRAG_THRESHOLD) return;
      active = true;
      unlock = lockCursor(cursor);
    }
    last = { x: ev.clientX, y: ev.clientY, alt: ev.altKey };
    schedule();
    autoScroll?.update(ev.clientX, ev.clientY);
  };
  const finish = (commit: boolean) => {
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onCancel);
    window.removeEventListener("keydown", onKey, true);
    autoScroll?.stop();
    cancelAnimationFrame(frame);
    // Die letzte Bewegung kann noch auf ihr Bild warten – übernommen wird immer die Endlage.
    if (commit && active) update();
    unlock?.();
    useClipPreview.setState({ preview: null });
    if (commit && active && command) useEditor.getState().dispatch(command);
    // Der Player kehrt zum Modell zurück – nach einem Befehl schon zum neuen Stand.
    usePlayerPreview.setState({ frame: null });
  };
  const onUp = (ev: PointerEvent) => {
    if (active) last = { x: ev.clientX, y: ev.clientY, alt: ev.altKey };
    finish(true);
  };
  const onCancel = () => finish(false);
  const onKey = (ev: KeyboardEvent) => {
    if (ev.key !== "Escape") return;
    ev.stopPropagation();
    finish(false);
  };
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", onCancel);
  window.addEventListener("keydown", onKey, true);
}

// ---------------------------------------------------------------------------
// Verschieben
// ---------------------------------------------------------------------------

/** Clip anfassen: auswählen und verschieben. */
export function beginMove(e: PointerEvent, clip: Clip, trackKind: TrackKind, el: HTMLElement) {
  if (e.button !== 0) return;
  e.stopPropagation();
  const ctx = context();
  const { seq, magnetic } = ctx;
  const ids = selectOnPress(seq, clip, e.ctrlKey || e.metaKey);
  if (!ids.includes(clip.id)) return; // gerade abgewählt
  const rows = el.closest<HTMLElement>("[data-timeline-lanes]");
  if (!rows) return;

  const idSet = new Set(ids);
  const targets = snapTargets(seq, idSet);
  const main = mainTrack(seq);
  const ownTrack = seq.tracks.find((t) => t.clips.some((c) => c.id === clip.id));
  const laneLeft = Number(el.closest<HTMLElement>("[data-timeline-scroll]")?.dataset.laneLeft ?? 0);
  // Spurlagen in der Zeilenfläche: bleiben während der Geste gleich (die Zeilen ändern sich nicht).
  const rowsTop = rows.getBoundingClientRect().top;
  const lanes = new Map(laneRects(rows).map((l) => [l.id, l]));
  const moving = seq.tracks.flatMap((t) => {
    const lane = lanes.get(t.id);
    if (!lane || t.locked) return [];
    return t.clips
      .filter((c) => idSet.has(c.id) && !isEmbedded(c))
      .map((c) => ({
        clip: c,
        trackKind: t.kind,
        top: lane.top - rowsTop,
        height: lane.bottom - lane.top,
      }));
  });

  /** Zielspur unter der Maus; Clips ohne Quelle nie auf die Hauptspur. */
  const hitAt = (y: number): TrackHit | null => {
    const hit = hitTracks(y, trackKind, laneRects(rows), seq);
    if (!hit || (hit.trackId === main?.id && isSourceless(clip))) return null;
    // Allein auf seiner Spur und direkt daneben „neu einfügen“ hieße: nichts ändert sich.
    const own = ownTrack ? seq.tracks.indexOf(ownTrack) : -1;
    const beside = hit.newTrackAt === own || hit.newTrackAt === own + 1;
    if (beside && ownTrack !== main && ownTrack?.clips.length === 1) return null;
    return hit;
  };

  runDrag(e, el, "grabbing", ctx, (p) => {
    const snap = p.free
      ? { delta: p.delta, at: null }
      : snapDelta(p.delta, [clip.start, clipEnd(clip)], targets, ctx.pxPerSecond);
    const hit = hitAt(p.y);
    const destination = hit ? (hit.trackId ?? null) : (ownTrack?.id ?? null);
    const toMain = magnetic && destination !== null && destination === main?.id;
    const x = p.x - rows.getBoundingClientRect().left - laneLeft;
    // Auf der magnetischen Hauptspur zählt nur die Reihenfolge, Einrasten hätte keine Bedeutung.
    const delta = toMain ? p.delta : snap.delta;
    const minStart = Math.min(...moving.map((m) => m.clip.start));
    const shown = Math.max(-minStart, delta);
    return {
      kind: "move",
      ids,
      delta: shown,
      snapAt: toMain ? null : snap.at,
      command: moveClips({
        sequenceId: seq.id,
        clipIds: ids,
        primaryId: clip.id,
        delta,
        targetTrackId: hit?.trackId ?? null,
        newTrackAt: hit?.newTrackAt,
        insertAt: Math.max(0, (x / ctx.pxPerSecond) * FLICKS_PER_SECOND),
        magnetic,
      }),
      newTrackY: hit?.lineY === undefined ? null : hit.lineY - rows.getBoundingClientRect().top,
      floating: (result) =>
        moving.map((m) => {
          // Feste Zielspur: der Clip liegt genau in ihr. Neue Spur/Umordnen: er folgt der Maus.
          const track = result.tracks.find((t) => t.clips.some((c) => c.id === m.clip.id));
          const lane = track && lanes.get(track.id);
          const top = lane && !toMain ? lane.top - rowsTop : m.top + p.dy;
          return { ...m, clip: { ...m.clip, start: m.clip.start + shown }, top };
        }),
    };
  });
}

// ---------------------------------------------------------------------------
// Trimmen, Rollen, Slip, Slide
// ---------------------------------------------------------------------------

/** Kante ziehen. Der Player zeigt das Bild an der neuen Kante (erstes bzw. letztes des Clips). */
export function beginTrim(e: PointerEvent, clipId: string, edge: Edge, el: HTMLElement): void {
  if (e.button !== 0) return;
  e.stopPropagation();
  const ctx = context();
  const { project, seq, magnetic, linked } = ctx;
  const clip = findClip(seq, clipId);
  if (!clip) return;
  selectOnPress(seq, clip, false);
  const ids = withLinked(seq, [clipId], linked);
  const targets = snapTargets(seq, new Set(ids));
  const point = edge === "start" ? clip.start : clipEnd(clip);
  const frame = frameToFlicks(1, seq.format.frameRate);
  runDrag(e, el, edge === "start" ? "trim-start" : "trim-end", ctx, (p) => {
    const snap = p.free
      ? { delta: p.delta, at: null }
      : snapDelta(p.delta, [point], targets, ctx.pxPerSecond);
    const delta = clampTrim(project, seq, clipId, edge, snap.delta, magnetic, linked);
    return {
      kind: "trim",
      ids,
      delta,
      duration: clip.duration + (edge === "end" ? delta : -delta),
      // Hilfslinie nur, wenn die Begrenzung den eingerasteten Wert nicht verändert hat.
      snapAt: delta === snap.delta ? snap.at : null,
      command:
        delta === 0
          ? null
          : trimClip({ sequenceId: seq.id, clipId, edge, delta, magnetic, linked }),
      playerTime: (result) => {
        const c = findClip(result, clipId);
        if (!c) return null;
        return edge === "start" ? c.start : Math.max(c.start, clipEnd(c) - frame);
      },
    };
  });
}

/** Schnitt zwischen `leftId` und seinem rechten Nachbarn verschieben. */
export function beginRoll(e: PointerEvent, leftId: string, el: HTMLElement): void {
  if (e.button !== 0) return;
  e.stopPropagation();
  const ctx = context();
  const { project, seq, linked } = ctx;
  const left = findClip(seq, leftId);
  const right = neighborOf(seq, leftId, "end");
  if (!left || !right) return;
  const ids = withLinked(seq, [leftId, right.id], linked);
  useUi.getState().setSelectedClips(ids);
  const targets = snapTargets(seq, new Set(ids));
  runDrag(e, el, "roll", ctx, (p) => {
    const snap = p.free
      ? { delta: p.delta, at: null }
      : snapDelta(p.delta, [right.start], targets, ctx.pxPerSecond);
    const delta = clampRoll(project, seq, leftId, snap.delta, linked);
    return {
      kind: "roll",
      ids,
      delta,
      snapAt: delta === snap.delta ? snap.at : null,
      command: delta === 0 ? null : rollEdit({ sequenceId: seq.id, leftId, delta, linked }),
      playerTime: () => right.start + delta,
    };
  });
}

/** Trimmen-Werkzeug auf dem Clip: anderer Quellausschnitt (Slip) bzw. am Kopf Slide. */
export function beginSlip(e: PointerEvent, clip: Clip, el: HTMLElement): void {
  if (e.button !== 0) return;
  e.stopPropagation();
  const ctx = context();
  const { project, seq, linked } = ctx;
  selectOnPress(seq, clip, false);
  const ids = withLinked(seq, [clip.id], linked);
  // Bild folgt der Maus: nach rechts ziehen holt früheres Material (umgekehrt bei „rückwärts“).
  const reversed = clip.type === "media" && clip.reversed === true;
  const factor = averageSpeed(clip) * (reversed ? 1 : -1);
  runDrag(e, el, "slip", ctx, (p) => {
    const delta = clampSlip(project, seq, clip.id, p.delta * factor, linked);
    return {
      kind: "slip",
      ids,
      delta,
      command:
        delta === 0 ? null : slipClip({ sequenceId: seq.id, clipId: clip.id, delta, linked }),
      playerTime: () => clip.start,
    };
  });
}

export function beginSlide(e: PointerEvent, clip: Clip, el: HTMLElement): void {
  if (e.button !== 0) return;
  e.stopPropagation();
  const ctx = context();
  const { project, seq, linked } = ctx;
  selectOnPress(seq, clip, false);
  const ids = withLinked(seq, [clip.id], linked);
  const targets = snapTargets(seq, new Set(ids));
  runDrag(e, el, "slide", ctx, (p) => {
    const snap = p.free
      ? { delta: p.delta, at: null }
      : snapDelta(p.delta, [clip.start, clipEnd(clip)], targets, ctx.pxPerSecond);
    const delta = clampSlide(project, seq, clip.id, snap.delta, linked);
    return {
      kind: "slide",
      ids,
      delta,
      snapAt: delta === snap.delta ? snap.at : null,
      command:
        delta === 0 ? null : slideClip({ sequenceId: seq.id, clipId: clip.id, delta, linked }),
      playerTime: () => clip.start + delta,
    };
  });
}
