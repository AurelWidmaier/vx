import { Activity, Settings2 } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { CommandButton } from "../../app/commands/CommandButton";
import { commandEntry } from "../../app/commands/menu";
import {
  codeLabel,
  levelRange,
  levelTicks,
  SKIN_LINE_DEG,
  toHsl,
  toYCbCr,
  VECTOR_RANGE,
  vectorPoint,
  vectorTargets,
} from "../../engine/scope-math";
import {
  SCOPE_KINDS,
  SCOPE_PRESETS,
  useScopes,
  type ScopeKind,
  type ScopeSettings,
} from "../../engine/scope-settings";
import { registerScopeCanvas, scopeCanvasResized } from "../../engine/scopes";
import { EmptyState } from "../../ui/Feedback";
import { IconButton } from "../../ui/IconButton";
import { openMenuAt, type MenuEntry } from "../../ui/menu-store";

/**
 * Scopes des Farb-Workspace: Waveform, Parade, Vektorskop und Histogramm untereinander. Die Spuren
 * zeichnet die GPU der Vorschau direkt in die Canvas (`engine/scopes.ts`); Raster, Beschriftung,
 * Zielfelder und Sampler-Marken liegen als SVG darüber.
 */
export function ScopesPanel() {
  const { t } = useTranslation();
  const views = useScopes((s) => s.settings.views);
  const sample = useScopes((s) => s.sample);
  return (
    <div className="scopes">
      <header className="scopes__bar">
        {SCOPE_KINDS.map((kind) => (
          <CommandButton key={kind} id={`scopes.view.${kind}`} size="sm" />
        ))}
        <span className="scopes__spacer" />
        <CommandButton id="scopes.before" size="sm" />
        <CommandButton id="scopes.sampler" size="sm" />
        <IconButton
          icon={Settings2}
          size="sm"
          label={t("scopes.settings")}
          aria-haspopup="menu"
          onClick={(e) => openMenuAt(e.currentTarget, settingsMenu(t))}
        />
      </header>
      {views.length === 0 ? (
        <EmptyState icon={Activity} title={t("scopes.empty")} />
      ) : (
        <div className="scopes__views">
          {views.map((kind) => (
            <ScopeView key={kind} kind={kind} />
          ))}
        </div>
      )}
      {sample?.rgb && <SampleReadout rgb={sample.rgb} />}
    </div>
  );
}

function settingsMenu(t: TFunction): MenuEntry[] {
  const s = useScopes.getState().settings;
  const sub = (label: string, ids: string[]): MenuEntry => ({
    kind: "submenu",
    label,
    items: ids.map((id) => commandEntry(id, t, { checkable: true })),
  });
  return [
    {
      kind: "submenu",
      label: t("scopes.presets"),
      items: Object.keys(SCOPE_PRESETS).map((id) => commandEntry(`scopes.preset.${id}`, t)),
    },
    { kind: "separator" },
    sub(t("scopes.scale"), ["scopes.scale.ire", "scopes.scale.8bit", "scopes.scale.10bit"]),
    commandEntry("scopes.legal", t),
    commandEntry("scopes.float", t),
    { kind: "separator" },
    sub(t("scopes.matrix"), ["scopes.matrix.601", "scopes.matrix.709", "scopes.matrix.2020"]),
    sub(t("scopes.resolution"), [
      "scopes.resolution.256",
      "scopes.resolution.512",
      "scopes.resolution.1024",
    ]),
    commandEntry("scopes.mono", t),
    commandEntry("scopes.pausedOnly", t),
    { kind: "separator" },
    {
      kind: "submenu",
      label: t("scopes.intensity", { pct: Math.round(s.intensity * 100) }),
      items: [commandEntry("scopes.brighter", t), commandEntry("scopes.dimmer", t)],
    },
  ];
}

const MODES: Record<ScopeKind, string[]> = {
  waveform: ["luma", "rgb", "ycbcr"],
  parade: ["rgb", "ycbcr"],
  vectorscope: ["yuv", "hls"],
  histogram: ["rgb", "luma"],
};

const MODE_LABEL: Record<string, string> = {
  luma: "Luma",
  rgb: "RGB",
  ycbcr: "YCbCr",
  yuv: "YUV",
  hls: "HLS",
};

