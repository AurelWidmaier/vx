import type { Clip, EffectInstance, ParamValue } from "@vx/shared-types";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Ban,
  Bold,
  Italic,
  Underline,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useCommand } from "../../app/commands/useCommand";
import { setGeneratorParams } from "../../editor/commands/params";
import { TEXT_GENERATOR } from "../../editor/commands/timeline";
import { selectRootSequence, useEditor } from "../../editor/store";
import { applyLook, lookValues, TEXT_LOOKS, type TextLook } from "../../editor/text-presets";
import { loadCore } from "../../engine/core";
import { paramSpec } from "../../engine/effects";
import { useFonts } from "../../engine/fonts";
import { Button } from "../../ui/Button";
import { ColorField } from "../../ui/ColorField";
import { IconButton } from "../../ui/IconButton";
import { NumberField } from "../../ui/NumberField";
import { PropertyRow } from "../../ui/PropertyRow";
import { Section } from "../../ui/Section";
import { Tabs } from "../../ui/Tabs";
import { AnimationTab } from "./AnimationTab";
import { useClipTime } from "./clip-time";
import { VideoBasic } from "./ClipInspector";
import { FontPicker } from "./FontPicker";
import { ParamRow } from "./ParamRow";

type GeneratorClip = Extract<Clip, { type: "generator" }>;
type Tab = "text" | "animation";
type Segment = "basic" | "bubble" | "effects";

const ALIGN: { value: string; icon: LucideIcon; key: string }[] = [
  { value: "left", icon: AlignLeft, key: "text.alignLeft" },
  { value: "center", icon: AlignCenter, key: "text.alignCenter" },
  { value: "right", icon: AlignRight, key: "text.alignRight" },
];

const CASES = [
  { value: "upper", label: "TT", key: "text.caseUpper" },
  { value: "lower", label: "tt", key: "text.caseLower" },
  { value: "title", label: "Tt", key: "text.caseTitle" },
];

/**
 * Abschnitte mit Häkchen: an = Schalter an UND der Wert wirkt (sonst wäre „an“ ohne Wirkung
 * angehakt). Einschalten mit Wert 0 setzt einen sichtbaren Startwert.
 */
const SECTIONS: {
  id: string;
  title: string;
  flag: string;
  active?: string;
  start?: Record<string, ParamValue>;
  rows: string[];
}[] = [
  {
    id: "stroke",
    title: "text.stroke",
    flag: "strokeOn",
    active: "strokeWidth",
    start: { strokeWidth: 6 },
    rows: ["strokeColor", "strokeWidth"],
  },
  {
    id: "background",
    title: "text.background",
    flag: "backgroundOn",
    active: "background",
    start: { background: 0.85 },
    rows: ["backgroundColor", "background", "backgroundRadius"],
  },
  { id: "glow", title: "text.glow", flag: "glowOn", rows: ["glowColor", "glow", "glowRadius"] },
  {
    id: "shadow",
    title: "text.shadow",
    flag: "shadowOn",
    active: "shadowOpacity",
    start: { shadowOpacity: 0.7 },
    rows: ["shadowColor", "shadowOpacity", "shadowOffset", "shadowBlur"],
  },
  { id: "curve", title: "text.curve", flag: "curveOn", rows: ["curve"] },
  { id: "typewriter", title: "text.typewriter", flag: "typewriter", rows: ["typeSpeed", "cursor"] },
  {
    id: "highlight",
    title: "text.highlight",
    flag: "highlightOn",
    rows: ["highlightColor", "highlightColor2"],
  },
];

/**
 * Inspector eines Text-Clips (Vorlage `docs/ui-reference/text`): Reiter Text (Einfach: Inhalt,
 * Schrift, Größe, Muster, Schreibweise, Farbe, Abstände, Ausrichtung, Stil-Looks; Verwandeln,
 * Mischung, Rahmen, Hintergrund, Leuchten, Schatten, Kurve; „Als Voreinstellung speichern“) und
 * Animation. Blase und Effekte folgen, sobald die Quellen geklärt sind.
 */
export function TextInspector({ clip }: { clip: GeneratorClip }) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<Tab>("text");
  const save = useCommand("text.savePreset");
  return (
    <div className="inspector">
      <header className="inspector__bar">
        <Tabs
          variant="text"
          ariaLabel={t("panels.inspector")}
          value={tab}
          onChange={setTab}
          items={[
            { value: "text", label: t("text.tab") },
            { value: "animation", label: t("inspector.tabAnimation") },
          ]}
        />
      </header>
      <div className="inspector__body">
        {tab === "text" && <TextTab clip={clip} />}
        {tab === "animation" && <AnimationTab clip={clip} />}
      </div>
      {tab === "text" && (
        <footer className="inspector__footer">
          <Button variant="primary" size="sm" disabled={!save.enabled} onClick={save.run}>
            {save.label}
          </Button>
        </footer>
      )}
    </div>
  );
}

