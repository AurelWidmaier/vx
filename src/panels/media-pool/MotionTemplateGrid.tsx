import { Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { defaultMotionScript } from "../../editor/motion";
import {
  addMotionTemplate,
  loadMotionTemplates,
  MOTION_TEMPLATES,
  removeMotionTemplate,
  templateLabel,
  useMotionTemplates,
  type MotionTemplate,
} from "../../editor/motion-templates";
import { loadCore } from "../../engine/core";
import { openContextMenu } from "../../ui/menu-store";

/** Größe der Vorschau (Hochformat wie die meisten Sequenzen). */
const PREVIEW = { width: 1080, height: 1920, scale: 0.15 };

/** Vorschaubild einer Vorlage bei 60 % ihrer Dauer (vx-motion per WASM, wie Vorschau und Export). */
async function renderPreview(tpl: MotionTemplate): Promise<string | null> {
  const core = await loadCore();
  const spec = {
    script: tpl.script,
    time: tpl.duration * 0.6,
    duration: tpl.duration,
    values: tpl.values ?? {},
  };
  let r;
  try {
    r = core.motionRender(JSON.stringify(spec), PREVIEW.width, PREVIEW.height, PREVIEW.scale);
  } catch {
    return null;
  }
  const canvas = document.createElement("canvas");
  canvas.width = r.canvasWidth;
  canvas.height = r.canvasHeight;
  const g = canvas.getContext("2d");
  if (!g) {
    r.free();
    return null;
  }
  // Grafik auf dunklem Grund, damit helle und weiße Elemente sichtbar sind.
  g.fillStyle =
    getComputedStyle(document.documentElement).getPropertyValue("--motion-preview-bg").trim() ||
    "black";
  g.fillRect(0, 0, canvas.width, canvas.height);
  const layer = document.createElement("canvas");
  layer.width = r.width;
  layer.height = r.height;
  layer
    .getContext("2d")
    ?.putImageData(new ImageData(new Uint8ClampedArray(r.rgba), r.width, r.height), 0, 0);
  g.drawImage(layer, r.x, r.y);
  r.free();
  return canvas.toDataURL("image/jpeg", 0.85);
}

/**
 * Text → Motion Graphic: leere Grafik (Startskript), mitgelieferte Vorlagen und eigene
 * (Rechtsklick löscht). Klick fügt am Kopf ein.
 */
export function MotionTemplateGrid() {
  const { t, i18n } = useTranslation();
  const own = useMotionTemplates((s) => s.templates);
  useEffect(() => void loadMotionTemplates(), []);
  const blank: MotionTemplate = {
    id: "blank",
    label: { de: t("motion.blank"), en: t("motion.blank") },
    duration: 4,
    script: defaultMotionScript(),
  };
  return (
    <>
      <div className="text-style-grid">
        <MotionTile
          tpl={blank}
          label={t("motion.blank")}
          icon
          onClick={() => addMotionTemplate(blank)}
        />
        {MOTION_TEMPLATES.map((tpl) => (
          <MotionTile
            key={tpl.id}
            tpl={tpl}
            label={templateLabel(tpl, i18n.language)}
            onClick={() => addMotionTemplate(tpl)}
          />
        ))}
      </div>
      {own.length > 0 && (
        <>
          <h3 className="motion-templates__heading">{t("motion.yours")}</h3>
          <div className="text-style-grid">
            {own.map((tpl) => (
              <MotionTile
                key={tpl.id}
                tpl={tpl}
                label={templateLabel(tpl, i18n.language)}
                onClick={() => addMotionTemplate(tpl)}
                onContextMenu={(e) =>
                  openContextMenu(e, [
                    {
                      label: t("motion.deleteTemplate"),
                      onSelect: () => removeMotionTemplate(tpl.id),
                    },
                  ])
                }
              />
            ))}
          </div>
        </>
      )}
    </>
  );
}

function MotionTile({
  tpl,
  label,
  icon,
  onClick,
  onContextMenu,
}: {
  tpl: MotionTemplate;
  label: string;
  icon?: boolean;
  onClick(): void;
  onContextMenu?(e: React.MouseEvent): void;
}) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void renderPreview(tpl).then((u) => alive && setUrl(u));
    return () => {
      alive = false;
    };
  }, [tpl]);
  return (
    <button
      type="button"
      className="text-style motion-tile"
      title={label}
      onClick={onClick}
      onContextMenu={onContextMenu}
    >
      <span className="text-style__preview motion-tile__preview">
        {url && <img src={url} alt="" draggable={false} />}
        {icon && <Plus size={20} strokeWidth={2} className="motion-tile__plus" aria-hidden />}
      </span>
      <span className="text-style__name">{label}</span>
    </button>
  );
}
