import { ChevronDown } from "lucide-react";
import { useTranslation } from "react-i18next";
import { openMenuAt } from "../ui/menu-store";
import { isPanelCollapsed, resetLayout, togglePanel, type CollapsiblePanel } from "./layout";

/** Menü „Ansicht“: Panels ein-/ausblenden, Layout zurücksetzen (ab M2 aus der Command-Registry). */
export function ViewMenu() {
  const { t } = useTranslation();
  const entry = (id: CollapsiblePanel, key: string) => ({
    label: t(key),
    checked: !isPanelCollapsed(id),
    onSelect: () => togglePanel(id),
  });
  return (
    <button
      type="button"
      className="button button--ghost button--sm title-bar__menu"
      aria-haspopup="menu"
      onClick={(e) =>
        openMenuAt(e.currentTarget, [
          entry("media-pool", "view.mediaPool"),
          entry("inspector", "view.inspector"),
          entry("timeline", "view.timeline"),
          { kind: "separator" },
          { label: t("view.resetLayout"), onSelect: resetLayout },
        ])
      }
    >
      {t("view.menu")}
      <ChevronDown size={12} strokeWidth={2} />
    </button>
  );
}
