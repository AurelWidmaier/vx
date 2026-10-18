import type { TFunction } from "i18next";
import type { MenuEntry } from "../ui/menu-store";
import { commandEntry } from "./commands/menu";

/** Einträge „Ansicht“ – auch vom Layout-Knopf rechts in der Kopfzeile genutzt. */
export function viewMenuEntries(t: TFunction): MenuEntry[] {
  return [
    commandEntry("view.toggleMediaPool", t, { checkable: true }),
    commandEntry("view.toggleInspector", t, { checkable: true }),
    commandEntry("view.toggleTimeline", t, { checkable: true }),
    { kind: "separator" },
    commandEntry("timeline.markerList", t),
    { kind: "separator" },
    commandEntry("view.resetLayout", t),
  ];
}
