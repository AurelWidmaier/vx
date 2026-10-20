import type { Clip } from "@vx/shared-types";
import { useEffect, useState } from "react";
import { LutControls } from "../inspector/ClipInspector";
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
 * Asset-Browser → LUTs: Kacheln mit Vorschau, links „VX Studio“ (mitgeliefert aus `presets/LUTs`)
 * und „Deine“ (importiert, nur dort der Import). Klick legt die LUT auf die gewählten Clips (ein
 * Undo-Schritt); unten das Bedienteil der angewendeten LUT (Intensität usw.) – LUTs gibt es nur hier.
 */
export function FilterBrowser() {
  const { t } = useTranslation();
  const [page, setPage] = useState<"vx" | "yours">("vx");
  const library = useLuts((s) => s.library);
  useEffect(() => void refreshLutLibrary(), []);
  const entries = library.filter((l) => l.bundled === (page === "vx"));
  const target = useLutTarget();
  return (
    <div className="media-pool__main">
      <nav className="media-nav" aria-label={t("mediaPool.categories.filters")}>
        {(["vx", "yours"] as const).map((id) => (
          <button
            key={id}
            type="button"
            className={["media-nav__item", page === id ? "is-active" : ""].join(" ").trim()}
            onClick={() => setPage(id)}
          >
            {t(id === "vx" ? "filters.vx" : "filters.yours")}
          </button>
        ))}
      </nav>
      <div className="media-pool__content">
        {page === "yours" && (
          <div className="media-pool__toolbar">
            <ImportLutButton />
          </div>
        )}
        <div className="lut-browser">
          {entries.length > 0 ? (
            <LutGroup title={t(page === "vx" ? "filters.vx" : "filters.yours")} entries={entries} />
          ) : (
            <p className="media-pool__no-results">
              {t(page === "vx" ? "filters.emptyVx" : "filters.emptyYours")}
            </p>
          )}
        </div>
        {target && (
          <div className="lut-browser__controls">
            <LutControls clip={target} />
          </div>
        )}
      </div>
    </div>
  );
}

/** Erster gewählter Clip mit angewendeter LUT (für das Bedienteil unten). */
function useLutTarget(): Clip | undefined {
  const selected = useUi((s) => s.selectedClips);
  const seq = useEditor(selectRootSequence);
  return seq.tracks
    .flatMap((tr) => tr.clips)
    .find((c) => {
      if (!selected.includes(c.id)) return false;
      const v = c.effects.find((e) => e.effectId === "core.lut")?.params.lut?.value;
      return typeof v === "string" && v !== "";
    });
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
