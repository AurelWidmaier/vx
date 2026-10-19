import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { CURVE_MIN_GAP } from "../../editor/color-actions";
import { toneCurve, type CurvePoint } from "../../editor/tone-curve";

/** Ab so weit (px) außerhalb des Graphen wird ein gezogener Punkt beim Loslassen entfernt. */
const REMOVE_PX = 28;

/**
 * Tonkurven-Editor (Anpassen → Kurven): Raster 4 × 4, Kurve wie im Renderer (monoton kubisch),
 * Punkte ziehen, Klick auf freie Fläche setzt einen Punkt und zieht ihn gleich, Doppelklick oder
 * Herausziehen entfernt ihn (Endpunkte bleiben). Eine Geste = ein Undo-Schritt (`gesture`).
 */
export function ToneCurveEditor({
  points,
  color,
  label,
  onChange,
  onEnd,
}: {
  points: CurvePoint[];
  /** Kurvenfarbe (CSS, aus Tokens). */
  color: string;
  label: string;
  onChange(points: CurvePoint[], gesture: string): void;
  onEnd(): void;
}) {
  const { t } = useTranslation();
  const ref = useRef<SVGSVGElement>(null);
  const [width, setWidth] = useState(0);
  const height = Math.round(width * 0.66);
  const [drag, setDrag] = useState<{ index: number; gesture: string; out: boolean } | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.getBoundingClientRect().width);
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const path = useMemo(() => {
    if (width <= 0) return "";
    const f = toneCurve(points);
    let d = "";
    for (let i = 0; i <= 128; i++) {
      const x = i / 128;
      d += `${i === 0 ? "M" : "L"}${(x * width).toFixed(2)},${((1 - f(x)) * height).toFixed(2)}`;
    }
    return d;
  }, [points, width, height]);

  const toValue = (e: React.PointerEvent | React.MouseEvent) => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return { x: 0, y: 0, outside: false };
    const px = e.clientX - r.left;
    const py = e.clientY - r.top;
    const outside =
      px < -REMOVE_PX || px > r.width + REMOVE_PX || py < -REMOVE_PX || py > r.height + REMOVE_PX;
    return {
      x: Math.min(1, Math.max(0, px / r.width)),
      y: Math.min(1, Math.max(0, 1 - py / r.height)),
      outside,
    };
  };

  /** Punkt `i` verschieben: x zwischen den Nachbarn (Mindestabstand), y 0..1. */
  const moved = (i: number, x: number, y: number): CurvePoint[] => {
    const lo = i > 0 ? points[i - 1][0] + CURVE_MIN_GAP : 0;
    const hi = i < points.length - 1 ? points[i + 1][0] - CURVE_MIN_GAP : 1;
    return points.map((p, k) => (k === i ? [Math.min(hi, Math.max(lo, x)), y] : p));
  };

  const onPointDown = (e: React.PointerEvent, index: number) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    ref.current?.setPointerCapture(e.pointerId);
    setDrag({ index, gesture: `curve:${e.timeStamp}`, out: false });
  };

  const onBackgroundDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const { x, y } = toValue(e);
    if (points.some((p) => Math.abs(p[0] - x) < CURVE_MIN_GAP)) return;
    const next = [...points, [x, y] as CurvePoint].sort((a, b) => a[0] - b[0]);
    const index = next.findIndex((p) => p[0] === x);
    const gesture = `curve:${e.timeStamp}`;
    onChange(next, gesture);
    ref.current?.setPointerCapture(e.pointerId);
    setDrag({ index, gesture, out: false });
  };

  const onMove = (e: React.PointerEvent) => {
    if (!drag) return;
    const { x, y, outside } = toValue(e);
    const inner = drag.index > 0 && drag.index < points.length - 1;
    if (inner && outside !== drag.out) setDrag({ ...drag, out: outside });
    if (!outside) onChange(moved(drag.index, x, y), drag.gesture);
  };

  const onUp = () => {
    if (!drag) return;
    if (drag.out)
      onChange(
        points.filter((_, k) => k !== drag.index),
        drag.gesture,
      );
    onEnd();
    setDrag(null);
  };

  const remove = (index: number, stamp: number) => {
    if (index === 0 || index === points.length - 1) return;
    onChange(
      points.filter((_, k) => k !== index),
      `curve:${stamp}`,
    );
    onEnd();
  };

  return (
    <svg
      ref={ref}
      className="tone-curve"
      height={height}
      role="group"
      aria-label={t("inspector.curveEditor", { name: label })}
      onPointerDown={onBackgroundDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
    >
      {[1, 2, 3].map((k) => (
        <g key={k} className="tone-curve__grid">
          <line x1={(k * width) / 4} x2={(k * width) / 4} y1={0} y2={height} />
          <line x1={0} x2={width} y1={(k * height) / 4} y2={(k * height) / 4} />
        </g>
      ))}
      <line className="tone-curve__diagonal" x1={0} y1={height} x2={width} y2={0} />
      <path className="tone-curve__path" d={path} style={{ stroke: color }} />
      {width > 0 &&
        points.map(([x, y], i) => (
          <circle
            key={i}
            className={["tone-curve__point", drag?.index === i && drag.out ? "is-removing" : ""]
              .join(" ")
              .trim()}
            cx={x * width}
            cy={(1 - y) * height}
            r={5}
            onPointerDown={(e) => onPointDown(e, i)}
            onDoubleClick={(e) => {
              e.stopPropagation();
              remove(i, e.timeStamp);
            }}
          />
        ))}
    </svg>
  );
}