/** Zeichenfläche innerhalb eines Scope-Fachs (CSS-Pixel); außen liegt die Beschriftung. */
interface PlotRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Ränder je Scope-Art: Pegelachsen links IRE, rechts Codewerte (wie Lumetri). */
function plotRect(kind: ScopeKind, w: number, h: number, codes: boolean): PlotRect {
  const [l, t, r, b] =
    kind === "vectorscope"
      ? [6, 6, 6, 6]
      : kind === "histogram"
        ? [8, 6, 8, 16]
        : [28, 7, codes ? 30 : 8, 7];
  return { x: l, y: t, w: Math.max(1, w - l - r), h: Math.max(1, h - t - b) };
}

/** Lücke zwischen den Parade-Spuren in CSS-Pixeln (Shader: `scopes.ts`, 2 Gerätepixel). */
const paradeGap = () => Math.max(2, Math.round(2 * devicePixelRatio)) / devicePixelRatio;

/** Ein Scope-Fach: GPU-Canvas in der Zeichenfläche, SVG-Raster und Beschriftung darüber. */
function ScopeView({ kind }: { kind: ScopeKind }) {
  const { t } = useTranslation();
  const id = useId();
  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const settings = useScopes((s) => s.settings);
  const sample = useScopes((s) => s.sample);
  const plot = plotRect(kind, size.w, size.h, settings.scale !== "ire");

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    return registerScopeCanvas(id, canvas, kind);
  }, [id, kind]);

  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const observer = new ResizeObserver(([entry]) => {
      setSize({ w: entry.contentRect.width, h: entry.contentRect.height });
    });
    observer.observe(box);
    return () => observer.disconnect();
  }, []);

  // Canvas-Auflösung = Zeichenfläche × Pixeldichte.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || size.w === 0) return;
    canvas.width = Math.max(1, Math.round(plot.w * devicePixelRatio));
    canvas.height = Math.max(1, Math.round(plot.h * devicePixelRatio));
    scopeCanvasResized();
  }, [plot.w, plot.h, size.w]);

  const mode = settings[kind];
  const rgb = sample?.rgb ?? null;
  return (
    <div ref={boxRef} className="scope-view">
      <canvas
        ref={canvasRef}
        className="scope-view__canvas"
        style={{ left: plot.x, top: plot.y, width: plot.w, height: plot.h }}
      />
      {size.w > 0 && (
        <svg className="scope-view__overlay" width={size.w} height={size.h} aria-hidden>
          {kind === "vectorscope" ? (
            <VectorGraticule plot={plot} settings={settings} rgb={rgb} />
          ) : kind === "histogram" ? (
            <HistogramGraticule plot={plot} settings={settings} rgb={rgb} />
          ) : (
            <LevelGraticule
              plot={plot}
              kind={kind}
              settings={settings}
              sample={sample?.rgb ? { u: sample.u, rgb: sample.rgb } : null}
            />
          )}
        </svg>
      )}
      <span
        className="scope-view__tags"
        style={{ top: plot.y + 4, right: size.w - plot.x - plot.w + 4 }}
      >
        {settings.source === "before" && (
          <span className="scope-view__tag is-before">{t("scopes.before")}</span>
        )}
        <button
          type="button"
          className="scope-view__tag scope-view__mode"
          title={t("scopes.mode")}
          onClick={(e) =>
            openMenuAt(
              e.currentTarget,
              MODES[kind].map((m) => commandEntry(`scopes.${kind}.${m}`, t, { checkable: true })),
            )
          }
        >
          {MODE_LABEL[mode]}
        </button>
      </span>
    </div>
  );
}

/** Werte, die eine Waveform-/Parade-Ansicht für die Sampler-Marke zeigt (je Spur). */
function sampleLevels(
  kind: ScopeKind,
  s: ScopeSettings,
  rgb: [number, number, number],
): { value: number; cls: string }[] {
  const [y, cb, cr] = toYCbCr(rgb, s.matrix);
  const clamp = (v: number) => (s.float ? v : Math.min(1, Math.max(0, v)));
  const ycc = [
    { value: clamp(y), cls: "luma" },
    { value: cb + 0.5, cls: "cb" },
    { value: cr + 0.5, cls: "cr" },
  ];
  const channels = [
    { value: clamp(rgb[0]), cls: "red" },
    { value: clamp(rgb[1]), cls: "green" },
    { value: clamp(rgb[2]), cls: "blue" },
  ];
  if (kind === "waveform") {
    return s.waveform === "luma" ? [ycc[0]] : s.waveform === "rgb" ? channels : ycc;
  }
  return s.parade === "rgb" ? channels : ycc;
}

