import {
  AudioLines,
  Blend,
  Film,
  Palette,
  SlidersHorizontal,
  Sparkles,
  Type,
  Upload,
  type LucideIcon,
} from "lucide-react";
import { useTranslation } from "react-i18next";

// Vorläufig fest verdrahtet. Effekte/Übergänge/Filter kommen später aus den Effekt-Manifesten.
const CATEGORIES: { id: string; icon: LucideIcon; enabled: boolean }[] = [
  { id: "media", icon: Film, enabled: true },
  { id: "audio", icon: AudioLines, enabled: false },
  { id: "text", icon: Type, enabled: false },
  { id: "effects", icon: Sparkles, enabled: false },
  { id: "transitions", icon: Blend, enabled: false },
  { id: "filters", icon: Palette, enabled: false },
  { id: "adjust", icon: SlidersHorizontal, enabled: false },
];

export function MediaPoolPanel() {
  const { t } = useTranslation();
  return (
    <div className="media-pool">
      <nav className="category-bar">
        {CATEGORIES.map(({ id, icon: Icon, enabled }) => (
          <button
            key={id}
            type="button"
            className={["category-bar__item", id === "media" ? "is-active" : ""].join(" ")}
            disabled={!enabled}
            title={enabled ? undefined : t("app.comingSoon")}
          >
            <Icon size={18} strokeWidth={1.75} />
            <span>{t(`mediaPool.categories.${id}`)}</span>
          </button>
        ))}
      </nav>
      <div className="drop-zone">
        <button
          type="button"
          className="button button--primary"
          disabled
          title={t("app.comingSoon")}
        >
          <Upload size={14} strokeWidth={2} />
          {t("mediaPool.import")}
        </button>
        <p className="drop-zone__hint">{t("mediaPool.dropHint")}</p>
      </div>
    </div>
  );
}
