import { useTranslation } from "react-i18next";
import { useSaveStatus } from "../editor/save-status";
import { selectIsDirty, useEditor } from "../editor/store";

/** „Automatisch gespeichert: 17:47:39“ mit Akzentpunkt; ohne Speichervorgang „Nicht gespeichert“. */
export function SaveStatus() {
  const { t, i18n } = useTranslation();
  const status = useSaveStatus((s) => s.status);
  const dirty = useEditor(selectIsDirty);
  if (!status) {
    return dirty ? (
      <span className="save-status save-status--pending">{t("status.unsaved")}</span>
    ) : null;
  }
  const time = new Date(status.at).toLocaleTimeString(i18n.language, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  return (
    <span className="save-status">
      <span className="save-status__dot" aria-hidden />
      {t(status.kind === "autosave" ? "status.autosaved" : "status.saved", { time })}
    </span>
  );
}