function TextTab({ clip }: { clip: GeneratorClip }) {
  const { t } = useTranslation();
  const [segment, setSegment] = useState<Segment>("basic");
  return (
    <>
      <Tabs
        className="inspector__segment"
        ariaLabel={t("text.tab")}
        value={segment}
        onChange={setSegment}
        items={[
          { value: "basic", label: t("inspector.segBasic") },
          { value: "bubble", label: t("text.bubble"), disabled: true },
          { value: "effects", label: t("text.effects"), disabled: true },
        ]}
      />
      <TextBasic clip={clip} />
      <VideoBasic clip={clip} crop={false} />
      <TextSections clip={clip} />
    </>
  );
}

/** Werte setzen (Keyframe am Kopf bei animierten), Werte lesen, Zeile aus dem Manifest. */
function useTextParams(clip: GeneratorClip) {
  const seq = useEditor(selectRootSequence);
  const dispatch = useEditor((s) => s.dispatch);
  const endGesture = useEditor((s) => s.endGesture);
  const at = useClipTime(clip);
  // ParamRow liest Werte aus einer Effekt-Instanz – die Generator-Parameter als solche.
  const effect: EffectInstance = {
    id: clip.id,
    effectId: TEXT_GENERATOR,
    effectVersion: 2,
    enabled: true,
    params: clip.params,
  };
  const set = (values: Record<string, ParamValue>, gesture?: string) =>
    dispatch(setGeneratorParams(seq.id, clip.id, values, gesture, at ?? undefined));
  const value = (name: string): ParamValue =>
    clip.params[name]?.value ?? paramSpec(TEXT_GENERATOR, name).default;
  const row = (name: string) => (
    <ParamRow
      key={name}
      effectId={TEXT_GENERATOR}
      name={name}
      effect={effect}
      at={at}
      onChange={(v, g) => set({ [name]: v }, g)}
      onEnd={endGesture}
    />
  );
  return { set, value, row, at, endGesture };
}

