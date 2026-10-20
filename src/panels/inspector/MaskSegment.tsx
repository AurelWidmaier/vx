import type { Clip, ParamValue } from "@vx/shared-types";
import { Contrast, Plus, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useUi } from "../../app/ui-store";
import { useTranslation } from "react-i18next";
import {
  MASK_EFFECT,
  MASK_SHAPES,
  MAX_MASKS,
  addMask,
  clipMasks,
  layerAspect,
  maskShape,
  maskShapeDefaults,
  newMask,
  removeMask,
  setMaskShape,
  setMasksEnabled,
  type MaskShape,
  type MaskTarget,
} from "../../editor/commands/masks";
import { setClipParams, setEffectEnabled } from "../../editor/commands/params";
import { selectRootSequence, useEditor } from "../../editor/store";
import { effectRef, paramSpec } from "../../engine/effects";
import { IconButton } from "../../ui/IconButton";
import { openContextMenu } from "../../ui/menu-store";
import { PropertyRow } from "../../ui/PropertyRow";
import { ResetButton } from "../../ui/ResetButton";
import { Section } from "../../ui/Section";
import { Select } from "../../ui/Select";
import { useClipTime } from "./clip-time";
import { KeyframeControl } from "./KeyframeControl";
import { paramLabel } from "./param-utils";
import { ParamRow } from "./ParamRow";

/** Formen, die erst später kommen (Text-Rendering, Pinsel-Daten, Bezier-Pfad). */
const LATER_SHAPES = ["text", "brush", "pen"] as const;

/** Keyframefähige Werte einer Maske (Raute im Abschnittskopf). */
const ANIMATED = ["position", "rotation", "size", "feather", "roundness"];

/** Kleines Bild der Form auf der Kachel (eigene Zeichnung, keine fremden Symbole). */
function ShapeArt({ shape }: { shape: MaskShape | (typeof LATER_SHAPES)[number] }) {
  const common = { fill: "none", stroke: "currentColor", strokeWidth: 1.6 };
  return (
    <svg width="32" height="32" viewBox="0 0 32 32" aria-hidden="true">
      <rect x="3" y="3" width="26" height="26" rx="2" {...common} />
      {shape === "split" && <line x1="3" y1="16" x2="29" y2="16" {...common} />}
      {shape === "filmstrip" && (
        <>
          <line x1="3" y1="11" x2="29" y2="11" {...common} />
          <line x1="3" y1="21" x2="29" y2="21" {...common} />
        </>
      )}
      {shape === "circle" && <circle cx="16" cy="16" r="7.5" {...common} />}
      {shape === "rect" && <rect x="9" y="9" width="14" height="14" {...common} />}
      {shape === "text" && <path d="M10 10h12M16 10v13" {...common} />}
      {shape === "brush" && <path d="M10 22c3 0 4-2 4-4l7-8 2 2-8 7c-1 2-3 3-5 3z" {...common} />}
      {shape === "pen" && <path d="M16 9l6 7-6 7-6-7zM16 16v7" {...common} />}
    </svg>
  );
}

/**
 * Video → Maske (Vorlage 095619): Masken-Chips mit „+“, Formkacheln, Maskeneinstellungen. Jede
 * Maske ist ein eigener `core.mask`-Effekt; bearbeitet wird über den Bezug `core.mask#<id>`, damit
 * Raute, Keyframes und Zurücksetzen wie bei allen Parametern funktionieren. Werte in Prozent der
 * Ebene (Anzeigerichtung): Position = Versatz der Mitte, Größe = Breite/Höhe.
 */
