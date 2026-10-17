import { projectIpc } from "../ipc/project";
import { reportSaved } from "./save-status";
import { selectIsDirty, useEditor } from "./store";

/**
 * Autosave als Absturzschutz: ungespeicherte Stände gehen in einen eigenen Ordner der App
 * (src-tauri/src/project_io.rs), nie in die Projektdatei. Gesichert wird kurz nach der letzten
 * Änderung, bei durchgehender Arbeit spätestens nach `MAX_WAIT_MS`.
 */
export const AUTOSAVE_IDLE_MS = 5_000;
export const AUTOSAVE_MAX_WAIT_MS = 30_000;

let idleTimer: ReturnType<typeof setTimeout> | undefined;
let pendingSince: number | undefined;
/** Projekte, für die in dieser Sitzung eine Sicherung geschrieben wurde. */
const written = new Set<string>();

function clearTimers(): void {
  clearTimeout(idleTimer);
  idleTimer = undefined;
  pendingSince = undefined;
}

/** Schreibt sofort eine Sicherung, falls es ungespeicherte Änderungen gibt. */
export async function flushAutosave(): Promise<void> {
  clearTimers();
  const state = useEditor.getState();
  if (!selectIsDirty(state)) return;
  try {
    await projectIpc.writeAutosave(
      JSON.stringify(state.project),
      state.filePath,
      new Date().toISOString(),
    );
    written.add(state.project.id);
    reportSaved("autosave");
  } catch (err) {
    // Ein fehlgeschlagener Autosave darf die Arbeit nie unterbrechen; beim nächsten Mal erneut.
    console.error("Autosave fehlgeschlagen:", err);
  }
}

/** Löscht die Sicherung eines Projekts (nach dem Speichern oder bewusstem Verwerfen). */
export async function discardAutosave(projectId: string): Promise<void> {
  clearTimers();
  written.delete(projectId);
  try {
    await projectIpc.discardAutosave(projectId);
  } catch (err) {
    console.error("Autosave konnte nicht gelöscht werden:", err);
  }
}

/** Beobachtet den Editor; gibt eine Funktion zum Beenden zurück. */
export function startAutosave(): () => void {
  const unsubscribe = useEditor.subscribe((state, prev) => {
    if (state.project === prev.project && selectIsDirty(state) === selectIsDirty(prev)) return;
    if (!selectIsDirty(state)) {
      clearTimers();
      // Per Undo zurück zum gespeicherten Stand: die Sicherung ist dann überholt.
      if (state.project.id === prev.project.id && written.has(state.project.id)) {
        void discardAutosave(state.project.id);
      }
      return;
    }
    const now = Date.now();
    pendingSince ??= now;
    clearTimeout(idleTimer);
    const wait = Math.min(AUTOSAVE_IDLE_MS, pendingSince + AUTOSAVE_MAX_WAIT_MS - now);
    idleTimer = setTimeout(() => void flushAutosave(), Math.max(0, wait));
  });
  return () => {
    unsubscribe();
    clearTimers();
  };
}