function TextBasic({ clip }: { clip: GeneratorClip }) {
  const { t } = useTranslation();
  const { set, value, row, endGesture } = useTextParams(clip);
  const seq = useEditor(selectRootSequence);
  const fonts = useFonts((s) => s.families);
  const text = typeof value("text") === "string" ? (value("text") as string) : "";
  const font = String(value("font"));
  const weight = Number(value("weight"));
  const italic = value("italic") === true;
  const underline = value("underline") === true;
  const textCase = String(value("textCase"));
  const align = String(value("align"));
  const family = fonts.find((f) => f.id === font);
  const used = [
    ...new Set(
      seq.tracks
        .flatMap((tr) => tr.clips)
        .map((c) => (c.type === "generator" ? c.params.font?.value : undefined))
        .filter((v): v is string => typeof v === "string"),
    ),
  ];
  const color = value("color");
  const spacing = paramSpec(TEXT_GENERATOR, "letterSpacing");
  const lines = paramSpec(TEXT_GENERATOR, "lineHeight");
  return (
    <Section title={t("text.content")}>
      <textarea
        className="text-input"
        value={text}
        rows={3}
        aria-label={t("text.content")}
        onChange={(e) => set({ text: e.target.value }, "text")}
        onBlur={endGesture}
      />
      <PropertyRow label={t("text.font")}>
        <FontPicker value={font} used={used} onChange={(v) => set({ font: v })} />
      </PropertyRow>
      {row("size")}
      <PropertyRow label={t("text.pattern")}>
        <div className="text-toggles">
          <IconButton
            icon={Bold}
            size="sm"
            label={t("text.bold")}
            active={weight >= 600}
            onClick={() => set({ weight: weight >= 600 ? 400 : 700 })}
          />
          <IconButton
            icon={Underline}
            size="sm"
            label={t("text.underline")}
            active={underline}
            onClick={() => set({ underline: !underline })}
          />
          <IconButton
            icon={Italic}
            size="sm"
            label={t("text.italic")}
            active={italic}
            disabled={family ? !family.italic : false}
            onClick={() => set({ italic: !italic })}
          />
        </div>
      </PropertyRow>
      <PropertyRow label={t("text.case")}>
        <div className="text-case" role="group" aria-label={t("text.case")}>
          {CASES.map((c) => (
            <button
              key={c.value}
              type="button"
              className={["text-case__item", textCase === c.value ? "is-active" : ""].join(" ")}
              title={t(c.key)}
              aria-pressed={textCase === c.value}
              onClick={() => set({ textCase: textCase === c.value ? "none" : c.value })}
            >
              {c.label}
            </button>
          ))}
        </div>
      </PropertyRow>
      <PropertyRow label={t("text.color")}>
        <ColorField
          value={Array.isArray(color) ? (color as number[]) : [1, 1, 1, 1]}
          ariaLabel={t("text.color")}
          onChange={(v) => set({ color: v }, "color")}
          onChangeEnd={endGesture}
        />
      </PropertyRow>
      <div className="text-spacing">
        <label>
          <span>{t("text.letters")}</span>
          <NumberField
            value={Math.round(Number(value("letterSpacing")) * 100)}
            spec={{ min: (spacing.min ?? -0.5) * 100, max: (spacing.max ?? 2) * 100, step: 1 }}
            ariaLabel={t("text.letters")}
            size={4}
            onChange={(v) => set({ letterSpacing: v / 100 }, "letterSpacing")}
            onChangeEnd={endGesture}
          />
        </label>
        <label>
          <span>{t("text.lines")}</span>
          <NumberField
            value={Number(value("lineHeight"))}
            spec={{ min: lines.min ?? 0.5, max: lines.max ?? 4, step: 0.05 }}
            ariaLabel={t("text.lines")}
            size={4}
            onChange={(v) => set({ lineHeight: v }, "lineHeight")}
            onChangeEnd={endGesture}
          />
        </label>
      </div>
      <PropertyRow label={t("text.align")}>
        <div className="text-align" role="radiogroup" aria-label={t("text.align")}>
          {ALIGN.map((a) => (
            <IconButton
              key={a.value}
              icon={a.icon}
              size="sm"
              label={t(a.key)}
              active={align === a.value}
              onClick={() => set({ align: a.value })}
            />
          ))}
        </div>
      </PropertyRow>
      <span className="text-looks__title">{t("text.looks")}</span>
      <div className="text-looks">
        {TEXT_LOOKS.map((look) => (
          <LookTile key={look.id} look={look} onClick={() => applyLook(look)} />
        ))}
      </div>
    </Section>
  );
}

/** Kachel eines Looks: „Aa“ mit demselben Rasterer gerendert (wie Player und Export). */
function LookTile({ look, onClick }: { look: TextLook; onClick(): void }) {
  const { t } = useTranslation();
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (look.id === "none") return;
    let alive = true;
    void (async () => {
      const core = await loadCore();
      const params = { ...lookValues(look), text: "Aa", size: 64, weight: 800 };
      const img = core.textRasterizeParams(JSON.stringify(params), 1080);
      const canvas = document.createElement("canvas");
      canvas.width = img.width;
      canvas.height = img.height;
      canvas
        .getContext("2d")
        ?.putImageData(new ImageData(new Uint8ClampedArray(img.rgba), img.width, img.height), 0, 0);
      img.free();
      if (alive) setUrl(canvas.toDataURL("image/png"));
    })();
    return () => {
      alive = false;
    };
  }, [look]);
  return (
    <button
      type="button"
      className="text-look"
      title={look.id === "none" ? t("text.lookNone") : undefined}
      onClick={onClick}
    >
      {look.id === "none" ? (
        <Ban size={22} strokeWidth={1.5} aria-hidden />
      ) : (
        url && <img src={url} alt="" draggable={false} />
      )}
    </button>
  );
}

/** Rahmen, Hintergrund, Leuchten, Schatten, Kurve – je mit Häkchen (Werte bleiben beim Ausschalten). */
function TextSections({ clip }: { clip: GeneratorClip }) {
  const { t } = useTranslation();
  const { set, value, row } = useTextParams(clip);
  return (
    <>
      {SECTIONS.map((s) => {
        const on =
          value(s.flag) === true && (s.active === undefined || Number(value(s.active)) > 0);
        return (
          <Section
            key={s.id}
            title={t(s.title)}
            enabled={on}
            defaultOpen={on}
            onEnabledChange={(enabled) => {
              const values: Record<string, ParamValue> = { [s.flag]: enabled };
              if (enabled && s.active && Number(value(s.active)) <= 0)
                Object.assign(values, s.start);
              set(values);
            }}
          >
            {s.rows.map(row)}
          </Section>
        );
      })}
    </>
  );
}
