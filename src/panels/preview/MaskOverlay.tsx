import type { ParamValue } from "@vx/shared-types";
import { RotateCw } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { MASK_EFFECT, layerAspect, maskShape } from "../../editor/commands/masks";
import { setClipParams } from "../../editor/commands/params";
import { selectRootSequence, useEditor } from "../../editor/store";
import type { MaskLayerGeometry } from "../../editor/transform-actions";
import { effectRef, findEffectByRef, paramSpec } from "../../engine/effects";
import { evaluateParam } from "../../engine/params";
import { useCore } from "../../engine/useCore";
import {
  contentFrame,
  featherUnits,
  fromMaskLocal,
  fromSequence,
  maskCenter,
  maskHalf,
  deleteNode,
  insertNode,
  maskOutline,
  moveAnchor,
  moveHandle,
  movedPosition,
  nearestOnPath,
  penNodes,
  penPoints,
  penSvgPath,
  toggleSmooth,
  type PenNode,
  pointerAngle,
  resizedSize,
  toMaskLocal,
  toSequence,
  type MaskValues,
} from "./mask-math";
import { snapRotation, type Point } from "./transform-math";

/** Erst ab so viel Bewegung (Bildschirm-Pixel) ist ein Klick ein Ziehen – sonst kein Undo-Schritt. */
const DRAG_THRESHOLD_PX = 3;
/** Abstand der Griffe für Drehen und weiche Kante außerhalb der Form (Bildschirm-Pixel). */
const HANDLE_GAP_PX = 22;

/**
 * Griffe der gewählten Maske im Player (Inspector Video → Maske ist offen): Ziehen irgendwo im Bild
 * verschiebt, Seiten- und Eckgriffe ändern die Größe, der runde Griff dreht (Umschalt = 15°), der
 * Pfeil-Griff zieht die weiche Kante. Jede Geste ist ein Undo-Schritt; animierte Werte bekommen
 * einen Keyframe am Kopf (wie im Inspector).
 */