function LevelGraticule({
  plot,
  kind,
  settings,
  sample,
}: {
  plot: PlotRect;
  kind: ScopeKind;
  settings: ScopeSettings;
  sample: { u: number; rgb: [number, number, number] } | null;
}) {
  const { x, y, w, h } = plot;
  const [lo, hi] = levelRange(settings.float);
  const yOf = (v: number) => y + (1 - (v - lo) / (hi - lo)) * h;
  const ticks = levelTicks(settings.scale, settings.legal, settings.float);
  // Beschriftung jeder Linie, wenn genug Platz ist, sonst jede zweite.
  const every = h / ticks.length >= 11 ? 1 : 2;
  const levels = sample ? sampleLevels(kind, settings, sample.rgb) : [];
  const n = kind === "parade" ? 3 : 1;
  const gap = n > 1 ? paradeGap() : 0;
  const part = (w - gap * (n - 1)) / n;
  return (
    <>
      {ticks.map((tick, i) => {
        const ty = yOf(tick.at);
        const label = i % every === 0 || tick.edge;
        return (
          <g key={tick.at}>
            <line
              className={["scope-grid", tick.edge ? "is-edge" : ""].join(" ")}
              x1={x}
              x2={x + w}
              y1={ty}
              y2={ty}
            />
            {label && (
              <text className="scope-label" x={x - 4} y={ty + 3} textAnchor="end">
                {tick.ire}
              </text>
            )}
            {label && tick.code !== null && (
              <text className="scope-label" x={x + w + 4} y={ty + 3}>
                {tick.code}
              </text>
            )}
          </g>
        );
      })}
      {sample &&
        levels.map((l, i) => {
          const section = n > 1 ? i : 0;
          const sx = x + section * (part + gap) + sample.u * part;
          return (
            <g key={l.cls} className={`scope-sample is-${l.cls}`}>
              <line x1={sx} x2={sx} y1={y} y2={y + h} className="scope-sample__line" />
              <line x1={sx - 6} x2={sx + 6} y1={yOf(l.value)} y2={yOf(l.value)} />
            </g>
          );
        })}
    </>
  );
}

function HistogramGraticule({
  plot,
  settings,
  rgb,
}: {
  plot: PlotRect;
  settings: ScopeSettings;
  rgb: [number, number, number] | null;
}) {
  const { x, y, w, h } = plot;
  const ticks = levelTicks(settings.scale, settings.legal, false);
  const marks = rgb
    ? settings.histogram === "luma"
      ? [{ v: toYCbCr(rgb, settings.matrix)[0], cls: "luma" }]
      : [
          { v: rgb[0], cls: "red" },
          { v: rgb[1], cls: "green" },
          { v: rgb[2], cls: "blue" },
        ]
    : [];
  return (
    <>
      {ticks.map((tick, i) => {
        const tx = x + tick.at * w;
        return (
          <g key={tick.at}>
            <line
              className={["scope-grid", tick.edge ? "is-edge" : ""].join(" ")}
              x1={tx}
              x2={tx}
              y1={y}
              y2={y + h}
            />
            {i % 2 === 0 && (
              <text
                className="scope-label"
                x={tx}
                y={y + h + 12}
                textAnchor={i === 0 ? "start" : i === ticks.length - 1 ? "end" : "middle"}
              >
                {tick.code ?? tick.ire}
              </text>
            )}
          </g>
        );
      })}
      {marks.map((m) => {
        const mx = x + Math.min(1, Math.max(0, m.v)) * w;
        return (
          <line
            key={m.cls}
            className={`scope-sample is-${m.cls}`}
            x1={mx}
            x2={mx}
            y1={y}
            y2={y + h}
          />
        );
      })}
    </>
  );
}

