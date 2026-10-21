import type { Clip, EffectInstance } from "@vx/shared-types";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { setGeneratorParams } from "../../editor/commands/params";
import { STICKER_GENERATOR } from "../../editor/commands/timeline";
import { selectRootSequence, useEditor } from "../../editor/store";
import { stickerChar } from "../../engine/stickers";
import { Section } from "../../ui/Section";
import { Tabs } from "../../ui/Tabs";
import { AnimationTab } from "./AnimationTab";
import { useClipTime } from "./clip-time";
import { VideoTab } from "./ClipInspector";
import { ParamRow } from "./ParamRow";

type GeneratorClip = Extract<Clip, { type: "generator" }>;
type Tab = "sticker" | "video" | "animation";

/**
 * Inspector eines Sticker-Clips: Größe (keyframefähig), dazu Video (Verwandeln, Mischung, Maske,
 * Effekte – wie bei Videoclips) und Animation. Motiv wechseln: im Browser anklicken.
 */
export function StickerInspector({ clip }: { clip: GeneratorClip }) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<Tab>("sticker");
  return (
    <div className="inspector">
      <header className="inspector__bar">
        <Tabs
          variant="text"
          ariaLabel={t("panels.inspector")}
          value={tab}
          onChange={setTab}
          items={[
            { value: "sticker", label: t("stickers.tab") },
            { value: "video", label: t("inspector.tabVideo") },
            { value: "animation", label: t("inspector.tabAnimation") },
          ]}
        />
      </header>
      <div className="inspector__body">
        {tab === "sticker" && <StickerTab clip={clip} />}
        {tab === "video" && <VideoTab clip={clip} />}
        {tab === "animation" && <AnimationTab clip={clip} />}
      </div>
    </div>
  );
}

function StickerTab({ clip }: { clip: GeneratorClip }) {
  const { t } = useTranslation();
  const seq = useEditor(selectRootSequence);
  const dispatch = useEditor((s) => s.dispatch);
  const endGesture = useEditor((s) => s.endGesture);
  const at = useClipTime(clip);
  // ParamRow liest Werte aus einer Effekt-Instanz – die Generator-Parameter als solche.
  const effect: EffectInstance = {
    id: clip.id,
    effectId: STICKER_GENERATOR,
    effectVersion: 1,
    enabled: true,
    params: clip.params,
  };
  const id = clip.params.sticker?.value;
  return (
    <Section title={t("stickers.tab")}>
      <div className="sticker-current" aria-hidden>
        {typeof id === "string" ? stickerChar(id) : ""}
      </div>
      <ParamRow
        effectId={STICKER_GENERATOR}
        name="size"
        effect={effect}
        at={at}
        onChange={(v, g) =>
          dispatch(setGeneratorParams(seq.id, clip.id, { size: v }, g, at ?? undefined))
        }
        onEnd={endGesture}
      />
    </Section>
  );
}
