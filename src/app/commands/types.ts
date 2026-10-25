import type { LucideIcon } from "lucide-react";
import type { EditorState } from "../../editor/store";

/**
 * App-Befehle (docs/PLAN-phase2.md, Abschnitt 6): alles, was der Nutzer auslösen kann. Menüs, Knöpfe,
 * Kontextmenüs und Tasten rufen nur `registry.execute(id)` auf – nie eigene Logik. Ein App-Befehl
 * ändert das Projekt höchstens über `dispatch(EditCommand)`.
 */

/** Stabile ID, z. B. "timeline.split". Wird in Tastenprofilen gespeichert – nie umbenennen. */
export type CommandId = string;

/** Reiter im Kurzbefehle-Dialog. */
export type CommandCategory = "basic" | "timeline" | "player" | "color" | "other";

/** Wo eine Taste gilt. `global` gilt überall (und kollidiert deshalb mit jedem Kontext). */
export type ShortcutContext =
  "global" | "timeline" | "player" | "inspector" | "mediaPool" | "color" | "dialog";

/**
 * Plattformneutrale Belegung. `chord` in fester Schreibweise: Modifier in der Reihenfolge
 * Mod, Ctrl (nur Mac: echte Control-Taste), Alt, Shift – dann die Taste, z. B. "Mod+Shift+B".
 */
export type Binding =
  | { kind: "key"; chord: string }
  | { kind: "wheel"; chord: string }
  | { kind: "click"; chord: string }
  | { kind: "hold"; chord: string };

/** Was ein Befehl lesend vom Zustand sieht (für enabled/checked/run). */
export interface AppContext {
  editor: EditorState;
  /** Bereich mit dem Fokus (Panel), falls bekannt. */
  focus: ShortcutContext | null;
}

export interface AppCommand {
  id: CommandId;
  /** i18n-Schlüssel des Titels, z. B. "cmd.timeline.split". */
  titleKey: string;
  category: CommandCategory;
  context: ShortcutContext;
  icon?: LucideIcon;
  /** Standardbelegung (mehrere erlaubt, auch keine). */
  defaultBindings?: Binding[];
  /** `false` = Belegung wird nur angezeigt, nicht änderbar (z. B. Halte-Modifier). */
  bindable?: boolean;
  /** Taste wirkt auch in Textfeldern (Speichern, Öffnen …). */
  allowInTextInput?: boolean;
  /** Gedrückt halten wiederholt den Befehl (Bild vor/zurück). */
  repeat?: boolean;
  enabled?(ctx: AppContext): boolean;
  checked?(ctx: AppContext): boolean;
  run(ctx: AppContext): void | Promise<void>;
}
