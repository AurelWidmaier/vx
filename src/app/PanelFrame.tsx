import { useTranslation } from "react-i18next";
import { PanelErrorBoundary } from "./PanelErrorBoundary";
import type { ShortcutContext } from "./commands/types";
import { getPanel } from "./panel-registry";
import { useUi } from "./ui-store";

/** Panel → Tasten-Kontext: der zuletzt angeklickte bzw. fokussierte Bereich bestimmt, welche Tasten gelten. */
const FOCUS: Record<string, ShortcutContext> = {
  timeline: "timeline",
  preview: "player",
  inspector: "inspector",
  "media-pool": "mediaPool",
  "color-grading": "color",
  "color-clips": "color",
  "color-scopes": "color",
  "color-stills": "color",
};

/** Rahmen (Karte) um ein registriertes Panel; Titelzeile nur, wenn das Panel sie wünscht. */
export function PanelFrame({ panelId }: { panelId: string }) {
  const { t } = useTranslation();
  const { titleKey, component: Content, showTitle } = getPanel(panelId);
  return (
    <section
      className="panel"
      aria-label={t(titleKey)}
      onPointerDownCapture={() => useUi.getState().setFocusArea(FOCUS[panelId] ?? "global")}
      onFocusCapture={() => useUi.getState().setFocusArea(FOCUS[panelId] ?? "global")}
    >
      {showTitle && <header className="panel__header">{t(titleKey)}</header>}
      <div className="panel__body">
        <PanelErrorBoundary>
          <Content />
        </PanelErrorBoundary>
      </div>
    </section>
  );
}
