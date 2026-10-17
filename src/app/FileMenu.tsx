import { ChevronDown } from "lucide-react";
import { useTranslation } from "react-i18next";
import { goHome, openProjectDialog, saveProject, saveProjectAs } from "../editor/project-actions";
import { openMenuAt } from "../ui/menu-store";

/** Datei-Menü in der Titelleiste (ab M2 aus der Command-Registry gefüllt). */
export function FileMenu() {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      className="button button--ghost button--sm title-bar__menu"
      aria-haspopup="menu"
      onClick={(e) =>
        openMenuAt(e.currentTarget, [
          { label: t("file.home"), shortcut: "Mod+N", onSelect: () => void goHome() },
          { label: t("file.open"), shortcut: "Mod+O", onSelect: () => void openProjectDialog() },
          { kind: "separator" },
          { label: t("file.save"), shortcut: "Mod+S", onSelect: () => void saveProject() },
          {
            label: t("file.saveAs"),
            shortcut: "Mod+Shift+S",
            onSelect: () => void saveProjectAs(),
          },
        ])
      }
    >
      {t("file.menu")}
      <ChevronDown size={12} strokeWidth={2} />
    </button>
  );
}
