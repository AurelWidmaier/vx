import { ChevronDown } from "lucide-react";
import { useTranslation } from "react-i18next";
import { openMenuAt } from "../ui/menu-store";
import { commandEntry } from "./commands/menu";
import { viewMenuEntries } from "./view-menu";

/** „Menü“-Knopf wie in der Vorlage: Datei-Befehle oben, Ansicht als Untermenü – alles Befehle der Registry. */
export function AppMenu() {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      className="button button--secondary button--sm title-bar__menu"
      aria-haspopup="menu"
      onClick={(e) =>
        openMenuAt(e.currentTarget, [
          commandEntry("file.home", t),
          commandEntry("file.new", t),
          commandEntry("file.open", t),
          { kind: "separator" },
          commandEntry("file.save", t),
          commandEntry("file.saveAs", t),
          commandEntry("file.export", t),
          commandEntry("file.exportStill", t),
          { kind: "separator" },
          commandEntry("project.settings", t),
          { kind: "separator" },
          { kind: "submenu", label: t("view.menu"), items: viewMenuEntries(t) },
          { kind: "separator" },
          commandEntry("app.shortcuts", t),
          commandEntry("app.connectClaude", t),
        ])
      }
    >
      {t("app.menu")}
      <ChevronDown size={12} strokeWidth={2} />
    </button>
  );
}
