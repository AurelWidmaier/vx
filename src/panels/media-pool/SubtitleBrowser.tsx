import { Captions, FileDown, FileUp, Plus, Sparkles } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useCommand } from "../../app/commands/useCommand";
import { useAutoSubtitles } from "../../editor/auto-subtitle-actions";
import { Button } from "../../ui/Button";

/**
 * Asset-Browser → Untertitel: Datei (SRT/VTT) importieren, einzelnen Untertitel am Kopf hinzufügen,
 * als SRT exportieren, automatisch per Spracherkennung (whisper, lokal) erzeugen.
 */
export function SubtitleBrowser() {
  const { t } = useTranslation();
  const add = useCommand("subtitles.add");
  const imp = useCommand("subtitles.import");
  const exp = useCommand("subtitles.export");
  const auto = useCommand("subtitles.auto");
  // Neu zeichnen, wenn die Untertitelung startet/endet (Knopf sperren).
  const running = useAutoSubtitles((s) => s.running);
  return (
    <div className="media-pool__main">
      <nav className="media-nav" aria-label={t("mediaPool.categories.subtitles")}>
        <span className="media-nav__item is-active">{t("subtitles.manual")}</span>
      </nav>
      <div className="media-pool__content subtitle-browser">
        <Captions size={36} strokeWidth={1.25} className="subtitle-browser__icon" aria-hidden />
        <Button variant="primary" icon={Plus} disabled={!add.enabled} onClick={add.run}>
          {add.label}
        </Button>
        <Button icon={FileUp} disabled={!imp.enabled} onClick={imp.run}>
          {imp.label}
        </Button>
        <Button icon={FileDown} disabled={!exp.enabled} onClick={exp.run}>
          {exp.label}
        </Button>
        <Button icon={Sparkles} disabled={!auto.enabled || running} onClick={auto.run}>
          {running ? t("subtitles.autoRunning") : t("subtitles.auto")}
        </Button>
      </div>
    </div>
  );
}
