import { useTranslation } from "react-i18next";
import { FRAME_RATES, setSequenceFrameRate, setSequenceSize } from "../../editor/commands/project";
import { ASPECT_PRESETS, presetForSize, type AspectPreset } from "../../editor/new-project";
import { selectRootSequence, useEditor } from "../../editor/store";
import { snapToFrame } from "../../editor/time";
import { useTransport } from "../../editor/transport";
import { formatFrameRate } from "../../ui/format";

const CUSTOM = "custom";

// Ohne Auswahl zeigt der Inspector die Projekteinstellungen (wie in der UI-Referenz).
export function InspectorPanel() {
  const { t, i18n } = useTranslation();
  const name = useEditor((s) => s.project.name);
  const sequence = useEditor(selectRootSequence);
  const dispatch = useEditor((s) => s.dispatch);
  const { width, height, frameRate } = sequence.format;
  const preset = presetForSize(width, height) ?? CUSTOM;

  const onFormatChange = (value: string) => {
    if (value === CUSTOM) return;
    const size = ASPECT_PRESETS[value as AspectPreset];
    dispatch(setSequenceSize(sequence.id, size.width, size.height));
  };

  const rateKey = (r: { num: number; den: number }) => `${r.num}/${r.den}`;
  const onFrameRateChange = (value: string) => {
    const rate = FRAME_RATES.find((r) => rateKey(r) === value);
    if (!rate) return;
    dispatch(setSequenceFrameRate(sequence.id, rate));
    // Abspielkopf auf das neue Bildraster setzen.
    const { playhead, setPlayhead } = useTransport.getState();
    setPlayhead(snapToFrame(playhead, rate));
  };
  const knownRate = FRAME_RATES.some((r) => rateKey(r) === rateKey(frameRate));

  return (
    <div className="inspector">
      <h3 className="inspector__section">{t("inspector.project")}</h3>
      <dl className="property-list">
        <div className="property-list__row">
          <dt>{t("inspector.name")}</dt>
          <dd>{name}</dd>
        </div>
        <div className="property-list__row">
          <dt>
            <label htmlFor="inspector-format">{t("inspector.format")}</label>
          </dt>
          <dd>
            <select
              id="inspector-format"
              className="select"
              value={preset}
              onChange={(e) => onFormatChange(e.target.value)}
            >
              {Object.keys(ASPECT_PRESETS).map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
              {preset === CUSTOM && <option value={CUSTOM}>{t("inspector.custom")}</option>}
            </select>
          </dd>
        </div>
        <div className="property-list__row">
          <dt>{t("inspector.resolution")}</dt>
          <dd>
            {width} × {height}
          </dd>
        </div>
        <div className="property-list__row">
          <dt>
            <label htmlFor="inspector-frame-rate">{t("inspector.frameRate")}</label>
          </dt>
          <dd>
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
                <option value={rateKey(frameRate)}>
                  {formatFrameRate(frameRate, i18n.language)}
                </option>
              )}
            </select>
          </dd>
        </div>
      </dl>
      <p className="inspector__hint">{t("inspector.emptyHint")}</p>
    </div>
  );
}
