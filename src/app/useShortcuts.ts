import { useEffect } from "react";
import { currentPlatform } from "../ui/keys";
import { chordFromEvent, findCommand } from "./commands/keymap";
import { currentBindings } from "./commands/keymap-store";
import { registry } from "./commands/registry";
import type { ShortcutContext } from "./commands/types";
import { useUi } from "./ui-store";

function isTextInput(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))
  );
}

/**
 * Bereiche ohne eigene Tasten fallen auf die Timeline zurück: Nach einem Klick in den Player soll
 * Entf weiterhin die ausgewählten Clips löschen. Medienpool und Dialoge haben eigene Bedeutungen.
 */
const FALLBACK: Partial<Record<ShortcutContext, ShortcutContext>> = {
  player: "timeline",
  inspector: "timeline",
  color: "timeline",
};

/**
 * Die einzige Tastenzentrale: übersetzt Tastendrücke über die Keymap in App-Befehle
 * (`registry.execute`). Keine Tastenlogik in Komponenten (Architekturregel 15).
 */
export function useShortcuts(): void {
  useEffect(() => {
    const platform = currentPlatform();
    const onKeyDown = (e: KeyboardEvent) => {
      // Ein Panel bzw. Dialog hat die Taste schon behandelt.
      if (e.defaultPrevented) return;
      const chord = chordFromEvent(e, platform);
      if (!chord) return;
      const focus = useUi.getState().focusArea;
      const bindings = currentBindings();
      const fallback = FALLBACK[focus];
      // Ist der Befehl des Bereichs gerade nicht möglich (z. B. Pfeile im Inspector ohne gewählten
      // Kurvenpunkt), gilt die Belegung des Rückfallbereichs (Bild vor/zurück in der Timeline).
      const own = findCommand(chord, focus, bindings);
      const id =
        own && (!fallback || registry.isEnabled(own))
          ? own
          : ((fallback ? findCommand(chord, fallback, bindings) : null) ?? own);
      if (!id) return;
      const command = registry.get(id);
      if (!command) return;
      // In Textfeldern behalten Tasten ihre normale Bedeutung (Tippen, Undo im Feld …).
      if (isTextInput(e.target) && !command.allowInTextInput) return;
      if (e.repeat && !command.repeat) {
        e.preventDefault();
        return;
      }
      if (registry.execute(id, focus)) e.preventDefault();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}
