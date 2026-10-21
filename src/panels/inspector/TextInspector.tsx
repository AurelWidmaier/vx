import type { Clip, EffectInstance, ParamValue } from "@vx/shared-types";
import { AlignCenter, AlignLeft, AlignRight, Italic, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { setGeneratorParams } from "../../editor/commands/params";
import { TEXT_GENERATOR } from "../../editor/commands/timeline";
import { selectRootSequence, useEditor } from "../../editor/store";
import { useFonts } from "../../engine/fonts";
import { IconButton } from "../../ui/IconButton";
import { PropertyRow } from "../../ui/PropertyRow";
import { Section } from "../../ui/Section";
import { Select } from "../../ui/Select";
import { Tabs } from "../../ui/Tabs";
import { AnimationTab } from "./AnimationTab";
import { useClipTime } from "./clip-time";
import { VideoTab } from "./ClipInspector";
import { FontPicker } from "./FontPicker";
import { ParamRow } from "./ParamRow";

type GeneratorClip = Extract<Clip, { type: "generator" }>;
type Tab = "text" | "video" | "animation";

const ALIGN: { value: string; icon: LucideIcon; key: string }[] = [
  { value: "left", icon: AlignLeft, key: "text.alignLeft" },
  { value: "center", icon: AlignCenter, key: "text.alignCenter" },
  { value: "right", icon: AlignRight, key: "text.alignRight" },
];

const WEIGHTS = [100, 200, 300, 400, 500, 600, 700, 800, 900];

/**
 * Inspector eines Text-Clips: Reiter Text (Inhalt, Schrift, Größe, Farbe, Ausrichtung, Abstände,
 * Kontur, Schatten, Hintergrund), Video (Verwandeln, Mischung, Maske – wie bei Videoclips) und
 * Animation. Die Werte sind Parameter des Generators `core.text`, gesetzt und gerastert wie im
 * Export (vx-text).
 */
export function TextInspector({ clip }: { clip: GeneratorClip }) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<Tab>("text");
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
            { value: "video", label: t("inspector.tabVideo") },
            { value: "animation", label: t("inspector.tabAnimation") },
          ]}
        />
      </header>
      <div className="inspector__body">
        {tab === "text" && <TextTab clip={clip} />}
        {tab === "video" && <VideoTab clip={clip} />}
        {tab === "animation" && <AnimationTab clip={clip} />}
      </div>
    </div>
  );
}

function TextTab({ clip }: { clip: GeneratorClip }) {
  const { t } = useTranslation();
  const seq = useEditor(selectRootSequence);
  const dispatch = useEditor((s) => s.dispatch);
  const endGesture = useEditor((s) => s.endGesture);
  const fonts = useFonts((s) => s.families);
  const at = useClipTime(clip);
  // ParamRow liest Werte aus einer Effekt-Instanz – die Generator-Parameter als solche.
  const effect: EffectInstance = {
    id: clip.id,
    effectId: TEXT_GENERATOR,
    effectVersion: 1,
    enabled: true,
    params: clip.params,
  };
  const set = (values: Record<string, ParamValue>, gesture?: string) =>
    dispatch(setGeneratorParams(seq.id, clip.id, values, gesture, at ?? undefined));
  const value = (name: string) => clip.params[name]?.value;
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
  const text = typeof value("text") === "string" ? (value("text") as string) : "";
  const font = typeof value("font") === "string" ? (value("font") as string) : "inter";
  const weight = typeof value("weight") === "number" ? (value("weight") as number) : 700;
  const italic = value("italic") === true;
  const align = typeof value("align") === "string" ? (value("align") as string) : "center";
  const family = fonts.find((f) => f.id === font);
  // Schriften des Projekts (oben in der Auswahl).
  const used = [
    ...new Set(
      seq.tracks
        .flatMap((tr) => tr.clips)
        .filter((c) => c.type === "generator" && c.generatorId === TEXT_GENERATOR)
        .map((c) => (c.type === "generator" ? c.params.font?.value : undefined))
        .filter((v): v is string => typeof v === "string"),
    ),
  ];
  return (
    <>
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
        <PropertyRow label={t("text.weight")}>
          <Select
            value={String(weight)}
            ariaLabel={t("text.weight")}
            options={(family?.weights ?? WEIGHTS).map((w) => ({
              value: String(w),
              label: t(`text.weights.${w}`),
            }))}
            onChange={(v) => set({ weight: Number(v) })}
          />
          <IconButton
            icon={Italic}
            size="sm"
            label={t("text.italic")}
            active={italic}
            disabled={family ? !family.italic : false}
            onClick={() => set({ italic: !italic })}
          />
        </PropertyRow>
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
        {["size", "color", "lineHeight", "letterSpacing"].map(row)}
      </Section>
      <Section title={t("text.stroke")} defaultOpen={false}>
        {["strokeWidth", "strokeColor"].map(row)}
      </Section>
      <Section title={t("text.shadow")} defaultOpen={false}>
        {["shadowOpacity", "shadowColor", "shadowOffset", "shadowBlur"].map(row)}
      </Section>
      <Section title={t("text.background")} defaultOpen={false}>
        {["background", "backgroundColor", "backgroundRadius"].map(row)}
      </Section>
      <p className="transition-source">
        {t("text.fontSource", { family: family?.family ?? font, license: family?.license ?? "" })}
      </p>
    </>
  );
}
