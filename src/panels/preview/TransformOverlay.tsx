import type { ParamValue } from "@vx/shared-types";
import { RotateCw } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useUi } from "../../app/ui-store";
import { withLinked } from "../../editor/commands/clips";
import { setClipParams } from "../../editor/commands/params";
import { clipEnd } from "../../editor/commands/timeline";
import { selectRootSequence, useEditor } from "../../editor/store";
import { layerGeometry, type LayerGeometry } from "../../editor/transform-actions";
import { useTransport } from "../../editor/transport";
import { usePlayback } from "../../engine/playback";
import { useCore } from "../../engine/useCore";
import {
  insideQuad,
  pointerAngle,
  scaleFactor,
  snapMove,
  snapRotation,
  type Guides,
  type Point,
} from "./transform-math";

/** Einrast-Reichweite in Bildschirm-Pixeln. */
const SNAP_PX = 6;
/** Abstand des Dreh-Griffs unter der Ebene (Bildschirm-Pixel). */
const ROTATE_HANDLE_PX = 26;

/** Videoclips unter dem Kopf, oberste Ebene zuerst (Treffertest beim Klick ins Bild). */
function clipsUnderPlayhead(): string[] {
  const seq = selectRootSequence(useEditor.getState());
  const t = useTransport.getState().playhead;
  return seq.tracks
    .filter((tr) => tr.kind === "video" && !tr.hidden && !tr.locked)
    .reverse()
    .flatMap((tr) => tr.clips.filter((c) => c.enabled && c.start <= t && t < clipEnd(c)))
    .map((c) => c.id);
}

/**
 * Rahmen des ausgewählten Clips über dem Player (M4.5): Ziehen verschiebt, Ecken skalieren um die
 * Mitte, der Griff unten dreht. Einrasten an Bildmitte und -rändern mit Hilfslinien (Strg = frei,
 * Umschalt beim Drehen = 15°). Klick ins Bild wählt die oberste Ebene unter der Maus. Die Ecken
 * kommen aus `geometry::layer_quad` – der Rahmen liegt genau auf dem gezeichneten Bild.
 */
