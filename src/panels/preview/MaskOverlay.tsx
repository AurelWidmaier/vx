import type { ParamValue } from "@vx/shared-types";
import { RotateCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { MASK_EFFECT, layerAspect, maskShape } from "../../editor/commands/masks";
import { setClipParams } from "../../editor/commands/params";
import { selectRootSequence, useEditor } from "../../editor/store";
import type { LayerGeometry } from "../../editor/transform-actions";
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
  maskOutline,
  movedPosition,
  pointerAngle,
  resizedSize,
  toMaskLocal,
  toSequence,
  type MaskValues,
} from "./mask-math";
import { snapRotation, type Point } from "./transform-math";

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
  geometry: LayerGeometry;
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
    const move = (ev: PointerEvent) =>
      dispatch(setClipParams(seq.id, g.clip.id, ref, values(content(ev), ev), gesture, g.at));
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
  const startResize = (e: React.PointerEvent, axes: { w: boolean; h: boolean }) => {
    if (e.button !== 0) return;
    drag(e, "mask-size", (now) => {
      const s = resizedSize(m, aspect, now, axes);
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
  const sized = m.shape === "circle" || m.shape === "rect";
  const handles: { at: Point; axes: { w: boolean; h: boolean }; key: string }[] = sized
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
        <circle className="player-overlay__mask-center" cx={center[0]} cy={center[1]} r={3} />
      </svg>
      {handles.map((h) => {
        const p = screen(fromMaskLocal(m, aspect, h.at));
        return (
          <span
            key={h.key}
            className="player-overlay__corner"
            style={{ left: p[0], top: p[1] }}
            title={t("preview.maskSize")}
            onPointerDown={(e) => startResize(e, h.axes)}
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
