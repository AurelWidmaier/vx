import {
  Activity,
  ChartColumn,
  Columns3,
  Crosshair,
  LayoutGrid,
  Radar,
  SquareSplitHorizontal,
  Sun,
  SunDim,
  type LucideIcon,
} from "lucide-react";
import {
  SCOPE_KINDS,
  SCOPE_PRESETS,
  useScopes,
  type ScopeKind,
  type ScopePresetId,
  type ScopeSettings,
} from "../../engine/scope-settings";
import { useUi } from "../ui-store";
import type { AppCommand } from "./types";

/**
 * Befehle der Scopes (Farb-Workspace, Phase 2): Ansichten, Modi, Einstellungen, Vorher/Nachher,
 * Pixel-Sampler. Alle ohne Standardtaste (frei belegbar), Kategorie „Farbe“.
 */

const inEditor = () => useUi.getState().view === "editor";
const settings = () => useScopes.getState().settings;
const update = (patch: Partial<ScopeSettings>) => useScopes.getState().update(patch);

const VIEW_ICONS: Record<ScopeKind, LucideIcon> = {
  waveform: Activity,
  parade: Columns3,
  vectorscope: Radar,
  histogram: ChartColumn,
};

function option<K extends keyof ScopeSettings>(
  key: K,
  value: ScopeSettings[K],
  id: string,
  icon?: LucideIcon,
): AppCommand {
  return {
    id: `scopes.${id}`,
    titleKey: `cmd.scopes.${id}`,
    category: "color",
    context: "color",
    icon,
    checked: () => settings()[key] === value,
    run: () => update({ [key]: value } as Partial<ScopeSettings>),
  };
}

function toggle(key: "legal" | "float" | "mono" | "pausedOnly"): AppCommand {
  return {
    id: `scopes.${key}`,
    titleKey: `cmd.scopes.${key}`,
    category: "color",
    context: "color",
    checked: () => settings()[key],
    run: () => update({ [key]: !settings()[key] }),
  };
}

export const SCOPE_COMMANDS: AppCommand[] = [
  ...SCOPE_KINDS.map((kind): AppCommand => ({
    id: `scopes.view.${kind}`,
    titleKey: `cmd.scopes.view.${kind}`,
    category: "color",
    context: "color",
    icon: VIEW_ICONS[kind],
    checked: () => settings().views.includes(kind),
    run: () => useScopes.getState().toggleView(kind),
  })),
  option("waveform", "luma", "waveform.luma"),
  option("waveform", "rgb", "waveform.rgb"),
  option("waveform", "ycbcr", "waveform.ycbcr"),
  option("parade", "rgb", "parade.rgb"),
  option("parade", "ycbcr", "parade.ycbcr"),
  option("vectorscope", "yuv", "vectorscope.yuv"),
  option("vectorscope", "hls", "vectorscope.hls"),
  option("histogram", "rgb", "histogram.rgb"),
  option("histogram", "luma", "histogram.luma"),
  option("scale", "ire", "scale.ire"),
  option("scale", "8bit", "scale.8bit"),
  option("scale", "10bit", "scale.10bit"),
  option("matrix", "601", "matrix.601"),
  option("matrix", "709", "matrix.709"),
  option("matrix", "2020", "matrix.2020"),
  option("resolution", 256, "resolution.256"),
  option("resolution", 512, "resolution.512"),
  option("resolution", 1024, "resolution.1024"),
  toggle("legal"),
  toggle("float"),
  toggle("mono"),
  toggle("pausedOnly"),
  {
    id: "scopes.brighter",
    titleKey: "cmd.scopes.brighter",
    category: "color",
    context: "color",
    icon: Sun,
    enabled: () => settings().intensity < 4,
    run: () => update({ intensity: settings().intensity * 1.25 }),
  },
  {
    id: "scopes.dimmer",
    titleKey: "cmd.scopes.dimmer",
    category: "color",
    context: "color",
    icon: SunDim,
    enabled: () => settings().intensity > 0.25,
    run: () => update({ intensity: settings().intensity / 1.25 }),
  },
  {
    id: "scopes.before",
    titleKey: "cmd.scopes.before",
    category: "color",
    context: "color",
    icon: SquareSplitHorizontal,
    checked: () => settings().source === "before",
    run: () => update({ source: settings().source === "before" ? "after" : "before" }),
  },
  {
    id: "scopes.sampler",
    titleKey: "cmd.scopes.sampler",
    category: "color",
    context: "color",
    icon: Crosshair,
    enabled: inEditor,
    checked: () => useScopes.getState().sampler,
    run: () => {
      const s = useScopes.getState();
      // Ausschalten entfernt auch den Punkt (Marken in den Scopes verschwinden).
      if (s.sampler) s.setSamplePoint(null);
      s.setSampler(!s.sampler);
    },
  },
  ...(Object.keys(SCOPE_PRESETS) as ScopePresetId[]).map((id): AppCommand => ({
    id: `scopes.preset.${id}`,
    titleKey: `cmd.scopes.preset.${id}`,
    category: "color",
    context: "color",
    icon: LayoutGrid,
    run: () => useScopes.getState().applyPreset(id),
  })),
];
