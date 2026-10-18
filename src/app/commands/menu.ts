import type { TFunction } from "i18next";
import type { MenuEntry } from "../../ui/menu-store";
import { useUi } from "../ui-store";
import { shortcutFor } from "./keymap-store";
import { registry } from "./registry";
import type { CommandId } from "./types";

/**
 * Menü-Eintrag aus einem Befehl: Titel, aktuelle Taste, möglich/Haken – Auslösen nur über die
 * Registry. `label` überschreibt den Titel (z. B. „Audio wiederherstellen“ statt „extrahieren“).
 */
export function commandEntry(
  id: CommandId,
  t: TFunction,
  { label, checkable = false }: { label?: string; checkable?: boolean } = {},
): MenuEntry {
  const command = registry.get(id);
  return {
    label: label ?? (command ? t(command.titleKey) : id),
    icon: command?.icon,
    shortcut: shortcutFor(id),
    disabled: !registry.isEnabled(id),
    checked: checkable || command?.checked ? registry.isChecked(id) : undefined,
    onSelect: () => void registry.execute(id, useUi.getState().focusArea),
  };
}
