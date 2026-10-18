import type { ProjectFile } from "@vx/shared-types";

/**
 * Jede Änderung am Projekt ist ein EditCommand (Undo-Einheit). Nicht verwechseln mit den App-Befehlen der
 * Registry (`src/app/commands`): Ein App-Befehl ruft null oder mehr EditCommands über `dispatch` auf.
 * EditCommands beschreiben nur das „Vorwärts“ – Undo/Redo erzeugt Immer automatisch aus den
 * Patches, ein EditCommand braucht kein eigenes `undo`.
 */
export interface EditCommand {
  /** i18n-Schlüssel, z. B. für „Rückgängig: Format ändern“. */
  labelKey: string;
  /**
   * Aufeinanderfolgende Befehle mit gleichem `mergeKey` werden zu EINEM Undo-Schritt
   * zusammengefasst (z. B. alle Zwischenschritte eines Ziehvorgangs: `move:<gestureId>`).
   */
  mergeKey?: string;
  /** Ändert den Immer-Draft. Darf nichts tun, dann entsteht kein Undo-Schritt. */
  apply(draft: ProjectFile): void;
}