export function MaskOverlay({
  geometry: g,
  maskId,
  toScreen,
  toSeq,
  scale,
  width,
  height,
}: {
  geometry: MaskLayerGeometry;
  maskId: string;
  /** Sequenz-Pixel (relativ zur Mitte) → Bildschirm-Pixel im Overlay. */
  toScreen(p: Point): Point;
  /** Zeigerposition → Sequenz-Pixel (relativ zur Mitte). */
  toSeq(e: { clientX: number; clientY: number }): Point;
  /** Bildschirm-Pixel je Sequenz-Pixel. */
  scale: number;
  width: number;
  height: number;
}) {
  const { t } = useTranslation();
  const core = useCore();
  const seq = useEditor(selectRootSequence);
  const media = useEditor((s) => s.project.media);
  // Stift: gewählter Knoten (zeigt seine Griffe)
  const [selected, setSelected] = useState<number | null>(null);
  const ref = effectRef(MASK_EFFECT, maskId);
  const effect = findEffectByRef(g.clip.effects, ref);
  if (!effect) return null;

  const aspect = layerAspect(seq, g.clip, media);
  const at = g.at ?? null;
  const value = (name: string): ParamValue =>
    evaluateParam(core, effect.params[name], paramSpec(MASK_EFFECT, name).default, at);
  const vec = (name: string): Point => {
    const v = value(name);
    return Array.isArray(v) && typeof v[0] === "number" && typeof v[1] === "number"
      ? [v[0], v[1]]
      : [0, 0];
  };
  const m: MaskValues = {
    shape: maskShape(effect),
    position: vec("position"),
    rotation: Number(value("rotation")) || 0,
    size: vec("size"),
    feather: Number(value("feather")) || 0,
    roundness: Number(value("roundness")) || 0,
  };
  const rawPath = value("path");
  const nodes: PenNode[] =
    m.shape === "pen" && Array.isArray(rawPath)
      ? penNodes(rawPath.filter((p): p is [number, number] => Array.isArray(p)))
      : [];
  const frame = contentFrame(g.fullCorners, g.position, g.flip, aspect);
  const screen = (c: Point) => toScreen(toSequence(frame, c));
  const content = (e: { clientX: number; clientY: number }) => fromSequence(frame, toSeq(e));
  // Bildschirm-Pixel → Inhaltseinheiten (für feste Griff-Abstände)
  const unitPx = Math.hypot(frame.ey[0], frame.ey[1]) * scale || 1;
  const gap = HANDLE_GAP_PX / unitPx;

  const drag = (
    e: React.PointerEvent,
    gesture: string,
    values: (now: Point, ev: PointerEvent) => Record<string, ParamValue>,
  ) => {
    e.stopPropagation();
    e.preventDefault();
    const { dispatch } = useEditor.getState();
    const start = [e.clientX, e.clientY];
    let moved = false;
    const move = (ev: PointerEvent) => {
      moved ||= Math.hypot(ev.clientX - start[0], ev.clientY - start[1]) >= DRAG_THRESHOLD_PX;
      if (moved)
        dispatch(setClipParams(seq.id, g.clip.id, ref, values(content(ev), ev), gesture, g.at));
    };
    const up = (ev: PointerEvent) => {
      move(ev);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      useEditor.getState().endGesture();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const round = (n: number, k = 10000) => Math.round(n * k) / k;

  const startMove = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const p0 = content(e);
    drag(e, "mask-move", (now) => {
      const p = movedPosition(m.position, [now[0] - p0[0], now[1] - p0[1]], aspect);
      return { position: [round(p[0]), round(p[1])] };
    });
  };
  const startResize = (e: React.PointerEvent, axes: { w: boolean; h: boolean }, offset = 0) => {
    if (e.button !== 0) return;
    drag(e, "mask-size", (now) => {
      // Griff außerhalb der Box (Stift): sein Abstand zählt nicht zur Größe
      const q = toMaskLocal(m, aspect, now);
      const inner: Point = [
        Math.sign(q[0]) * Math.max(0, Math.abs(q[0]) - offset),
        Math.sign(q[1]) * Math.max(0, Math.abs(q[1]) - offset),
      ];
      const s = resizedSize(m, aspect, fromMaskLocal(m, aspect, inner), axes);
      return { size: [round(s[0]), round(s[1])] };
    });
  };
  const startRotate = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const a0 = pointerAngle(m, aspect, content(e));
    drag(e, "mask-rotate", (now, ev) => ({
      rotation: snapRotation(
        m.rotation + pointerAngle(m, aspect, now) - a0,
        ev.shiftKey,
        ev.ctrlKey,
      ),
    }));
  };
  const half = maskHalf(m, aspect);

  // Stift: Pfad im Maskenrahmen (±1) ↔ Inhalt ↔ Bildschirm
  const frameToScreen = (p: Point) =>
    screen(fromMaskLocal(m, aspect, [p[0] * half[0], p[1] * half[1]]));
  const toFrame = (c: Point): Point => {
    const q = toMaskLocal(m, aspect, c);
    return [half[0] ? q[0] / half[0] : 0, half[1] ? q[1] / half[1] : 0];
  };
  const rounded = (next: PenNode[]): Point[] =>
    penPoints(next).map(([x, y]): Point => [round(x), round(y)]);
  const setPath = (next: PenNode[], gesture?: string) =>
    useEditor
      .getState()
      .dispatch(setClipParams(seq.id, g.clip.id, ref, { path: rounded(next) }, gesture, g.at));
  const startAnchor = (e: React.PointerEvent, i: number) => {
    e.stopPropagation();
    if (e.button === 2) return; // Rechtsklick löscht (onContextMenu)
    if (e.button !== 0) return;
    setSelected(i);
    // Alt: Griffe aus dem Anker ziehen (weicher Knoten), sonst Anker verschieben
    const pull = e.altKey;
    drag(e, pull ? "mask-pen-handle" : "mask-pen-anchor", (now) => {
      const p = toFrame(now);
      const next = pull ? moveHandle(nodes, i, "out", p, true) : moveAnchor(nodes, i, p);
      return { path: rounded(next) };
    });
  };
  const startHandle = (e: React.PointerEvent, i: number, which: "in" | "out") => {
    if (e.button !== 0) return;
    drag(e, "mask-pen-handle", (now, ev) => {
      // weicher Knoten: Gegengriff spiegeln; Alt = Griffe unabhängig (Knick)
      const next = moveHandle(nodes, i, which, toFrame(now), !ev.altKey);
      return { path: rounded(next) };
    });
  };
  const insertAt = (e: React.MouseEvent) => {
    e.stopPropagation();
    const { segment, t: at } = nearestOnPath(nodes, toFrame(content(e)));
    setPath(insertNode(nodes, segment, at));
    setSelected(segment + 1);
  };
  // Linien-Formen haben keine eigene Höhe: Griffe hängen an der Linie (Teilen) bzw. am Band.
  const edgeY = m.shape === "split" ? 0 : half[1];
  const startFeather = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const perUnit = 0.5 * Math.min(aspect, 1);
    drag(e, "mask-feather", (now) => {
      const q = toMaskLocal(m, aspect, now);
      const f = (Math.abs(q[1]) - edgeY - gap) / perUnit;
      return { feather: round(Math.min(1, Math.max(0, f)), 100) };
    });
  };

  const outline = maskOutline(m, aspect);
  const sized = m.shape === "circle" || m.shape === "rect" || m.shape === "pen";
  // Stift: nur ein Eck-Griff, etwas außerhalb der Box – Seiten und Ecken der Box liegen oft genau
  // auf Pfadpunkten und -kanten (Startquadrat), dort soll man Punkte greifen bzw. einfügen.
  const penCorner = gap * 0.6;
  const handles: { at: Point; axes: { w: boolean; h: boolean }; key: string; offset?: number }[] =
    m.shape === "pen"
      ? [
          {
            at: [half[0] + penCorner, half[1] + penCorner],
            axes: { w: true, h: true },
            key: "br",
            offset: penCorner,
          },
        ]
      : sized
        ? [
            { at: [half[0], 0], axes: { w: true, h: false }, key: "r" },
            { at: [-half[0], 0], axes: { w: true, h: false }, key: "l" },
            { at: [0, half[1]], axes: { w: false, h: true }, key: "b" },
            { at: [0, -half[1]], axes: { w: false, h: true }, key: "t" },
            { at: [half[0], half[1]], axes: { w: true, h: true }, key: "br" },
          ]
        : m.shape === "filmstrip"
          ? [{ at: [0, -half[1]], axes: { w: false, h: true }, key: "t" }]
          : [];
  const rotateAt = screen(fromMaskLocal(m, aspect, [0, -edgeY - gap]));
  const featherAt = screen(fromMaskLocal(m, aspect, [0, edgeY + gap + featherUnits(m, aspect)]));
  const center = screen(maskCenter(m, aspect));
  // Ebene als Ausschnitt: Linien (Teilen/Filmstreifen) enden am Bildrand.
  const clip = g.corners.map((c) => toScreen([c[0] + g.position[0], c[1] + g.position[1]]));
  const clipId = `mask-clip-${maskId}`;

  return (
    <>
      <svg
        className="player-overlay__svg player-overlay__mask"
        width={width}
        height={height}
        onPointerDown={startMove}
      >
        <defs>
          <clipPath id={clipId}>
            <polygon
              points={[clip[0], clip[2], clip[3], clip[1]].map((p) => p.join(",")).join(" ")}
            />
          </clipPath>
        </defs>
        <rect className="player-overlay__mask-area" width={width} height={height} />
        <g clipPath={`url(#${clipId})`}>
          {outline.map((o, i) => {
            const pts = o.points.map((p) => screen(p).join(",")).join(" ");
            return o.closed ? (
              <polygon key={i} className="player-overlay__mask-line" points={pts} />
            ) : (
              <polyline key={i} className="player-overlay__mask-line" points={pts} />
            );
          })}
        </g>
        {nodes.length > 1 && (
          <>
            <path className="player-overlay__mask-line" d={penSvgPath(nodes, frameToScreen)} />
            {/* breite, unsichtbare Trefferfläche: Doppelklick fügt einen Punkt ein */}
            <path
              className="player-overlay__mask-hit"
              d={penSvgPath(nodes, frameToScreen)}
              onDoubleClick={insertAt}
            />
          </>
        )}
        {selected !== null &&
          nodes[selected] &&
          (["in", "out"] as const).map((w) => {
            const a = frameToScreen(nodes[selected].a);
            const h = frameToScreen(nodes[selected][w]);
            return (
              <line
                key={w}
                className="player-overlay__mask-handle-line"
                x1={a[0]}
                y1={a[1]}
                x2={h[0]}
                y2={h[1]}
              />
            );
          })}
        <circle className="player-overlay__mask-center" cx={center[0]} cy={center[1]} r={3} />
      </svg>
      {nodes.map((n, i) => {
        const p = frameToScreen(n.a);
        return (
          <span
            key={`a${i}`}
            className={["player-overlay__anchor", i === selected ? "is-selected" : ""]
              .join(" ")
              .trim()}
            style={{ left: p[0], top: p[1] }}
            title={t("preview.penAnchor")}
            onPointerDown={(e) => startAnchor(e, i)}
            onDoubleClick={(e) => {
              e.stopPropagation();
              setPath(toggleSmooth(nodes, i));
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setPath(deleteNode(nodes, i));
              setSelected(null);
            }}
          />
        );
      })}
      {selected !== null &&
        nodes[selected] &&
        (["in", "out"] as const)
          .filter(
            (w) =>
              nodes[selected][w][0] !== nodes[selected].a[0] ||
              nodes[selected][w][1] !== nodes[selected].a[1],
          )
          .map((w) => {
            const p = frameToScreen(nodes[selected][w]);
            return (
              <span
                key={`h${w}`}
                className="player-overlay__pen-handle"
                style={{ left: p[0], top: p[1] }}
                onPointerDown={(e) => startHandle(e, selected, w)}
              />
            );
          })}
      {handles.map((h) => {
        const p = screen(fromMaskLocal(m, aspect, h.at));
        return (
          <span
            key={h.key}
            className="player-overlay__corner"
            style={{ left: p[0], top: p[1] }}
            title={t("preview.maskSize")}
            onPointerDown={(e) => startResize(e, h.axes, h.offset)}
          />
        );
      })}
      <span
        className="player-overlay__rotate"
        style={{ left: rotateAt[0], top: rotateAt[1] }}
        title={t("preview.rotateHandle")}
        onPointerDown={startRotate}
      >
        <RotateCw size={11} strokeWidth={2} />
      </span>
      <span
        className="player-overlay__feather"
        style={{ left: featherAt[0], top: featherAt[1] }}
        title={t("preview.maskFeather")}
        onPointerDown={startFeather}
      />
    </>
  );
}