const TARGET_CLASS: Record<string, string> = {
  R: "red",
  Mg: "magenta",
  B: "blue",
  Cy: "cyan",
  G: "green",
  Yl: "yellow",
};

/**
 * Vektorskop-Raster wie Lumetri: Kreis am Rand, farbige Zielfelder (groß = 100 %, klein = 75 %),
 * Sechseck durch die 75-%-Felder, Hautton-Linie.
 */
function VectorGraticule({
  plot,
  settings,
  rgb,
}: {
  plot: PlotRect;
  settings: ScopeSettings;
  rgb: [number, number, number] | null;
}) {
  const size = Math.min(plot.w, plot.h);
  const cx = plot.x + plot.w / 2;
  const cy = plot.y + plot.h / 2;
  const k = size / (2 * VECTOR_RANGE);
  const at = ([cb, cr]: [number, number]): [number, number] => [cx + cb * k, cy - cr * k];
  const mode = settings.vectorscope;
  const targets = vectorTargets(mode, settings.matrix);
  const skin = (SKIN_LINE_DEG * Math.PI) / 180;
  const big = Math.max(6, size * 0.06);
  const small = big * 0.62;
  const sample = rgb ? at(vectorPoint(rgb, mode, settings.matrix)) : null;
  // YUV: Sechseck durch die 75-%-Felder; HLS: durch die vollen Farben (gleiche Sättigung).
  const inner = targets.map((target) => at(mode === "yuv" ? target.bars75 : target.full));
  return (
    <>
      <circle className="scope-grid is-edge" cx={cx} cy={cy} r={size / 2 - 0.5} fill="none" />
      <line
        className="scope-skin"
        x1={cx}
        y1={cy}
        x2={cx + Math.cos(skin) * (size / 2)}
        y2={cy - Math.sin(skin) * (size / 2)}
      />
      <polygon
        className="scope-hexagon"
        points={inner.map((p) => p.join(",")).join(" ")}
        fill="none"
      />
      {targets.map((target, i) => {
        const [fx, fy] = at(target.full);
        const [sx, sy] = inner[i];
        // Beschriftung seitlich neben der Verbindung der beiden Felder (gegen den Uhrzeigersinn).
        const d = Math.hypot(fx - cx, fy - cy) || 1;
        const [mx, my] = [(fx + sx) / 2, (fy + sy) / 2];
        const lx = mx - ((fy - cy) / d) * big * 1.3;
        const ly = my + ((fx - cx) / d) * big * 1.3;
        const cls = `scope-target is-${TARGET_CLASS[target.name]}`;
        return (
          <g key={target.name}>
            {mode === "yuv" && (
              <rect
                className={cls}
                x={fx - big / 2}
                y={fy - big / 2}
                width={big}
                height={big}
                fill="none"
              />
            )}
            <rect
              className={cls}
              x={sx - small / 2}
              y={sy - small / 2}
              width={small}
              height={small}
              fill="none"
            />
            <text className="scope-label" x={lx} y={ly + 3} textAnchor="middle">
              {target.name}
            </text>
          </g>
        );
      })}
      {sample && (
        <circle className="scope-sample is-point" cx={sample[0]} cy={sample[1]} r={4} fill="none" />
      )}
    </>
  );
}

/** Werte des Messpunkts: Codewerte in der gewählten Skala, HSL, Luma. */
function SampleReadout({ rgb }: { rgb: [number, number, number] }) {
  const { t } = useTranslation();
  const settings = useScopes((s) => s.settings);
  const fmt = (v: number) => codeLabel(v, settings.scale, settings.legal) ?? (v * 100).toFixed(1);
  const [hue, sat, light] = toHsl(rgb);
  const [y] = toYCbCr(rgb, settings.matrix);
  return (
    <footer className="scopes__sample" aria-label={t("scopes.sample")}>
      <span className="is-red">R {fmt(rgb[0])}</span>
      <span className="is-green">G {fmt(rgb[1])}</span>
      <span className="is-blue">B {fmt(rgb[2])}</span>
      <span>
        H {Math.round(hue)}° S {Math.round(sat * 100)} % L {Math.round(light * 100)} %
      </span>
      <span>Y {fmt(y)}</span>
    </footer>
  );
}
