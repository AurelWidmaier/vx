import { Activity, Settings2 } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { CommandButton } from "../../app/commands/CommandButton";
import { commandEntry } from "../../app/commands/menu";
import {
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

/** Ein Scope-Fach: GPU-Canvas + SVG-Raster, Modus-Schild oben rechts. */
function ScopeView({ kind }: { kind: ScopeKind }) {
  const { t } = useTranslation();
  const id = useId();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const settings = useScopes((s) => s.settings);
  const sample = useScopes((s) => s.sample);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const unregister = registerScopeCanvas(id, canvas, kind);
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      canvas.width = Math.max(1, Math.round(width * devicePixelRatio));
      canvas.height = Math.max(1, Math.round(height * devicePixelRatio));
      setSize({ w: width, h: height });
      scopeCanvasResized();
    });
    observer.observe(canvas);
    return () => {
      observer.disconnect();
      unregister();
    };
  }, [id, kind]);

  const mode = settings[kind];
  return (
    <div className="scope-view">
      <canvas ref={canvasRef} className="scope-view__canvas" />
      {size.w > 0 && (
        <svg className="scope-view__overlay" width={size.w} height={size.h} aria-hidden>
          {kind === "vectorscope" ? (
            <VectorGraticule w={size.w} h={size.h} settings={settings} rgb={sample?.rgb ?? null} />
          ) : kind === "histogram" ? (
            <HistogramGraticule
              w={size.w}
              h={size.h}
              settings={settings}
              rgb={sample?.rgb ?? null}
            />
          ) : (
            <LevelGraticule
              w={size.w}
              h={size.h}
              kind={kind}
              settings={settings}
              sample={sample?.rgb ? { u: sample.u, rgb: sample.rgb } : null}
            />
          )}
        </svg>
      )}
      <span className="scope-view__tags">
        {settings.source === "before" && (
          <span className="scope-view__tag is-before">{t("scopes.before")}</span>
        )}
        <button
          type="button"
          className="scope-view__tag"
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
  w,
  h,
  kind,
  settings,
  sample,
}: {
  w: number;
  h: number;
  kind: ScopeKind;
  settings: ScopeSettings;
  sample: { u: number; rgb: [number, number, number] } | null;
}) {
  const [lo, hi] = levelRange(settings.float);
  const yOf = (v: number) => (1 - (v - lo) / (hi - lo)) * h;
  const ticks = levelTicks(settings.scale, settings.legal, settings.float);
  const levels = sample ? sampleLevels(kind, settings, sample.rgb) : [];
  // Parade: je Spur ein Abschnitt (Lücke wie im Shader, in CSS-Pixeln).
  const n = kind === "parade" ? 3 : 1;
  const gap = n > 1 ? Math.max(2, Math.round(4 * devicePixelRatio)) / devicePixelRatio : 0;
  const part = (w - gap * (n - 1)) / n;
  return (
    <>
      {ticks.map((tick) => (
        <g key={tick.at}>
          <line
            className={[
              "scope-grid",
              tick.major ? "is-major" : "",
              tick.at < 0 || tick.at > 1 ? "is-limit" : "",
            ].join(" ")}
            x1={0}
            x2={w}
            y1={yOf(tick.at)}
            y2={yOf(tick.at)}
          />
          {(tick.major || h > 220) && (
            <text className="scope-label" x={3} y={yOf(tick.at) - 2}>
              {tick.label}
            </text>
          )}
        </g>
      ))}
      {sample &&
        levels.map((l, i) => {
          const section = n > 1 ? i : 0;
          const x = section * (part + gap) + sample.u * part;
          return (
            <g key={l.cls} className={`scope-sample is-${l.cls}`}>
              <line x1={x} x2={x} y1={0} y2={h} className="scope-sample__line" />
              <line x1={x - 6} x2={x + 6} y1={yOf(l.value)} y2={yOf(l.value)} />
            </g>
          );
        })}
    </>
  );
}

