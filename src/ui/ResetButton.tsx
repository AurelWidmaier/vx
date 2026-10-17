import { RotateCcw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { IconButton } from "./IconButton";

/** Setzt einen Wert bzw. Abschnitt auf den Standard zurück; deaktiviert, wenn schon Standard. */
export function ResetButton({
  onReset,
  isDefault,
  label,
}: {
  onReset(): void;
  isDefault: boolean;
  label?: string;
}) {
  const { t } = useTranslation();
  return (
    <IconButton
      icon={RotateCcw}
      size="sm"
      label={label ?? t("ui.reset")}
      disabled={isDefault}
      onClick={onReset}
    />
  );
}
