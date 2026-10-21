import { Pencil } from "lucide-react";
import { useTranslation } from "react-i18next";
import { commandEntry } from "../../app/commands/menu";
import { useCoverImage } from "../../editor/cover-actions";
import { selectRootSequence, useEditor } from "../../editor/store";
import { openMenuAt } from "../../ui/menu-store";

/**
 * Cover-Feld vor der Hauptspur: zeigt das gerenderte Titelbild (gleiche Rechnung wie der Export);
 * Klick öffnet die Cover-Befehle (Bild am Abspielkopf, aus Datei, entfernen).
 */
export function CoverField() {
  const { t } = useTranslation();
  const url = useCoverImage((s) => s.url);
  const rendering = useCoverImage((s) => s.rendering);
  const hasCover = useEditor((s) => selectRootSequence(s).cover !== undefined);
  return (
    <button
      type="button"
      className={["cover-field", hasCover && url ? "has-image" : "", rendering ? "is-busy" : ""]
        .join(" ")
        .trim()}
      style={hasCover && url ? { backgroundImage: `url("${url}")` } : undefined}
      title={t("timeline.cover")}
      aria-haspopup="menu"
      onClick={(e) =>
        openMenuAt(e.currentTarget, [
          commandEntry("cover.fromPlayhead", t),
          commandEntry("cover.fromFile", t),
          commandEntry("cover.remove", t),
        ])
      }
    >
      <Pencil size={12} strokeWidth={1.5} />
      {t("timeline.cover")}
    </button>
  );
}
