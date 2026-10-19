import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  addUserPreset,
  renameUserPreset,
  type PresetNameDialog,
} from "../editor/user-speed-presets";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { toast } from "../ui/toast-store";

/** Name für eine neue eigene Kurven-Vorlage bzw. zum Umbenennen. */
export function SpeedPresetNameDialog({
  dialog,
  onClose,
}: {
  dialog: PresetNameDialog;
  onClose(): void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(dialog.initial);
  const valid = name.trim().length > 0;
  const submit = () => {
    if (!valid) return;
    if (dialog.mode === "save") {
      addUserPreset(name, dialog.points);
      toast({
        kind: "success",
        title: t("speedPresets.saved", { name: name.trim() }),
        duration: 2500,
      });
    } else {
      renameUserPreset(dialog.id, name);
    }
    onClose();
  };
  return (
    <Dialog
      title={t(dialog.mode === "save" ? "speedPresets.saveTitle" : "speedPresets.renameTitle")}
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
        <span>{t("speedPresets.nameLabel")}</span>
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
