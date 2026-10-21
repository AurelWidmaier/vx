import { useState } from "react";
import { useTranslation } from "react-i18next";
import { FRAME_RATES, setSequenceFrameRate, setSequenceSize } from "../../editor/commands/project";
import { ASPECT_PRESETS, presetForSize, type AspectPreset } from "../../editor/new-project";
import { selectRootSequence, useEditor } from "../../editor/store";
import { snapToFrame } from "../../editor/time";
import { useTransport } from "../../editor/transport";
import { Button } from "../../ui/Button";
import { Dialog } from "../../ui/Dialog";
import { formatFrameRate } from "../../ui/format";
import { CommandSwitch } from "./CommandSwitch";

const CUSTOM = "custom";
const rateKey = (r: { num: number; den: number }) => `${r.num}/${r.den}`;

/**
 * Inspector ohne Auswahl: „Einzelheiten“ des Projekts als zweispaltige Liste (Vorlage
 * 174653.png), Änderungen über „Ändern“ in einem Dialog.
 */
export function ProjectDetails() {
  const { t, i18n } = useTranslation();
  const name = useEditor((s) => s.project.name);
  const filePath = useEditor((s) => s.filePath);
  const { width, height, frameRate } = useEditor(selectRootSequence).format;
  const managed = useEditor((s) => s.project.colorManagement);
  const [editing, setEditing] = useState(false);
  const preset = presetForSize(width, height);
  const dropFrame = frameRate.den === 1001 && frameRate.num !== 24000;

  return (
    <div className="inspector">
      <header className="inspector__bar">
        <span className="inspector__tab is-active">{t("inspector.details")}</span>
      </header>
      <div className="inspector__body">
        <dl className="details">
          <DetailRow label={t("inspector.name")} value={name} />
          <DetailRow label={t("inspector.path")} value={filePath ?? t("inspector.notSaved")} />
          <hr className="details__divider" />
          <DetailRow label={t("inspector.aspect")} value={preset ?? t("inspector.custom")} />
          <DetailRow label={t("inspector.resolution")} value={`${width} × ${height}`} />
          <DetailRow
            label={t("inspector.frameRate")}
            value={
              formatFrameRate(frameRate, i18n.language) +
              (dropFrame ? ` (${t("inspector.dropFrame")})` : "")
            }
          />
          <DetailRow
            label={t("color.management")}
            value={t(managed ? "color.managementOn" : "color.managementOff")}
          />
        </dl>
        <section className="global-edits" aria-label={t("inspector.globalEdits")}>
          <h3 className="global-edits__title">{t("inspector.globalEdits")}</h3>
          <div className="global-edits__row">
            <span>{t("inspector.loudnessAll")}</span>
            <CommandSwitch id="audio.normalizeAll" />
          </div>
        </section>
      </div>
      <footer className="inspector__footer">
        <button type="button" className="inspector__footer-button" onClick={() => setEditing(true)}>
          {t("inspector.change")}
        </button>
      </footer>
      {editing && <ProjectSettingsDialog onClose={() => setEditing(false)} />}
    </div>
  );
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="details__row">
      <dt>{label}:</dt>
      <dd title={value}>{value}</dd>
    </div>
  );
}

/** Format und Bildrate ändern; jede Auswahl ist sofort ein eigener Befehl (Undo einzeln). */
function ProjectSettingsDialog({ onClose }: { onClose(): void }) {
  const { t, i18n } = useTranslation();
  const sequence = useEditor(selectRootSequence);
  const dispatch = useEditor((s) => s.dispatch);
  const { width, height, frameRate } = sequence.format;
  const preset = presetForSize(width, height) ?? CUSTOM;
  const knownRate = FRAME_RATES.some((r) => rateKey(r) === rateKey(frameRate));

  const onFormatChange = (value: string) => {
    if (value === CUSTOM) return;
    const size = ASPECT_PRESETS[value as AspectPreset];
    dispatch(setSequenceSize(sequence.id, size.width, size.height));
  };
  const onFrameRateChange = (value: string) => {
    const rate = FRAME_RATES.find((r) => rateKey(r) === value);
    if (!rate) return;
    dispatch(setSequenceFrameRate(sequence.id, rate));
    // Abspielkopf auf das neue Bildraster setzen.
    const { playhead, setPlayhead } = useTransport.getState();
    setPlayhead(snapToFrame(playhead, rate));
  };

  return (
    <Dialog
      title={t("inspector.settingsTitle")}
      onClose={onClose}
      width={360}
      footer={
        <Button variant="primary" onClick={onClose}>
          {t("inspector.done")}
        </Button>
      }
    >
      <div className="details-form">
        <span>{t("color.management")}</span>
        <CommandSwitch id="color.toggleManagement" />
        <label htmlFor="inspector-format">{t("inspector.aspect")}</label>
        <select
          id="inspector-format"
          className="select"
          value={preset}
          onChange={(e) => onFormatChange(e.target.value)}
          data-autofocus
        >
          {Object.keys(ASPECT_PRESETS).map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
          {preset === CUSTOM && <option value={CUSTOM}>{t("inspector.custom")}</option>}
        </select>
        <label htmlFor="inspector-frame-rate">{t("inspector.frameRate")}</label>
        <select
          id="inspector-frame-rate"
          className="select"
          value={rateKey(frameRate)}
          onChange={(e) => onFrameRateChange(e.target.value)}
        >
          {FRAME_RATES.map((r) => (
            <option key={rateKey(r)} value={rateKey(r)}>
              {formatFrameRate(r, i18n.language)}
              {r.den === 1001 && r.num !== 24000 ? ` (${t("inspector.dropFrame")})` : ""}
            </option>
          ))}
          {!knownRate && (
            <option value={rateKey(frameRate)}>{formatFrameRate(frameRate, i18n.language)}</option>
          )}
        </select>
      </div>
    </Dialog>
  );
}