export function MaskSegment({ clip, target = "clip" }: { clip: Clip; target?: MaskTarget }) {
  const { t, i18n } = useTranslation();
  const seq = useEditor(selectRootSequence);
  const media = useEditor((s) => s.project.media);
  const dispatch = useEditor((s) => s.dispatch);
  const endGesture = useEditor((s) => s.endGesture);
  const at = useClipTime(clip);
  const masks = clipMasks(clip, target);
  const [wanted, setWanted] = useState<string | null>(null);
  const mask = masks.find((m) => m.id === wanted) ?? masks[0];
  const index = mask ? masks.indexOf(mask) : -1;
  const aspect = layerAspect(seq, clip, media);
  const shape = mask ? maskShape(mask) : null;
  const ref = mask ? effectRef(MASK_EFFECT, mask.id) : MASK_EFFECT;
  const lang = i18n.language;
  // Die gewählte Maske bekommt Griffe im Player, solange dieses Segment offen ist.
  const maskId = mask?.id;
  useEffect(() => {
    useUi.getState().setMaskEdit(maskId ? { clipId: clip.id, maskId } : null);
  }, [clip.id, maskId]);
  useEffect(() => () => useUi.getState().setMaskEdit(null), []);
  const option = (name: string, value: string) => {
    const o = paramSpec(MASK_EFFECT, name).options?.find((x) => x.value === value);
    return o ? (lang.startsWith("de") ? o.label.de : o.label.en) : value;
  };
  const maskName = (i: number) => t("inspector.maskName", { n: i + 1 });

  const set = (values: Record<string, ParamValue>, gesture?: string) =>
    dispatch(setClipParams(seq.id, clip.id, ref, values, gesture, at ?? undefined));
  const add = (s: MaskShape) => {
    const m = newMask(s, aspect, target);
    dispatch(addMask(seq.id, clip.id, m));
    setWanted(m.id);
  };
  const remove = (id: string) => dispatch(removeMask(seq.id, clip.id, id));
  const choose = (s: MaskShape) => {
    if (mask) dispatch(setMaskShape(seq.id, clip.id, mask.id, s, aspect));
    else add(s);
  };
  const defaults: Record<string, ParamValue> = shape
    ? {
        position: [0, 0],
        rotation: 0,
        feather: 0,
        roundness: 0,
        invert: false,
        ...maskShapeDefaults(shape, aspect),
      }
    : {};
  const atDefault =
    !!mask &&
    Object.entries(defaults).every(
      ([name, v]) =>
        (mask.params[name]?.keyframes?.length ?? 0) === 0 &&
        JSON.stringify(mask.params[name]?.value ?? paramSpec(MASK_EFFECT, name).default) ===
          JSON.stringify(v),
    );
  const invert = mask?.params.invert?.value === true;
  const row = (name: string) => (
    <ParamRow
      key={name}
      effectId={ref}
      name={name}
      effect={mask}
      at={at}
      onChange={(v, g) => set({ [name]: v }, g)}
      onEnd={endGesture}
      trailing={<KeyframeControl clip={clip} effectId={ref} names={[name]} at={at} />}
    />
  );

  return (
    <>
      <Section
        title={t("inspector.mask")}
        enabled={masks.length === 0 || masks.some((m) => m.enabled)}
        onEnabledChange={
          masks.length > 0
            ? (on) => dispatch(setMasksEnabled(seq.id, clip.id, on, target))
            : undefined
        }
      >
        <div className="mask-chips">
          {masks.map((m, i) => (
            <span
              key={m.id}
              className={["mask-chip", m === mask ? "is-selected" : "", m.enabled ? "" : "is-off"]
                .join(" ")
                .trim()}
              onContextMenu={(e) =>
                openContextMenu(e, [
                  {
                    label: m.enabled ? t("inspector.maskDisable") : t("inspector.maskEnable"),
                    onSelect: () =>
                      dispatch(
                        setEffectEnabled(seq.id, clip.id, effectRef(MASK_EFFECT, m.id), !m.enabled),
                      ),
                  },
                  { label: t("inspector.maskRemove"), onSelect: () => remove(m.id) },
                ])
              }
            >
              <button
                type="button"
                className="mask-chip__label"
                aria-pressed={m === mask}
                onClick={() => setWanted(m.id)}
              >
                {maskName(i)} {option("shape", maskShape(m))}
              </button>
              <button
                type="button"
                className="mask-chip__remove"
                aria-label={t("inspector.maskRemove")}
                title={t("inspector.maskRemove")}
                onClick={() => remove(m.id)}
              >
                <X size={12} />
              </button>
            </span>
          ))}
          <IconButton
            icon={Plus}
            size="sm"
            label={t("inspector.maskAdd")}
            disabled={masks.length >= MAX_MASKS}
            onClick={() => add("rect")}
          />
        </div>
        <div className="mask-shapes" role="radiogroup" aria-label={t("inspector.mask")}>
          {MASK_SHAPES.map((s) => (
            <button
              key={s}
              type="button"
              role="radio"
              aria-checked={s === shape}
              className={["speed-tile", "mask-tile", s === shape ? "is-selected" : ""]
                .join(" ")
                .trim()}
              onClick={() => choose(s)}
            >
              <span className="speed-tile__art">
                <ShapeArt shape={s} />
              </span>
              <span className="speed-tile__label">{option("shape", s)}</span>
            </button>
          ))}
          {LATER_SHAPES.map((s) => (
            <button
              key={s}
              type="button"
              className="speed-tile mask-tile"
              disabled
              title={t("inspector.comingLater")}
            >
              <span className="speed-tile__art">
                <ShapeArt shape={s} />
              </span>
              <span className="speed-tile__label">{t(`inspector.maskShapes.${s}`)}</span>
            </button>
          ))}
        </div>
      </Section>
      {mask && shape && (
        <Section
          title={t("inspector.maskSettings")}
          actions={
            <>
              <IconButton
                icon={Contrast}
                size="sm"
                label={t("inspector.maskInvert")}
                active={invert}
                onClick={() => set({ invert: !invert })}
              />
              <ResetButton isDefault={atDefault} onReset={() => set(defaults)} />
              <KeyframeControl clip={clip} effectId={ref} names={ANIMATED} at={at} />
            </>
          }
        >
          {row("position")}
          {row("rotation")}
          {shape !== "split" && row("size")}
          {row("feather")}
          {shape === "rect" && row("roundness")}
          {index > 0 && (
            <PropertyRow label={paramLabel(paramSpec(MASK_EFFECT, "mode"), lang)}>
              <Select
                value={String(mask.params.mode?.value ?? "add")}
                ariaLabel={paramLabel(paramSpec(MASK_EFFECT, "mode"), lang)}
                options={(paramSpec(MASK_EFFECT, "mode").options ?? []).map((o) => ({
                  value: o.value,
                  label: lang.startsWith("de") ? o.label.de : o.label.en,
                }))}
                onChange={(v) => set({ mode: v })}
              />
            </PropertyRow>
          )}
        </Section>
      )}
      <Section title={t("inspector.maskTrack")} defaultOpen={false}>
        <PropertyRow label={t("inspector.maskTrackDirection")}>
          <Select
            value="both"
            disabled
            ariaLabel={t("inspector.maskTrackDirection")}
            options={[{ value: "both", label: t("inspector.maskTrackBoth") }]}
            onChange={() => {}}
          />
        </PropertyRow>
        <div className="mask-track-actions">
          <button
            type="button"
            className="inspector__footer-button"
            disabled
            title={t("inspector.comingLater")}
          >
            {t("inspector.maskTrackRun")}
          </button>
        </div>
      </Section>
    </>
  );
}