export function TransformOverlay({ seqWidth, seqHeight }: { seqWidth: number; seqHeight: number }) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [guides, setGuides] = useState<Guides>({ x: [], y: [] });
  // Neu rechnen, wenn sich Modell, Kopf, Auswahl oder Kern ändern.
  useEditor((s) => s.project);
  useTransport((s) => s.playhead);
  const selected = useUi((s) => s.selectedClips);
  const playing = usePlayback((s) => s.playing);
  const core = useCore();

  const under = new Set(clipsUnderPlayhead());
  const target = core && !playing ? selected.find((id) => under.has(id)) : undefined;

  // Größe messen: bei Größenänderung (Observer) und sobald ein Clip zum Bearbeiten erscheint – der
  // Observer meldet sich nur beim Zeichnen; ein veralteter Maßstab ließe Rahmen und Bild auseinanderlaufen.
  useLayoutEffect(() => {
    const r = ref.current?.getBoundingClientRect();
    if (r)
      setSize((old) =>
        old.w === r.width && old.h === r.height ? old : { w: r.width, h: r.height },
      );
  }, [target]);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) =>
      setSize({ w: entry.contentRect.width, h: entry.contentRect.height }),
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const k = size.w > 0 ? size.w / seqWidth : 0; // Bildschirm-Pixel je Sequenz-Pixel
  const toScreen = (p: Point): Point => [(p[0] + seqWidth / 2) * k, (p[1] + seqHeight / 2) * k];
  /** Bildschirm → Sequenz; misst jedes Mal neu (Gesten dürfen keinen alten Maßstab benutzen). */
  const toSequence = (e: { clientX: number; clientY: number }): Point => {
    const r = ref.current?.getBoundingClientRect();
    if (!r || r.width === 0) return [0, 0];
    const kk = r.width / seqWidth;
    return [(e.clientX - r.left) / kk - seqWidth / 2, (e.clientY - r.top) / kk - seqHeight / 2];
  };
  const snapTolerance = () =>
    SNAP_PX / ((ref.current?.getBoundingClientRect().width ?? 1) / seqWidth);

  const geometry = target ? layerGeometry(target) : null;

  /** Ziehen mit Fensterereignissen; jede Geste ist ein Undo-Schritt. */
  const drag = (
    e: React.PointerEvent,
    g: LayerGeometry,
    gesture: string,
    values: (now: Point, ev: PointerEvent) => Record<string, ParamValue>,
  ) => {
    e.stopPropagation();
    e.preventDefault();
    const { project, dispatch } = useEditor.getState();
    const move = (ev: PointerEvent) =>
      dispatch(
        setClipParams(
          project.rootSequenceId,
          g.clip.id,
          "core.transform",
          values(toSequence(ev), ev),
          gesture,
          g.at,
        ),
      );
    const up = (ev: PointerEvent) => {
      move(ev);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      useEditor.getState().endGesture();
      setGuides({ x: [], y: [] });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const startMove = (e: React.PointerEvent, g: LayerGeometry) => {
    const start = toSequence(e);
    drag(e, g, "player-move", (now, ev) => {
      const proposed: Point = [
        g.position[0] + now[0] - start[0],
        g.position[1] + now[1] - start[1],
      ];
      const snapped = snapMove(
        proposed,
        g.corners,
        { width: seqWidth, height: seqHeight },
        snapTolerance(),
        !ev.ctrlKey,
      );
      setGuides(snapped.guides);
      const round = (n: number) => Math.round(n * 100) / 100;
      return { position: [round(snapped.pos[0]), round(snapped.pos[1])] };
    });
  };

  const startScale = (e: React.PointerEvent, g: LayerGeometry) => {
    const start = toSequence(e);
    const clamp = (s: number) => Math.min(5, Math.max(0.01, Math.round(s * 1000) / 1000));
    drag(e, g, "player-scale", (now): Record<string, ParamValue> => {
      const f = scaleFactor(g.position, start, now);
      return g.uniform
        ? { scale: clamp(g.scale * f) }
        : { scale: clamp(g.scale * f), scaleY: clamp(g.scaleY * f) };
    });
  };

  const startRotate = (e: React.PointerEvent, g: LayerGeometry) => {
    const a0 = pointerAngle(g.position, toSequence(e));
    drag(e, g, "player-rotate", (now, ev) => ({
      rotation: snapRotation(
        g.rotation + pointerAngle(g.position, now) - a0,
        ev.shiftKey,
        ev.ctrlKey,
      ),
    }));
  };

  // Klick ins Bild: oberste Ebene unter der Maus wählen (und gleich verschieben können).
  const onBackgroundDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || !core || playing) return;
    const p = toSequence(e);
    const seq = selectRootSequence(useEditor.getState());
    for (const id of clipsUnderPlayhead()) {
      const g = layerGeometry(id);
      if (!g) continue;
      const local: Point = [p[0] - g.position[0], p[1] - g.position[1]];
      if (insideQuad(local, g.corners)) {
        useUi.getState().setSelectedClips(withLinked(seq, [id], useUi.getState().linked));
        startMove(e, g);
        return;
      }
    }
    useUi.getState().setSelectedClips([]);
  };

  let frame: React.ReactNode = null;
  if (geometry && k > 0) {
    const g = geometry;
    const abs = g.corners.map((c) => toScreen([c[0] + g.position[0], c[1] + g.position[1]]));
    const [tl, bl, tr, br] = abs;
    const center = toScreen(g.position);
    // Dreh-Griff unter der Unterkante, in Richtung „unten“ der Ebene
    const bottom: Point = [(bl[0] + br[0]) / 2, (bl[1] + br[1]) / 2];
    const len = Math.hypot(bottom[0] - center[0], bottom[1] - center[1]) || 1;
    const handle: Point = [
      bottom[0] + ((bottom[0] - center[0]) / len) * ROTATE_HANDLE_PX,
      bottom[1] + ((bottom[1] - center[1]) / len) * ROTATE_HANDLE_PX,
    ];
    frame = (
      <>
        <svg className="player-overlay__svg" width={size.w} height={size.h} aria-hidden>
          <polygon
            className="player-overlay__frame"
            points={[tl, tr, br, bl].map((p) => p.join(",")).join(" ")}
            onPointerDown={(e) => e.button === 0 && startMove(e, g)}
          />
        </svg>
        {abs.map((p, i) => (
          <span
            key={i}
            className="player-overlay__corner"
            style={{ left: p[0], top: p[1] }}
            title={t("preview.scaleHandle")}
            onPointerDown={(e) => e.button === 0 && startScale(e, g)}
          />
        ))}
        <span
          className="player-overlay__rotate"
          style={{ left: handle[0], top: handle[1] }}
          title={t("preview.rotateHandle")}
          onPointerDown={(e) => e.button === 0 && startRotate(e, g)}
        >
          <RotateCw size={11} strokeWidth={2} />
        </span>
      </>
    );
  }

  return (
    <div ref={ref} className="player-overlay" onPointerDown={onBackgroundDown}>
      {frame}
      {guides.x.map((x) => (
        <span
          key={`x${x}`}
          className="player-overlay__guide player-overlay__guide--v"
          style={{ left: (x + seqWidth / 2) * k }}
        />
      ))}
      {guides.y.map((y) => (
        <span
          key={`y${y}`}
          className="player-overlay__guide player-overlay__guide--h"
          style={{ top: (y + seqHeight / 2) * k }}
        />
      ))}
    </div>
  );
}
