import { useTranslation } from "react-i18next";
import {
  addUserPreset,
  renameUserPreset,
  type PresetNameDialog,
} from "../editor/user-speed-presets";
import { toast } from "../ui/toast-store";
import { NameDialog } from "./NameDialog";

/** Name für eine neue eigene Kurven-Vorlage bzw. zum Umbenennen. */
export function SpeedPresetNameDialog({
  dialog,
  onClose,
}: {
  dialog: PresetNameDialog;
  onClose(): void;
}) {
  const { t } = useTranslation();
  return (
    <NameDialog
      title={t(dialog.mode === "save" ? "speedPresets.saveTitle" : "speedPresets.renameTitle")}
      label={t("speedPresets.nameLabel")}
      initial={dialog.initial}
      onClose={onClose}
      onSubmit={(name) => {
        if (dialog.mode === "save") {
          addUserPreset(name, dialog.points);
          toast({ kind: "success", title: t("speedPresets.saved", { name }), duration: 2500 });
        } else {
          renameUserPreset(dialog.id, name);
        }
      }}
    />
  );
}