function HistogramGraticule({
  w,
  h,
  settings,
  rgb,
}: {
  w: number;
  h: number;
  settings: ScopeSettings;
  rgb: [number, number, number] | null;
}) {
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
      {ticks.map((tick) => (
        <g key={tick.at}>
          <line
            className={["scope-grid", tick.major ? "is-major" : ""].join(" ")}
            x1={tick.at * w}
            x2={tick.at * w}
            y1={0}
            y2={h}
          />
          {tick.major && (
            <text
              className="scope-label"
              x={Math.min(w - 2, Math.max(2, tick.at * w))}
              y={h - 3}
              textAnchor={tick.at === 0 ? "start" : tick.at === 1 ? "end" : "middle"}
            >
              {tick.label}
            </text>
          )}
        </g>
      ))}
      {marks.map((m) => {
        const x = Math.min(1, Math.max(0, m.v)) * w;
        return (
          <line key={m.cls} className={`scope-sample is-${m.cls}`} x1={x} x2={x} y1={0} y2={h} />
        );
      })}
    </>
  );
}

function VectorGraticule({
  w,
  h,
  settings,
  rgb,
}: {
  w: number;
  h: number;
  settings: ScopeSettings;
  rgb: [number, number, number] | null;
}) {
  const size = Math.min(w, h);
  const cx = w / 2;
  const cy = h / 2;
  const k = size / (2 * VECTOR_RANGE);
  const at = ([cb, cr]: [number, number]): [number, number] => [cx + cb * k, cy - cr * k];
  const mode = settings.vectorscope;
  const targets = vectorTargets(mode, settings.matrix);
  const skin = (SKIN_LINE_DEG * Math.PI) / 180;
  const box = Math.max(4, size * 0.035);
  const sample = rgb ? at(vectorPoint(rgb, mode, settings.matrix)) : null;
  return (
    <>
      {/* Rand des Cb/Cr-Bereichs (±0,5) und halbe Sättigung */}
      <circle className="scope-grid is-major" cx={cx} cy={cy} r={0.5 * k} fill="none" />
      <circle className="scope-grid" cx={cx} cy={cy} r={0.25 * k} fill="none" />
      <line className="scope-grid" x1={cx - size / 2} x2={cx + size / 2} y1={cy} y2={cy} />
      <line className="scope-grid" x1={cx} x2={cx} y1={cy - size / 2} y2={cy + size / 2} />
      <line
        className="scope-skin"
        x1={cx}
        y1={cy}
        x2={cx + Math.cos(skin) * 0.5 * k}
        y2={cy - Math.sin(skin) * 0.5 * k}
      />
      {targets.map((target) => {
        const [fx, fy] = at(target.full);
        const [sx, sy] = at(target.bars75);
        // Beschriftung etwas außerhalb des 100-%-Felds, vom Mittelpunkt weg.
        const d = Math.hypot(fx - cx, fy - cy) || 1;
        const lx = fx + ((fx - cx) / d) * box * 1.6;
        const ly = fy + ((fy - cy) / d) * box * 1.6;
        return (
          <g key={target.name}>
            <rect
              className="scope-target"
              x={fx - box / 2}
              y={fy - box / 2}
              width={box}
              height={box}
              fill="none"
            />
            {mode === "yuv" && (
              <rect
                className="scope-target is-75"
                x={sx - box / 3}
                y={sy - box / 3}
                width={(box * 2) / 3}
                height={(box * 2) / 3}
                fill="none"
              />
            )}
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
  const fmt = (v: number) => {
    if (settings.scale === "ire") return (v * 100).toFixed(1);
    const [lo, hi] =
      settings.scale === "8bit"
        ? settings.legal
          ? [16, 235]
          : [0, 255]
        : settings.legal
          ? [64, 940]
          : [0, 1023];
    return String(Math.round(lo + v * (hi - lo)));
  };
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
