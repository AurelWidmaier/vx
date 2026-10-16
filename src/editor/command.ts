import type { ProjectFile } from "@vx/shared-types";

/**
 * Jede Änderung am Projekt ist ein Befehl. Befehle beschreiben nur das „Vorwärts“ –
 * Undo/Redo erzeugt Immer automatisch aus den Patches, ein Befehl braucht kein eigenes `undo`.
 */
export interface Command {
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
