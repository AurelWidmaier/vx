import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";

/**
 * Kleiner Namensdialog (Vorlagen speichern/umbenennen): Feld mit Vorschlag, Enter speichert,
 * leere Namen gehen nicht.
 */
export function NameDialog({
  title,
  label,
  initial,
  onSubmit,
  onClose,
}: {
  title: string;
  label: string;
  initial: string;
  onSubmit(name: string): void;
  onClose(): void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(initial);
  const valid = name.trim().length > 0;
  const submit = () => {
    if (!valid) return;
    onSubmit(name.trim());
    onClose();
  };
  return (
    <Dialog
      title={title}
      onClose={onClose}
      width={380}
      footer={
        <>
          <Button onClick={onClose}>{t("shortcuts.cancel")}</Button>
          <Button variant="primary" disabled={!valid} onClick={submit}>
            {t("shortcuts.save")}
          </Button>
        </>
      }
    >
      <label className="speed-name">
        <span>{label}</span>
        <input
          className="speed-name__input"
          data-autofocus
          value={name}
          maxLength={60}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") submit();
          }}
        />
      </label>
    </Dialog>
  );
}
