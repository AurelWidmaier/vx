import { ChevronDown, ChevronUp, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useCommand } from "../../app/commands/useCommand";
import { useUi } from "../../app/ui-store";
import { isTextClip } from "../../editor/commands/timeline";
import { selectRootSequence, useEditor } from "../../editor/store";
import {
  addTextClip,
  addTextTemplate,
  addTextWithParams,
  TEXT_STYLES,
  TEXT_TEMPLATES,
} from "../../editor/text-actions";
import {
  applyTextPreset,
  loadTextPresets,
  removeTextPreset,
  useTextPresets,
  type TextPreset,
} from "../../editor/text-presets";
import { loadCore } from "../../engine/core";
import type { ParamValue } from "@vx/shared-types";
import { openContextMenu } from "../../ui/menu-store";

type View = "add" | "presets" | "templates" | "local";

/** Vorschaubild: mit vx-text gerastert (wie im Bild), als Bild-URL. */
async function renderText(params: Record<string, ParamValue>): Promise<string | null> {
  const core = await loadCore();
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
 * Asset-Browser → Text (Vorlage `docs/ui-reference/text`): Text hinzufügen (Standardtext und
 * eigene Stile), Deine → Voreinstellungen (gespeicherte Text-Werte), Lokale Untertitel (SRT, VTT,
 * LRC, ASS), Vorlagen (`presets/text-templates.json`, eigene Nachbauten), automatische Untertitel
 * (Befehl `subtitles.auto`, whisper lokal). Texteffekte folgen, wenn die Quellen geklärt sind.
 */
export function TextBrowser() {
  const { t } = useTranslation();
  const [view, setView] = useState<View>("add");
  const autoCaptions = useCommand("subtitles.auto");
  const addMotion = useCommand("timeline.addMotion");
  const [yoursOpen, setYoursOpen] = useState(false);
  const pill = (v: View, label: string) => (
    <button
      type="button"
      className={["text-nav__pill", view === v ? "is-active" : ""].join(" ").trim()}
      onClick={() => setView(v)}
    >
      {label}
    </button>
  );
  return (
    <div className="media-pool__main">
      <nav className="media-nav text-nav" aria-label={t("mediaPool.categories.text")}>
        {pill("add", t("text.add"))}
        <button
          type="button"
          className={["text-nav__pill", view === "presets" ? "is-active" : ""].join(" ").trim()}
          aria-expanded={yoursOpen}
          onClick={() => setYoursOpen((o) => !o)}
        >
          {t("text.yours")}
          {yoursOpen ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
        </button>
        {yoursOpen && (
          <button
            type="button"
            className={["media-nav__item", view === "presets" ? "is-active" : ""].join(" ")}
            onClick={() => setView("presets")}
          >
            {t("text.presets")}
          </button>
        )}
        <button type="button" className="text-nav__pill" disabled title={t("app.comingSoon")}>
          {t("text.textEffects")}
        </button>
        {pill("templates", t("text.templates"))}
        <button
          type="button"
          className="text-nav__pill"
          disabled={!addMotion.enabled}
          onClick={addMotion.run}
        >
          {t("text.motion")}
        </button>
        <button
          type="button"
          className="text-nav__pill"
          disabled={!autoCaptions.enabled}
          onClick={autoCaptions.run}
        >
          {t("text.autoCaptions")}
        </button>
        {pill("local", t("text.localCaptions"))}
      </nav>
      <div className="media-pool__content">
        {view === "add" && <AddText />}
        {view === "presets" && <Presets />}
        {view === "templates" && <Templates />}
        {view === "local" && <LocalCaptions />}
      </div>
    </div>
  );
}

function AddText() {
  const { i18n } = useTranslation();
  const de = i18n.language.startsWith("de");
  return (
    <div className="text-style-grid">
      {TEXT_STYLES.map((s) => {
        const label = de ? s.label.de : s.label.en;
        return (
          <TextTile
            key={s.id}
            label={label}
            params={{ text: label, ...s.params }}
            onClick={() => addTextClip(s.id)}
          />
        );
      })}
    </div>
  );
}

function Templates() {
  const { i18n } = useTranslation();
  const de = i18n.language.startsWith("de");
  return (
    <div className="text-style-grid">
      {TEXT_TEMPLATES.map((tpl) => {
        // Vorschau: fertig getippter Text (Schreibmaschine aus), damit die Kachel etwas zeigt.
        const params = { ...tpl.params, typewriter: false, size: 64 };
        return (
          <TextTile
            key={tpl.id}
            label={de ? tpl.label.de : tpl.label.en}
            params={params}
            onClick={() => addTextTemplate(tpl)}
          />
        );
      })}
    </div>
  );
}

function Presets() {
  const { t } = useTranslation();
  const presets = useTextPresets((s) => s.presets);
  const selected = useUi((s) => s.selectedClips);
  const textSelected = useEditor((s) =>
    selectRootSequence(s).tracks.some((tr) =>
      tr.clips.some((c) => selected.includes(c.id) && isTextClip(c)),
    ),
  );
  useEffect(() => void loadTextPresets(), []);
  if (presets.length === 0) return <p className="media-pool__no-results">{t("text.noPresets")}</p>;
  // Gewählter Text → Werte übernehmen (Inhalt bleibt); sonst neuer Text mit diesen Werten.
  const use = (p: TextPreset) =>
    textSelected ? applyTextPreset(p) : addTextWithParams({ text: p.name, ...p.params });
  return (
    <div className="text-style-grid">
      {presets.map((p) => (
        <TextTile
          key={p.id}
          label={p.name}
          params={{ ...p.params, text: "Aa" }}
          onClick={() => use(p)}
          onContextMenu={(e) =>
            openContextMenu(e, [
              { label: t("text.removePreset"), onSelect: () => removeTextPreset(p.id) },
            ])
          }
        />
      ))}
    </div>
  );
}

function LocalCaptions() {
  const { t } = useTranslation();
  const imp = useCommand("subtitles.import");
  return (
    <button type="button" className="text-import" disabled={!imp.enabled} onClick={imp.run}>
      <span className="text-import__title">
        <Plus size={14} strokeWidth={2.5} aria-hidden />
        {t("text.importFile")}
      </span>
      <span className="text-import__hint">{t("text.importFormats")}</span>
    </button>
  );
}

function TextTile({
  label,
  params,
  onClick,
  onContextMenu,
}: {
  label: string;
  params: Record<string, ParamValue>;
  onClick(): void;
  onContextMenu?(e: React.MouseEvent): void;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const key = JSON.stringify(params);
  useEffect(() => {
    let alive = true;
    void renderText(JSON.parse(key) as Record<string, ParamValue>).then((u) => alive && setUrl(u));
    return () => {
      alive = false;
    };
  }, [key]);
  return (
    <button
      type="button"
      className="text-style"
      title={label}
      onClick={onClick}
      onContextMenu={onContextMenu}
    >
      <span className="text-style__preview">
        {url && <img src={url} alt="" draggable={false} />}
      </span>
      <span className="text-style__name">{label}</span>
    </button>
  );
}
