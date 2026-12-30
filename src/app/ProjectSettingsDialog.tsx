import { ArrowLeftRight } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { setSequenceSettings } from "../editor/commands/project";
import {
  DEFAULT_SETTINGS,
  FRAME_RATES,
  MAX_FRAME_EDGE,
  MIN_FRAME_EDGE,
  SIZE_PRESETS,
  evenEdge,
  settingsFromMedia,
  type SequenceSettings,
} from "../editor/new-project";
import { newProject } from "../editor/project-actions";
import { selectRootSequence, useEditor } from "../editor/store";
import { snapToFrame } from "../editor/time";
import { useTransport } from "../editor/transport";
import { CommandSwitch } from "../panels/inspector/CommandSwitch";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { formatAspect, formatFrameRate } from "../ui/format";
import { IconButton } from "../ui/IconButton";
import { NumberField } from "../ui/NumberField";
import { useUi } from "./ui-store";

const CUSTOM = "custom";
const EDGE_SPEC = { min: MIN_FRAME_EDGE, max: MAX_FRAME_EDGE, step: 2 };
const GROUPS = ["wide", "vertical", "other"] as const;
const rateKey = (r: { num: number; den: number }) => `${r.num}/${r.den}`;

/**
 * Projekteinstellungen: Voreinstellung oder freie Größe, Bildrate, Farbmanagement. Für ein neues
 * Projekt („new“) mit Namen; für die offene Sequenz („edit“) ein Undo-Schritt beim Übernehmen.
 */
export function ProjectSettingsDialog({
  mode,
  onClose,
}: {
  mode: "new" | "edit";
  onClose(): void;
}) {
  const { t, i18n } = useTranslation();
  const sequence = useEditor(selectRootSequence);
  const media = useEditor((s) => s.project.media);
  const [name, setName] = useState(() => t("app.untitledProject"));
  const [draft, setDraft] = useState<SequenceSettings>(() =>
    mode === "new"
      ? DEFAULT_SETTINGS
      : {
          width: sequence.format.width,
          height: sequence.format.height,
          frameRate: sequence.format.frameRate,
        },
  );
  const { width, height, frameRate } = draft;
  const patch = (p: Partial<SequenceSettings>) => setDraft((d) => ({ ...d, ...p }));

  const preset =
    SIZE_PRESETS.find((p) => p.size.width === width && p.size.height === height)?.id ?? CUSTOM;
  const knownRate = FRAME_RATES.some((r) => rateKey(r) === rateKey(frameRate));
  // „Wie Clip“: das erste Video der Timeline, sonst das erste im Medienpool.
  const firstClip = sequence.tracks
    .flatMap((tr) => tr.clips)
    .find((c) => c.type === "media" && media[c.mediaId]?.kind === "video");
  const source =
    firstClip?.type === "media"
      ? media[firstClip.mediaId]
      : Object.values(media).find((m) => m.kind === "video");
  const fromClip = mode === "edit" && source ? settingsFromMedia(source) : null;

  const apply = async () => {
    if (mode === "new") {
      onClose();
      await newProject(draft, name.trim() || undefined);
      return;
    }
    useEditor.getState().dispatch(setSequenceSettings(sequence.id, draft));
    useUi.getState().setAutoFormat(false);
    const { playhead, setPlayhead } = useTransport.getState();
    setPlayhead(snapToFrame(playhead, frameRate));
    onClose();
  };

  const rateLabel = (r: { num: number; den: number }) =>
    formatFrameRate(r, i18n.language) +
    (r.den === 1001 && r.num !== 24000 ? ` (${t("inspector.dropFrame")})` : "");

  return (
    <Dialog
      title={t(mode === "new" ? "projectSettings.newTitle" : "projectSettings.title")}
      onClose={onClose}
      width={460}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("file.cancel")}
          </Button>
          <Button variant="primary" onClick={() => void apply()}>
            {t(mode === "new" ? "projectSettings.create" : "projectSettings.apply")}
          </Button>
        </>
      }
    >
      <div className="details-form">
        {mode === "new" && (
          <>
            <label htmlFor="project-name">{t("inspector.name")}</label>
            <input
              id="project-name"
              className="select"
              value={name}
              data-autofocus
              onFocus={(e) => e.currentTarget.select()}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void apply();
              }}
            />
          </>
        )}
        <label htmlFor="project-preset">{t("projectSettings.preset")}</label>
        <select
          id="project-preset"
          className="select"
          value={preset}
          onChange={(e) => {
            const next = SIZE_PRESETS.find((p) => p.id === e.target.value);
            if (next) patch(next.size);
          }}
        >
          {GROUPS.map((group) => (
            <optgroup key={group} label={t(`projectSettings.group.${group}`)}>
              {SIZE_PRESETS.filter((p) => p.group === group).map((p) => (
                <option key={p.id} value={p.id}>
                  {`${t(`projectSettings.size.${p.id}`)} – ${p.size.width} × ${p.size.height}`}
                </option>
              ))}
            </optgroup>
          ))}
          {preset === CUSTOM && <option value={CUSTOM}>{t("inspector.custom")}</option>}
        </select>
        <span>{t("inspector.resolution")}</span>
        <span className="details-form__size">
          <NumberField
            value={width}
            spec={EDGE_SPEC}
            prefix={t("projectSettings.widthShort")}
            ariaLabel={t("projectSettings.width")}
            onChange={(v) => patch({ width: evenEdge(v) })}
          />
          <IconButton
            icon={ArrowLeftRight}
            size="sm"
            label={t("projectSettings.swap")}
            onClick={() => patch({ width: height, height: width })}
          />
          <NumberField
            value={height}
            spec={EDGE_SPEC}
            prefix={t("projectSettings.heightShort")}
            ariaLabel={t("projectSettings.height")}
            onChange={(v) => patch({ height: evenEdge(v) })}
          />
          <span className="details-form__hint">{formatAspect(width, height)}</span>
        </span>
        <label htmlFor="project-rate">{t("inspector.frameRate")}</label>
        <select
          id="project-rate"
          className="select"
          value={rateKey(frameRate)}
          onChange={(e) => {
            const rate = FRAME_RATES.find((r) => rateKey(r) === e.target.value);
            if (rate) patch({ frameRate: rate });
          }}
        >
          {FRAME_RATES.map((r) => (
            <option key={rateKey(r)} value={rateKey(r)}>
              {rateLabel(r)}
            </option>
          ))}
          {!knownRate && <option value={rateKey(frameRate)}>{rateLabel(frameRate)}</option>}
        </select>
        {mode === "edit" && (
          <>
            <span>{t("color.management")}</span>
            <CommandSwitch id="color.toggleManagement" />
          </>
        )}
        {fromClip && (
          <>
            <span />
            <Button variant="secondary" onClick={() => setDraft(fromClip)}>
              {t("projectSettings.fromClip", {
                format: `${fromClip.width} × ${fromClip.height}`,
              })}
            </Button>
          </>
        )}
      </div>
    </Dialog>
  );
}
