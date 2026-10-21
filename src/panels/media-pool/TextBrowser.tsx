import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { TEXT_STYLES, addTextClip, type TextStyle } from "../../editor/text-actions";
import { loadCore } from "../../engine/core";

/** Vorschaubild einer Vorlage: mit vx-text gerastert (wie im Bild), als Bild-URL. */
async function renderStyle(style: TextStyle, label: string): Promise<string | null> {
  const core = await loadCore();
  const params = { text: label, ...style.params };
  // Größen wie in einer 1080er-Sequenz, das Bild wird in der Kachel verkleinert.
  const img = core.textRasterizeParams(JSON.stringify(params), 1080);
  const canvas = document.createElement("canvas");
  canvas.width = img.width;
  canvas.height = img.height;
  const g = canvas.getContext("2d");
  if (!g) return null;
  g.putImageData(new ImageData(new Uint8ClampedArray(img.rgba), img.width, img.height), 0, 0);
  img.free();
  return canvas.toDataURL("image/png");
}

/**
 * Asset-Browser → Text: Vorlagen (eigenes Design, `presets/text-styles.json`) mit Vorschau aus
 * demselben Rasterer wie Player und Export. Klick legt einen Text-Clip am Abspielkopf an.
 */
export function TextBrowser() {
  const { t, i18n } = useTranslation();
  return (
    <div className="media-pool__main">
      <nav className="media-nav" aria-label={t("mediaPool.categories.text")}>
        <span className="media-nav__item is-active">{t("text.styles")}</span>
      </nav>
      <div className="media-pool__content">
        <div className="text-style-grid">
          {TEXT_STYLES.map((s) => (
            <TextStyleTile
              key={s.id}
              style={s}
              label={i18n.language.startsWith("de") ? s.label.de : s.label.en}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

function TextStyleTile({ style, label }: { style: TextStyle; label: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void renderStyle(style, label).then((u) => alive && setUrl(u));
    return () => {
      alive = false;
    };
  }, [style, label]);
  return (
    <button
      type="button"
      className="text-style"
      title={label}
      onClick={() => addTextClip(style.id)}
    >
      <span className="text-style__preview">
        {url && <img src={url} alt="" draggable={false} />}
      </span>
      <span className="text-style__name">{label}</span>
    </button>
  );
}
