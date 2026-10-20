import type { Clip, CurveMode, SpeedPoint } from "@vx/shared-types";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { CommandButton, CommandTextButton } from "../../app/commands/CommandButton";
import { newId } from "../../editor/new-project";
import {
  editCurvePoints,
  playheadOnPoint,
  playheadX,
  removeSpeedPoint,
  setHeadTolerance,
  setSelectedPointMode,
  useSpeedEditor,
} from "../../editor/speed-actions";
import { addPoint, canRemovePoint, movePoint, snapToGrid } from "../../editor/speed-curve";
import { useEditor } from "../../editor/store";
import { FLICKS_PER_SECOND } from "../../editor/time";
import { localAt, sourceSpan, speedFunction } from "../../editor/timemap";
import { useTransport } from "../../editor/transport";
import { openContextMenu, type MenuEntry } from "../../ui/menu-store";
import { HALF_DECADE, curvePath, speedOfY, xOf, yOf, type CurveFrame } from "./speed-graph";

type MediaClip = Extract<Clip, { type: "media" }>;
type CurveMap = Extract<MediaClip["timeMap"], { kind: "curve" }>;

const HEIGHT = 180;
const PAD_Y = 12; // 10× bzw. 0,1× liegen 12 px innerhalb des Rahmens
const INSET_X = 16; // Endpunkte nicht am Rand abschneiden
const DRAG_THRESHOLD = 3;
const SNAP_PX = 6;
const GHOST_PX = 8;

interface Drag {
  pointId: string;
  startX: number;
  startY: number;
  moved: boolean;
  axis: "x" | "y" | null;
  /** Geste: Hinzufügen + Ziehen bzw. Ziehen = ein Undo-Schritt. */
  gesture: string;
}

