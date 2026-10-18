import type { LucideIcon } from "lucide-react";
import { IconButton } from "../../ui/IconButton";
import { registry } from "./registry";
import { useCommand } from "./useCommand";

/**
 * Icon-Knopf für einen App-Befehl: Titel, aktuelle Taste, möglich/eingeschaltet kommen aus der
 * Registry; ein Klick ruft nur `registry.execute` auf. `label` überschreibt den Titel (z. B.
 * „Rückgängig: Clip teilen“).
 */
export function CommandButton({
  id,
  icon,
  label,
  watchPlayhead,
  size,
}: {
  id: string;
  icon?: LucideIcon;
  label?: string;
  watchPlayhead?: boolean;
  size?: "sm" | "md";
}) {
  const cmd = useCommand(id, { watchPlayhead });
  const Icon = icon ?? registry.get(id)?.icon;
  if (!Icon) throw new Error(`Befehl "${id}" hat kein Symbol`);
  const checkable = registry.get(id)?.checked !== undefined;
  return (
    <IconButton
      icon={Icon}
      label={label ?? cmd.label}
      shortcut={cmd.shortcut}
      disabled={!cmd.enabled}
      active={checkable ? cmd.checked : undefined}
      size={size}
      onClick={cmd.run}
    />
  );
}
