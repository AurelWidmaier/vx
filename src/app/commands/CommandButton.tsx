import { Pipette, type LucideIcon } from "lucide-react";
import { useUi, type PipetteTarget } from "../ui-store";
import { Button } from "../../ui/Button";
import { IconButton } from "../../ui/IconButton";
import { Tooltip } from "../../ui/Tooltip";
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

/** Text-Knopf für einen App-Befehl (z. B. „Zurücksetzen“ im Kurven-Editor); Taste im Tooltip. */
export function CommandTextButton({
  id,
  label,
  variant = "secondary",
}: {
  id: string;
  label?: string;
  variant?: "primary" | "secondary";
}) {
  const cmd = useCommand(id);
  return (
    <Tooltip label={label ?? cmd.label} shortcut={cmd.shortcut}>
      <Button variant={variant} size="sm" disabled={!cmd.enabled} onClick={cmd.run}>
        {label ?? cmd.label}
      </Button>
    </Tooltip>
  );
}

/**
 * Pipette mit festem Ziel (HSL, eine Tonkurve): setzt das Ziel und führt dann den Befehl
 * `color.pipette` aus. Eingeschaltet erscheint nur der Knopf des aktiven Ziels.
 */
export function PipetteButton({ target, label }: { target: PipetteTarget; label?: string }) {
  const cmd = useCommand("color.pipette");
  const active = useUi((s) => s.pipette === target);
  return (
    <IconButton
      icon={Pipette}
      label={label ?? cmd.label}
      shortcut={cmd.shortcut}
      disabled={!cmd.enabled}
      active={active}
      size="sm"
      onClick={() => {
        const ui = useUi.getState();
        if (ui.pipette !== null && ui.pipette !== target) ui.setPipette(null);
        ui.setPipetteTarget(target);
        cmd.run();
      }}
    />
  );
}