/** „4,2 s“ unter 10 s, sonst „m:ss“. */
function formatDuration(seconds: number, lang: string): string {
  if (seconds < 10)
    return `${seconds.toLocaleString(lang, { maximumFractionDigits: 1, minimumFractionDigits: 1 })} s`;
  const s = Math.round(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** „0:03,2“ (Ausgabezeit eines Punkts im Clip). */
function formatTime(seconds: number, lang: string): string {
  const m = Math.floor(seconds / 60);
  const rest = (seconds - m * 60).toLocaleString(lang, {
    minimumIntegerDigits: 2,
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
  return `${m}:${rest}`;
}

const formatSpeed = (v: number, lang: string) =>
  `${v.toLocaleString(lang, { maximumFractionDigits: v < 1 ? 2 : 1 })}x`;

/**
 * Kurven-Editor (Vorlage features/geschwindigkeitskurven.png, eigenes Design): Kopfzeile „Dauer“
 * (Original → neu, live), Graph 10×…0,1× logarithmisch mit runden Punkten, Abspielkopf (ziehbar =
 * scrubben) mit Tempo-Anzeige, Fußleiste Zurücksetzen und +/−. Jede Änderung geht über
 * `setClipCurve`; eine Zieh-Geste ist ein Undo-Schritt. Tasten (Entf, Pfeile) laufen über die
 * Registry (Kontext Inspector).
 */
export function SpeedCurveEditor({ clip }: { clip: MediaClip }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const map = clip.timeMap as CurveMap;
  const points = map.points;
  const svgRef = useRef<SVGSVGElement>(null);
  const [width, setWidth] = useState(0);
  const playhead = useTransport((s) => s.playhead);
  const selected = useSpeedEditor((s) => (s.clipId === clip.id ? s.pointId : null));
  const [hover, setHover] = useState<{ x: number; y: number } | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [snap, setSnap] = useState<{ one: boolean; head: boolean }>({ one: false, head: false });
  const pending = useRef<{ points: SpeedPoint[]; gesture: string } | null>(null);
  const frameReq = useRef(0);
  // Erster Klick eines Doppelklicks auf die Kurve setzt den Punkt schon (Geisterpunkt) – der
  // Doppelklick darf ihn dann nicht gleich wieder entfernen.
  const justAdded = useRef<{ id: string; at: number } | null>(null);
  const [scrubbing, setScrubbing] = useState(false);

  // Breite messen: beim Einhängen direkt (ResizeObserver feuert in Hintergrund-Tabs nicht) und danach bei Änderungen.
  useLayoutEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    setWidth(el.getBoundingClientRect().width);
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Anderer Clip → keine Punktauswahl übernehmen.
  useEffect(() => () => useSpeedEditor.getState().selectPoint(null, null), [clip.id]);

  const frame: CurveFrame = useMemo(
    () => ({
      left: INSET_X,
      width: Math.max(1, width - 2 * INSET_X),
      mid: HEIGHT / 2,
      decade: (HEIGHT - 2 * PAD_Y) / 2,
    }),
    [width],
  );
  useEffect(() => setHeadTolerance(3 / frame.width), [frame.width]);

  const speedAt = useMemo(() => speedFunction(points), [points]);
  const path = useMemo(
    () => (width > 0 ? curvePath(points, frame, Math.ceil(frame.width / 2)) : ""),
    [points, frame, width],
  );
  const span = sourceSpan(map, clip.duration);
  const headX = playheadX(clip, playhead);
  const headPx = headX === null ? null : xOf(frame, headX);

  const toLocal = (clientX: number, clientY: number) => {
    const r = svgRef.current?.getBoundingClientRect();
    return r ? { x: clientX - r.left, y: clientY - r.top } : { x: 0, y: 0 };
  };
  const xFromPx = (px: number) => Math.min(1, Math.max(0, (px - frame.left) / frame.width));

  /** Modellwerte je Bild höchstens einmal schicken (rAF), Geste fasst sie zusammen. */
  const send = (next: SpeedPoint[], gesture: string) => {
    pending.current = { points: next, gesture };
    if (frameReq.current) return;
    frameReq.current = requestAnimationFrame(() => {
      frameReq.current = 0;
      const p = pending.current;
      pending.current = null;
      if (p) editCurvePoints(p.points, p.gesture);
    });
  };
  const flush = () => {
    cancelAnimationFrame(frameReq.current);
    frameReq.current = 0;
    const p = pending.current;
    pending.current = null;
    if (p) editCurvePoints(p.points, p.gesture);
  };

  const scrubTo = (px: number) => {
    const local = localAt(map, clip.sourceIn, clip.duration, clip.sourceIn + xFromPx(px) * span);
    const t = Math.min(clip.start + clip.duration - 1, Math.max(clip.start, clip.start + local));
    useTransport.getState().setPlayhead(t);
  };

  /** Geisterpunkt: Maus nahe der Kurve und nicht auf einem Punkt. */
  const ghost = (() => {
    if (!hover || drag || scrubbing) return null;
    const x = xFromPx(hover.x);
    if (x <= 0 || x >= 1) return null;
    const y = yOf(frame, speedAt(x));
    if (Math.abs(hover.y - y) > GHOST_PX) return null;
    if (points.some((p) => Math.abs(xOf(frame, p.x) - hover.x) < 12)) return null;
    return { x, y };
  })();

  const beginDrag = (e: React.PointerEvent, pointId: string, gesture: string) => {
    const { x, y } = toLocal(e.clientX, e.clientY);
    svgRef.current?.setPointerCapture(e.pointerId);
    useSpeedEditor.getState().selectPoint(clip.id, pointId);
    setDrag({ pointId, startX: x, startY: y, moved: false, axis: null, gesture });
  };

  const onPointDown = (e: React.PointerEvent, p: SpeedPoint) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    beginDrag(e, p.id, `drag:${p.id}:${newId("g")}`);
  };

  const onBackgroundDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    if (ghost) {
      // Klick auf den Geisterpunkt setzt ihn und zieht gleich weiter (ein Undo-Schritt).
      const id = newId("sp");
      const gesture = `drag:${id}`;
      const next = addPoint(points, ghost.x, id);
      if (next) {
        editCurvePoints(next, gesture);
        justAdded.current = { id, at: e.timeStamp };
        beginDrag(e, id, gesture);
        return;
      }
    }
    useSpeedEditor.getState().selectPoint(clip.id, null);
    setScrubbing(true);
    svgRef.current?.setPointerCapture(e.pointerId);
    scrubTo(toLocal(e.clientX, e.clientY).x);
  };

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const pos = toLocal(e.clientX, e.clientY);
    setHover(pos);
    if (scrubbing) {
      scrubTo(pos.x);
      return;
    }
    if (!drag) return;
    const dx = pos.x - drag.startX;
    const dy = pos.y - drag.startY;
    let { moved, axis } = drag;
    if (!moved) {
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
      moved = true;
      axis = Math.abs(dx) >= Math.abs(dy) ? "x" : "y";
      setDrag({ ...drag, moved, axis });
    }
    const current = points.find((p) => p.id === drag.pointId);
    if (!current) return;
    // Umschalt: nur die beim Losziehen überwiegende Achse.
    let px = e.shiftKey && axis === "y" ? xOf(frame, current.x) : pos.x;
    const py = e.shiftKey && axis === "x" ? yOf(frame, current.speed) : pos.y;
    let one = false;
    let head = false;
    let speed = speedOfY(frame, py);
    if (e.ctrlKey || e.metaKey) {
      speed = snapToGrid(speed);
    } else if (!e.altKey) {
      // Weiches Einrasten auf 1× und auf den Abspielkopf.
      if (Math.abs(py - yOf(frame, 1)) <= SNAP_PX) {
        speed = 1;
        one = true;
      }
      if (headPx !== null && Math.abs(px - headPx) <= SNAP_PX) {
        px = headPx;
        head = true;
      }
    }
    if (one !== snap.one || head !== snap.head) setSnap({ one, head });
    send(movePoint(points, drag.pointId, xFromPx(px), speed), drag.gesture);
  };

  const onUp = (e: React.PointerEvent<SVGSVGElement>) => {
    svgRef.current?.releasePointerCapture?.(e.pointerId);
    if (scrubbing) setScrubbing(false);
    if (drag) {
      flush();
      useEditor.getState().endGesture();
      setDrag(null);
      setSnap({ one: false, head: false });
    }
  };

  const onDoubleClick = (e: React.MouseEvent<SVGSVGElement>) => {
    const { x, y } = toLocal(e.clientX, e.clientY);
    const hit = points.find((p) => Math.hypot(xOf(frame, p.x) - x, yOf(frame, p.speed) - y) <= 12);
    if (hit) {
      const fresh = justAdded.current;
      if (fresh?.id === hit.id && e.timeStamp - fresh.at < 800) return;
      removeSpeedPoint(hit.id);
      return;
    }
    const id = newId("sp");
    const next = addPoint(points, xFromPx(x), id);
    if (next) {
      editCurvePoints(next);
      useSpeedEditor.getState().selectPoint(clip.id, id);
    }
  };

  const pointMenu = (p: SpeedPoint): MenuEntry[] => {
    const mode = (m: CurveMode): MenuEntry => ({
      label: t(`speedEditor.${m}`),
      checked: p.mode === m,
      onSelect: () => setSelectedPointMode(p.id, m),
    });
    return [
      {
        label: t("cmd.speed.removePoint"),
        disabled: !canRemovePoint(points, p.id),
        onSelect: () => removeSpeedPoint(p.id),
      },
      {
        label: t("speedEditor.setOne"),
        onSelect: () => editCurvePoints(movePoint(points, p.id, p.x, 1)),
      },
      { kind: "separator" },
      {
        kind: "submenu",
        label: t("speedEditor.transition"),
        items: [mode("smooth"), mode("linear"), mode("hold")],
      },
    ];
  };

  const dragged = drag?.moved ? points.find((p) => p.id === drag.pointId) : undefined;
  const timeOf = (p: SpeedPoint) =>
    localAt(map, clip.sourceIn, clip.duration, clip.sourceIn + p.x * span) / FLICKS_PER_SECOND;
  const guide = (v: number) => yOf(frame, v);
  const y0 = yOf(frame, speedAt(0));
  const y1 = yOf(frame, speedAt(1));
  const arrow = (x: number, y: number) => `M${x - 6},${y - 5} L${x},${y} L${x - 6},${y + 5} Z`;

  return (
    <div className="speed-editor">
      <div className="speed-editor__head">
        <span className="speed-editor__title">{t("speedEditor.duration")}</span>
        <span className="speed-editor__from" title={t("speedEditor.original")}>
          {formatDuration(span / FLICKS_PER_SECOND, lang)}
        </span>
        <span className="speed-editor__bar" aria-hidden />
        <span className="speed-editor__to">
          {formatDuration(clip.duration / FLICKS_PER_SECOND, lang)}
        </span>
      </div>
      <div className="speed-editor__graph">
        <svg
          ref={svgRef}
          className={[
            "speed-editor__svg",
            drag?.moved ? "is-dragging" : "",
            ghost ? "is-ghost" : "",
          ]
            .join(" ")
            .trim()}
          height={HEIGHT}
          role="group"
          aria-label={t("speedEditor.graph")}
          onPointerDown={onBackgroundDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
          onPointerLeave={() => setHover(null)}
          onDoubleClick={onDoubleClick}
        >
          <line className="speed-editor__frame" x1={0} x2={width} y1={0.5} y2={0.5} />
          <line
            className="speed-editor__frame"
            x1={0}
            x2={width}
            y1={HEIGHT - 0.5}
            y2={HEIGHT - 0.5}
          />
          <line
            className="speed-editor__guide is-dashed"
            x1={0}
            x2={width}
            y1={guide(HALF_DECADE)}
            y2={guide(HALF_DECADE)}
          />
          <line
            className="speed-editor__guide is-dashed"
            x1={0}
            x2={width}
            y1={guide(1 / HALF_DECADE)}
            y2={guide(1 / HALF_DECADE)}
          />
          <line
            className={["speed-editor__guide", snap.one ? "is-snap" : ""].join(" ").trim()}
            x1={0}
            x2={width}
            y1={guide(1)}
            y2={guide(1)}
          />
          <text className="speed-editor__label" x={6} y={guide(10) + 4} dominantBaseline="hanging">
            10x
          </text>
          <text className="speed-editor__label" x={6} y={guide(1) + 4} dominantBaseline="hanging">
            1x
          </text>
          <text className="speed-editor__label" x={6} y={guide(0.1) - 4}>
            0.1x
          </text>
          {width > 0 && (
            <>
              <path className="speed-editor__curve" d={`M0,${y0} L${frame.left},${y0}`} />
              <path className="speed-editor__curve" d={path} />
              <path
                className="speed-editor__curve"
                d={`M${frame.left + frame.width},${y1} L${width},${y1}`}
              />
              <path className="speed-editor__arrow" d={arrow(8, y0)} />
              <path className="speed-editor__arrow" d={arrow(width - 1, y1)} />
            </>
          )}
          {headPx !== null && headX !== null && (
            <g className={["speed-editor__head-line", snap.head ? "is-snap" : ""].join(" ").trim()}>
              <line x1={headPx} x2={headPx} y1={0} y2={HEIGHT} />
              <text
                className="speed-editor__readout"
                x={headPx + (headPx > width - 48 ? -6 : 6)}
                // links unter die Achsbeschriftung „10x“ ausweichen, sonst liegen beide übereinander
                y={headPx < 44 ? 32 : 14}
                textAnchor={headPx > width - 48 ? "end" : "start"}
              >
                {formatSpeed(speedAt(headX), lang)}
              </text>
            </g>
          )}
          {ghost && (
            <circle className="speed-point is-ghost" cx={xOf(frame, ghost.x)} cy={ghost.y} r={6} />
          )}
          {width > 0 &&
            points.map((p) => (
              <g
                key={p.id}
                className={["speed-point", p.id === selected ? "is-selected" : ""].join(" ").trim()}
                data-point={p.id}
                transform={`translate(${xOf(frame, p.x)},${yOf(frame, p.speed)})`}
                onPointerDown={(e) => onPointDown(e, p)}
                onContextMenu={(e) => {
                  e.stopPropagation();
                  useSpeedEditor.getState().selectPoint(clip.id, p.id);
                  openContextMenu(e, pointMenu(p));
                }}
                aria-label={t("speedEditor.point", {
                  speed: formatSpeed(p.speed, lang),
                  time: formatTime(timeOf(p), lang),
                })}
              >
                <circle className="speed-point__hit" r={12} />
                <circle className="speed-point__dot" r={7} />
              </g>
            ))}
        </svg>
        {dragged && (
          <div
            className="speed-editor__tip"
            style={{
              left: Math.min(width - 90, Math.max(0, xOf(frame, dragged.x) - 45)),
              top: Math.max(0, yOf(frame, dragged.speed) - 34),
            }}
          >
            {formatSpeed(dragged.speed, lang)} · {formatTime(timeOf(dragged), lang)}
          </div>
        )}
      </div>
      <div className="speed-editor__foot">
        <CommandTextButton id="speed.resetCurve" label={t("ui.reset")} />
        <PlusMinusButton />
      </div>
    </div>
  );
}

/** „+“ am Abspielkopf; steht der Kopf auf einem Punkt, wird daraus „−“. */
function PlusMinusButton() {
  useTransport((s) => s.playhead);
  useEditor((s) => s.project);
  return (
    <CommandButton
      id={playheadOnPoint() ? "speed.removePoint" : "speed.addPoint"}
      watchPlayhead
      size="sm"
    />
  );
}
