import type { MenuEntry } from "../ui/menu-store";
import { isPanelCollapsed, resetLayout, togglePanel, type CollapsiblePanel } from "./layout";

/** Einträge „Ansicht“ – auch vom Layout-Knopf rechts in der Kopfzeile genutzt. */
export function viewMenuEntries(t: (key: string) => string): MenuEntry[] {
  const entry = (id: CollapsiblePanel, key: string): MenuEntry => ({
    label: t(key),
    checked: !isPanelCollapsed(id),
    onSelect: () => togglePanel(id),
  });
  return [
    entry("media-pool", "view.mediaPool"),
    entry("inspector", "view.inspector"),
    entry("timeline", "view.timeline"),
    { kind: "separator" },
    { label: t("view.resetLayout"), onSelect: resetLayout },
  ];
}
