import { useTranslation } from "react-i18next";

// Ohne Auswahl zeigt der Inspector die Projekteinstellungen (wie in der UI-Referenz).
// Werte sind Platzhalter, bis das Projektmodell existiert.
export function InspectorPanel() {
  const { t } = useTranslation();
  const rows: [string, string][] = [
    [t("inspector.name"), t("app.untitledProject")],
    [t("inspector.format"), "9:16"],
    [t("inspector.resolution"), "1080 × 1920"],
    [t("inspector.frameRate"), "30 fps"],
  ];
  return (
    <div className="inspector">
      <h3 className="inspector__section">{t("inspector.project")}</h3>
      <dl className="property-list">
        {rows.map(([label, value]) => (
          <div key={label} className="property-list__row">
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <p className="inspector__hint">{t("inspector.emptyHint")}</p>
    </div>
  );
}
