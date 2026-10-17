import { ChevronDown } from "lucide-react";
import { useTranslation } from "react-i18next";
import { goHome, openProjectDialog, saveProject, saveProjectAs } from "../editor/project-actions";
import { openMenuAt } from "../ui/menu-store";
import { viewMenuEntries } from "./view-menu";

/** Ein „Menü“-Knopf wie in der Vorlage: Datei-Befehle oben, Ansicht als Untermenü (ab M2 aus der Registry). */
export function AppMenu() {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      className="button button--secondary button--sm title-bar__menu"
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
          { kind: "separator" },
          { kind: "submenu", label: t("view.menu"), items: viewMenuEntries(t) },
        ])
      }
    >
      {t("app.menu")}
      <ChevronDown size={12} strokeWidth={2} />
    </button>
  );
}
