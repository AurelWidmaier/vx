import { useTranslation } from "react-i18next";
import { PanelErrorBoundary } from "./PanelErrorBoundary";
import { getPanel } from "./panel-registry";

/** Rahmen (Karte) um ein registriertes Panel; Titelzeile nur, wenn das Panel sie wünscht. */
export function PanelFrame({ panelId }: { panelId: string }) {
  const { t } = useTranslation();
  const { titleKey, component: Content, showTitle } = getPanel(panelId);
  return (
    <section className="panel" aria-label={t(titleKey)}>
      {showTitle && <header className="panel__header">{t(titleKey)}</header>}
      <div className="panel__body">
        <PanelErrorBoundary>
          <Content />
        </PanelErrorBoundary>
      </div>
    </section>
  );
}
