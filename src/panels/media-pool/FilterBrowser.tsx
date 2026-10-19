import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { FileInput } from "lucide-react";
import { useCommand } from "../../app/commands/useCommand";
import { useUi } from "../../app/ui-store";
import { selectRootSequence, useEditor } from "../../editor/store";
import { applyLutToSelection } from "../../editor/user-color-presets";
import { LUT_PREVIEW_URL, requestLutThumb, useLutThumbs } from "../../engine/lut-thumbs";
import { refreshLutLibrary, useLuts } from "../../engine/luts";
import type { LutEntry } from "../../ipc/luts";
import { lutsIpc } from "../../ipc/luts";
import { openContextMenu } from "../../ui/menu-store";

/**
 * Asset-Browser → Filter: LUTs als Kacheln mit Vorschau (mitgelieferte aus `presets/LUTs`, eigene
 * importierte). Klick legt die LUT auf die gewählten Clips (ein Undo-Schritt), Intensität und
 * Abschalten im Inspector unter Anpassen → LUT.
 */
export function FilterBrowser() {
  const { t } = useTranslation();
  const library = useLuts((s) => s.library);
  useEffect(() => void refreshLutLibrary(), []);
  const bundled = library.filter((l) => l.bundled);
  const imported = library.filter((l) => !l.bundled);
  return (
    <div className="media-pool__content">
      <div className="media-pool__toolbar">
        <ImportLutButton />
      </div>
      <div className="lut-browser">
        <LutGroup title={t("filters.bundled")} entries={bundled} />
        {imported.length > 0 && <LutGroup title={t("filters.imported")} entries={imported} />}
        {library.length === 0 && <p className="media-pool__no-results">{t("filters.empty")}</p>}
      </div>
    </div>
  );
}

function LutGroup({ title, entries }: { title: string; entries: LutEntry[] }) {
  const { t } = useTranslation();
  if (entries.length === 0) return null;
  return (
    <section>
      <span className="media-pool__heading">
        {title} · {t("mediaPool.count", { count: entries.length })}
      </span>
      <div className="lut-grid">
        {entries.map((l) => (
          <LutTile key={l.id} entry={l} />
        ))}
      </div>
    </section>
  );
}

/** LUT der zuerst gewählten Clips (für die Markierung der Kachel). */
function useSelectedLut(): string | undefined {
  const selected = useUi((s) => s.selectedClips);
  return useEditor((s) => {
    const clip = selectRootSequence(s)
      .tracks.flatMap((tr) => tr.clips)
      .find((c) => selected.includes(c.id) && (c.type !== "media" || c.stream === "video"));
    const fx = clip?.effects.find((e) => e.effectId === "core.lut" && e.enabled);
    const v = fx?.params.lut?.value;
    return typeof v === "string" && v !== "" ? v : undefined;
  });
}

function LutTile({ entry }: { entry: LutEntry }) {
  const { t } = useTranslation();
  const url = useLutThumbs((s) => s.urls[entry.id]);
  const active = useSelectedLut() === entry.id;
  useEffect(() => requestLutThumb(entry.id), [entry.id]);
  return (
    <button
      type="button"
      className={["lut-card", active ? "is-selected" : ""].join(" ").trim()}
      title={entry.name}
      onClick={() => applyLutToSelection(entry.id)}
      onContextMenu={(e) => {
        if (entry.bundled) return;
        openContextMenu(e, [
          {
            label: t("filters.remove"),
            danger: true,
            onSelect: () => void lutsIpc.remove(entry.id).then(refreshLutLibrary),
          },
        ]);
      }}
    >
      <span className="lut-card__thumb">
        {/* bis die LUT gerendert ist: das Motiv ohne LUT, abgedunkelt */}
        <img
          src={url ?? LUT_PREVIEW_URL}
          alt=""
          className={url ? "" : "is-pending"}
          draggable={false}
        />
      </span>
      <span className="lut-card__name">{entry.name}</span>
    </button>
  );
}

/** „LUT importieren …“ (Befehl `color.importLut`; ohne gewählten Clip nur in die Bibliothek). */
function ImportLutButton() {
  const cmd = useCommand("color.importLut");
  return (
    <button type="button" className="media-pool__import" disabled={!cmd.enabled} onClick={cmd.run}>
      <FileInput size={14} strokeWidth={2} className="media-pool__import-icon" />
      {cmd.label}
    </button>
  );
}
