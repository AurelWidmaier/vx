import { Download } from "lucide-react";
import { useTranslation } from "react-i18next";

export function TitleBar() {
  const { t } = useTranslation();
  return (
    <header className="title-bar">
      <span className="title-bar__brand">VX</span>
      <span className="title-bar__project">{t("app.untitledProject")}</span>
      <button type="button" className="button button--primary" disabled title={t("app.comingSoon")}>
        <Download size={14} strokeWidth={2} />
        {t("app.export")}
      </button>
    </header>
  );
}
