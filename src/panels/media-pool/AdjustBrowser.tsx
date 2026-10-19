import { Layers, SlidersHorizontal } from "lucide-react";
import { useCommand } from "../../app/commands/useCommand";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import {
  applyColorPresetToSelection,
  deleteColorPreset,
  loadColorPresets,
  useColorPresets,
} from "../../editor/user-color-presets";
import { openContextMenu } from "../../ui/menu-store";

/**
 * Asset-Browser → Anpassen: „Deine“ = eigene Farb-Voreinstellungen (aus dem Inspector gespeichert).
 * Klick wendet sie auf die gewählten Clips an; Rechtsklick: umbenennen, löschen. Mitgelieferte
 * Looks gibt es bewusst nicht (eigene Quellen folgen nach Absprache).
 */
export function AdjustBrowser() {
  const { t } = useTranslation();
  const presets = useColorPresets((s) => s.presets);
  useEffect(() => void loadColorPresets(), []);
  return (
    <div className="media-pool__content">
      <div className="media-pool__toolbar">
        <AddAdjustmentButton />
      </div>
      <span className="media-pool__heading">
        {t("colorPresets.yours")} · {t("mediaPool.count", { count: presets.length })}
      </span>
      {presets.length === 0 ? (
        <p className="media-pool__no-results">{t("colorPresets.empty")}</p>
      ) : (
        <div className="media-grid">
          {presets.map((p) => (
            <button
              key={p.id}
              type="button"
              className="media-card color-preset"
              title={p.name}
              onClick={() => applyColorPresetToSelection(p.id)}
              onContextMenu={(e) =>
                openContextMenu(e, [
                  {
                    label: t("speedPresets.rename"),
                    onSelect: () =>
                      useColorPresets
                        .getState()
                        .setDialog({ mode: "rename", id: p.id, initial: p.name }),
                  },
                  { kind: "separator" },
                  {
                    label: t("speedPresets.delete"),
                    danger: true,
                    onSelect: () => deleteColorPreset(p.id),
                  },
                ])
              }
            >
              <span className="media-card__thumb color-preset__thumb">
                <SlidersHorizontal size={22} strokeWidth={1.5} aria-hidden />
              </span>
              <span className="media-card__name">{p.name}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Anpassungsclip am Abspielkopf einfügen (Befehl `timeline.addAdjustment`). */
function AddAdjustmentButton() {
  const cmd = useCommand("timeline.addAdjustment");
  return (
    <button type="button" className="media-pool__import" disabled={!cmd.enabled} onClick={cmd.run}>
      <Layers size={14} strokeWidth={2} className="media-pool__import-icon" />
      {cmd.label}
    </button>
  );
}
