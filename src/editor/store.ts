import type { ProjectFile, Sequence } from "@vx/shared-types";
import { create } from "zustand";
import type { EditCommand } from "./command";
import {
  emptyHistory,
  execute,
  redo,
  seal,
  undo,
  type History,
  type HistoryEntry,
} from "./history";
import { createNewProject } from "./new-project";

type Validator = (project: ProjectFile) => string[];

export interface EditorState {
  project: ProjectFile;
  history: History;
  /** Oberster Undo-Schritt beim letzten Speichern; weicht er ab, ist das Projekt geändert. */
  savedAt: HistoryEntry | undefined;
  /** Speicherort; `null` = noch nie gespeichert. */
  filePath: string | null;
  /** Geändert, obwohl die History leer ist (z. B. aus dem Autosave wiederhergestellt). */
  forcedDirty: boolean;

  /** Der EINZIGE Weg, das Projekt zu ändern. */
  dispatch(command: EditCommand): void;
  undo(): void;
  redo(): void;
  /** Am Ende einer Geste aufrufen, damit die nächste Geste ein eigener Undo-Schritt wird. */
  endGesture(): void;
  /** Ersetzt das Projekt (Neu/Öffnen) und leert die History. */
  replaceProject(project: ProjectFile, filePath?: string | null, opts?: { dirty?: boolean }): void;
  markSaved(filePath: string): void;
}

let validator: Validator | null = null;

/** Im Dev-Modus prüft vx-core nach jedem Befehl alle Invarianten (siehe main.tsx). */
export function setProjectValidator(fn: Validator | null): void {
  validator = fn;
}

function checkInvariants(project: ProjectFile, label: string): void {
  if (!import.meta.env.DEV || !validator) return;
  const issues = validator(project);
  if (issues.length > 0) {
    console.error(`Befehl "${label}" hat das Projekt ungültig gemacht:\n${issues.join("\n")}`);
  }
}

export const useEditor = create<EditorState>()((set, get) => ({
  project: createNewProject("Unbenanntes Projekt"),
  history: emptyHistory(),
  savedAt: undefined,
  filePath: null,
  forcedDirty: false,

  dispatch(command) {
    const { project, history } = get();
    const result = execute(project, history, command);
    if (!result) return;
    checkInvariants(result.project, command.labelKey);
    set(result);
  },

  undo() {
    const result = undo(get().project, get().history);
    if (result) set(result);
  },

  redo() {
    const result = redo(get().project, get().history);
    if (result) set(result);
  },

  endGesture() {
    set({ history: seal(get().history) });
  },

  replaceProject(project, filePath = null, opts = {}) {
    set({
      project,
      history: emptyHistory(),
      savedAt: undefined,
      filePath,
      forcedDirty: opts.dirty ?? false,
    });
  },

  markSaved(filePath) {
    set({ savedAt: get().history.past.at(-1), filePath, forcedDirty: false });
  },
}));

// ---- Selektoren --------------------------------------------------------------

export const selectRootSequence = (s: EditorState): Sequence =>
  s.project.sequences[s.project.rootSequenceId];

export const selectIsDirty = (s: EditorState): boolean =>
  s.forcedDirty || s.history.past.at(-1) !== s.savedAt;
