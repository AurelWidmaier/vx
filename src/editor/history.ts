import type { ProjectFile } from "@vx/shared-types";
import { applyPatches, enablePatches, produceWithPatches, type Patch } from "immer";
import type { EditCommand } from "./command";
import { normalizeTransitions } from "./commands/transitions";

enablePatches();

export interface HistoryEntry {
  labelKey: string;
  mergeKey?: string;
  patches: Patch[];
  inversePatches: Patch[];
}

export interface History {
  past: HistoryEntry[];
  future: HistoryEntry[];
}

/** Ältere Schritte fallen weg; Patches sind klein, 500 Schritte kosten kaum Speicher. */
export const HISTORY_LIMIT = 500;

export const emptyHistory = (): History => ({ past: [], future: [] });

interface State {
  project: ProjectFile;
  history: History;
}

/** Führt einen Befehl aus. `null`, wenn er nichts geändert hat (kein leerer Undo-Schritt). */
export function execute(
  project: ProjectFile,
  history: History,
  command: EditCommand,
): State | null {
  const [next, patches, inversePatches] = produceWithPatches(project, (draft) => {
    command.apply(draft);
    // Übergänge gehören zur Schnittkante: nach jeder Änderung gültig halten (Teilen, Verschieben,
    // Löschen …), ohne dass jeder Befehl daran denken muss.
    for (const seq of Object.values(draft.sequences)) normalizeTransitions(seq);
  });
  if (patches.length === 0) return null;

  const last = history.past.at(-1);
  let past: HistoryEntry[];
  if (command.mergeKey !== undefined && last?.mergeKey === command.mergeKey) {
    // Zusammenfassen: vorwärts alt→neu, rückwärts neu→alt.
    const merged: HistoryEntry = {
      ...last,
      patches: [...last.patches, ...patches],
      inversePatches: [...inversePatches, ...last.inversePatches],
    };
    past = [...history.past.slice(0, -1), merged];
  } else {
    const entry: HistoryEntry = {
      labelKey: command.labelKey,
      mergeKey: command.mergeKey,
      patches,
      inversePatches,
    };
    past = [...history.past, entry].slice(-HISTORY_LIMIT);
  }
  // Neue Änderung nach einem Undo verwirft die Redo-Kette (wie in jedem Editor).
  return { project: next, history: { past, future: [] } };
}

export function undo(project: ProjectFile, history: History): State | null {
  const entry = history.past.at(-1);
  if (!entry) return null;
  return {
    project: applyPatches(project, entry.inversePatches),
    history: { past: history.past.slice(0, -1), future: [entry, ...history.future] },
  };
}

export function redo(project: ProjectFile, history: History): State | null {
  const entry = history.future[0];
  if (!entry) return null;
  return {
    project: applyPatches(project, entry.patches),
    history: { past: [...history.past, entry], future: history.future.slice(1) },
  };
}

/**
 * Beendet das Zusammenfassen: der nächste Befehl wird ein eigener Schritt, auch bei gleichem
 * `mergeKey`. Aufrufen am Ende einer Geste (pointerup).
 */
export function seal(history: History): History {
  const last = history.past.at(-1);
  if (last?.mergeKey === undefined) return history;
  return { ...history, past: [...history.past.slice(0, -1), { ...last, mergeKey: undefined }] };
}
