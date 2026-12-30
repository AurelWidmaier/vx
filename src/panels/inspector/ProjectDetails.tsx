import { useTranslation } from "react-i18next";
import { registry } from "../../app/commands/registry";
import { useUi } from "../../app/ui-store";
import { aspectName } from "../../editor/new-project";
import { selectRootSequence, useEditor } from "../../editor/store";
import { formatAspect, formatFrameRate } from "../../ui/format";
import { CommandSwitch } from "./CommandSwitch";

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
  const preset = aspectName(width, height);
  const auto = useUi((st) => st.autoFormat);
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
          <DetailRow label={t("inspector.aspect")} value={preset ?? formatAspect(width, height)} />
          <DetailRow
            label={t("inspector.resolution")}
            value={`${width} × ${height}${auto ? ` (${t("projectSettings.auto")})` : ""}`}
          />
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
        <button
          type="button"
          className="inspector__footer-button"
          onClick={() => registry.execute("project.settings", "inspector")}
        >
          {t("inspector.change")}
        </button>
      </footer>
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
