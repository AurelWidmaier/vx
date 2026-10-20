import { useCommand } from "../../app/commands/useCommand";
import { Switch } from "../../ui/Switch";

/** Schalter für einen Befehl mit Zustand (`checked`), z. B. `color.toggleManagement`. */
export function CommandSwitch({ id, label }: { id: string; label?: string }) {
  const cmd = useCommand(id);
  return (
    <Switch
      checked={cmd.checked ?? false}
      onChange={() => cmd.run()}
      label={label}
      ariaLabel={cmd.label}
      disabled={!cmd.enabled}
    />
  );
}
