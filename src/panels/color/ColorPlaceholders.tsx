import { Activity, Images } from "lucide-react";
import { useTranslation } from "react-i18next";
import { EmptyState } from "../../ui/Feedback";

/** Referenzbilder (Galerie) – folgt mit Phase 7 (docs/PLAN-farbe.md). */
export function ColorStillsPanel() {
  const { t } = useTranslation();
  return <EmptyState icon={Images} title={t("grade.stillsEmpty")} />;
}

/** Scopes – folgen mit Phase 2 (docs/PLAN-farbe.md). */
export function ColorScopesPanel() {
  const { t } = useTranslation();
  return <EmptyState icon={Activity} title={t("grade.scopesEmpty")} />;
}
