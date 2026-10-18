import { useEffect, useReducer } from "react";
import { useTranslation } from "react-i18next";
import { useEditor } from "../../editor/store";
import { useTransport } from "../../editor/transport";
import { usePlayback } from "../../engine/playback";
import { useTimelineView } from "../../panels/timeline/view-store";
import { useUi } from "../ui-store";
import { shortcutFor, useKeymap } from "./keymap-store";
import { registry } from "./registry";
import type { CommandId } from "./types";

export interface CommandView {
  run(): void;
  enabled: boolean;
  checked: boolean;
  /** Übersetzter Titel. */
  label: string;
  /** Aktuelle Taste in Schreibweise „Mod+B“ (für Tooltips/Menüs), sonst `undefined`. */
  shortcut?: string;
}

/**
 * Ein Befehl für Knöpfe: ausführen, möglich/eingeschaltet, Titel, aktuelle Taste. Rendert neu, wenn
 * sich enabled/checked oder die Belegung ändern – nicht bei jeder Store-Änderung.
 * `watchPlayhead`: nur für Befehle, deren Zustand vom Abspielkopf abhängt (Teilen).
 */
export function useCommand(id: CommandId, { watchPlayhead = false } = {}): CommandView {
  const { t } = useTranslation();
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  useKeymap((s) => s.overrides); // neue Belegung → neu zeichnen
  const enabled = registry.isEnabled(id);
  const checked = registry.isChecked(id);

  useEffect(() => {
    let last = `${registry.isEnabled(id)}|${registry.isChecked(id)}`;
    const check = () => {
      const now = `${registry.isEnabled(id)}|${registry.isChecked(id)}`;
      if (now !== last) {
        last = now;
        refresh();
      }
    };
    const offs = [
      useEditor.subscribe(check),
      useUi.subscribe(check),
      usePlayback.subscribe(check),
      useTimelineView.subscribe(check),
      registry.version.subscribe(check),
      ...(watchPlayhead ? [useTransport.subscribe(check)] : []),
    ];
    return () => offs.forEach((off) => off());
  }, [id, watchPlayhead]);

  const command = registry.get(id);
  return {
    run: () => void registry.execute(id, useUi.getState().focusArea),
    enabled,
    checked,
    label: command ? t(command.titleKey) : id,
    shortcut: shortcutFor(id),
  };
}
