import type { ProjectFile } from "@vx/shared-types";
import { documentDir, join } from "@tauri-apps/api/path";
import { message, open, save } from "@tauri-apps/plugin-dialog";
import { i18n } from "../app/i18n";
import { useUi } from "../app/ui-store";
import { mediaIpc } from "../ipc/media";
import { projectIpc, type AutosaveInfo } from "../ipc/project";
import { discardAutosave } from "./autosave";
import { recentInfo } from "./recent-info";
import { reportSaved, resetSaveStatus } from "./save-status";
import { renameProject } from "./commands/project";
import { createNewProject, type SequenceSettings } from "./new-project";
import { selectIsDirty, useEditor } from "./store";

// Datei-Aktionen (Neu, Öffnen, Speichern …). Sie verbinden Store, Dialoge und Rust-IO.
// Das Projekt selbst ändern sie nur über `dispatch` bzw. `replaceProject`.

export const PROJECT_EXTENSION = "vxproj";
const filters = () => [{ name: i18n.t("file.filterName"), extensions: [PROJECT_EXTENSION] }];

function fileStem(path: string): string {
  const base = path.split(/[\\/]/).pop() ?? path;
  return base.replace(new RegExp(`\\.${PROJECT_EXTENSION}$`, "i"), "");
}

async function showError(titleKey: string, err: unknown): Promise<void> {
  await message(String(err), { title: i18n.t(titleKey), kind: "error" });
}

/**
 * Fragt bei ungespeicherten Änderungen nach. `true` = es darf weitergehen
 * (gespeichert oder bewusst verworfen), `false` = Abbrechen.
 */
export async function confirmDiscardChanges(): Promise<boolean> {
  if (!selectIsDirty(useEditor.getState())) return true;
  const buttons = {
    yes: i18n.t("file.save"),
    no: i18n.t("file.dontSave"),
    cancel: i18n.t("file.cancel"),
  };
  const answer = await message(
    i18n.t("file.unsavedQuestion", { name: useEditor.getState().project.name }),
    { title: "VX Studio", kind: "warning", buttons },
  );
  // Je nach Plattform kommt der Button-Text oder der Standardname zurück.
  if (answer === buttons.yes || answer === "Yes") return saveProject();
  if (answer === buttons.no || answer === "No") {
    // Bewusst verworfen → auch die Sicherung ist nicht mehr gewollt.
    await discardAutosave(useEditor.getState().project.id);
    return true;
  }
  return false;
}

/** Hintergrundjobs des alten Projekts sind beim Wechsel überflüssig. */
function cancelProjectJobs(): void {
  if (!("__TAURI_INTERNALS__" in globalThis)) return;
  for (const kind of ["thumbnail", "filmstrip", "proxy", "audio"]) void mediaIpc.cancelJobs(kind);
}

/** Neues Projekt. Ohne `settings` bestimmt der erste Videoclip Größe und Bildrate. */
export async function newProject(settings?: SequenceSettings, name?: string): Promise<void> {
  if (!(await confirmDiscardChanges())) return;
  startNewProject(settings, name);
}

/** Wie `newProject`, ohne Rückfrage – der Aufrufer hat ungespeicherte Änderungen schon geklärt. */
export function startNewProject(settings?: SequenceSettings, name?: string): void {
  cancelProjectJobs();
  resetSaveStatus();
  useEditor
    .getState()
    .replaceProject(createNewProject(name ?? i18n.t("app.untitledProject"), settings));
  useUi.getState().setAutoFormat(settings === undefined);
  useUi.getState().setView("editor");
}

export async function openProjectDialog(): Promise<void> {
  if (!(await confirmDiscardChanges())) return;
  const path = await open({ multiple: false, directory: false, filters: filters() });
  if (typeof path === "string") await openProjectAt(path, { skipConfirm: true });
}

/**
 * Öffnet die Projektdatei `path`. `quiet` (Werkzeuge für Claude): Fehler werfen statt eines
 * nativen Dialogs – der würde die Werkzeuge blockieren, bis jemand ihn wegklickt.
 */
export async function openProjectAt(
  path: string,
  { skipConfirm = false, quiet = false }: { skipConfirm?: boolean; quiet?: boolean } = {},
): Promise<boolean> {
  if (!skipConfirm && !(await confirmDiscardChanges())) return false;
  try {
    // Rust migriert und validiert; zurück kommt immer das aktuelle Schema.
    const project = JSON.parse(await projectIpc.open(path)) as ProjectFile;
    cancelProjectJobs();
    resetSaveStatus();
    useEditor.getState().replaceProject(project, path);
    useEditor.getState().markSaved(path);
    useUi.getState().setAutoFormat(false);
    useUi.getState().setView("editor");
    await projectIpc.touchRecent(
      path,
      project.name,
      new Date().toISOString(),
      await recentInfo(project),
    );
    return true;
  } catch (err) {
    if (quiet) throw err;
    await showError("file.openFailed", err);
    return false;
  }
}

/** Speichert unter dem bekannten Pfad, sonst wie „Speichern unter“. `true` bei Erfolg. */
export async function saveProject(): Promise<boolean> {
  const path = useEditor.getState().filePath;
  return path ? writeProject(path) : saveProjectAs();
}

export async function saveProjectAs(): Promise<boolean> {
  const { project, filePath } = useEditor.getState();
  const defaultPath =
    filePath ?? (await join(await documentDir(), "VX", `${project.name}.${PROJECT_EXTENSION}`));
  const path = await save({ defaultPath, filters: filters() });
  if (!path) return false;
  // Der Projektname folgt dem Dateinamen (wie in den meisten Editoren).
  const stem = fileStem(path);
  if (stem !== project.name) {
    useEditor.getState().dispatch(renameProject(stem));
    useEditor.getState().endGesture();
  }
  return writeProject(path);
}

/**
 * Speichert ohne Dialog nach `path` (Werkzeuge für Claude): wie „Speichern unter“ – der
 * Projektname folgt dem Dateinamen. Fehler werden geworfen statt angezeigt.
 */
export async function saveProjectTo(path: string): Promise<void> {
  const stem = fileStem(path);
  if (stem !== useEditor.getState().project.name) {
    useEditor.getState().dispatch(renameProject(stem));
    useEditor.getState().endGesture();
  }
  await writeProject(path, true);
}

async function writeProject(path: string, quiet = false): Promise<boolean> {
  const project = useEditor.getState().project;
  const toSave: ProjectFile = { ...project, modifiedAt: new Date().toISOString() };
  try {
    await projectIpc.save(path, JSON.stringify(toSave));
    useEditor.getState().markSaved(path);
    reportSaved("save");
    // Vor dem Rückgabewert löschen: beim Schließen wird das Fenster direkt danach zerstört.
    await discardAutosave(project.id);
    await projectIpc.touchRecent(path, project.name, toSave.modifiedAt, await recentInfo(project));
    return true;
  } catch (err) {
    if (quiet) throw err;
    await showError("file.saveFailed", err);
    return false;
  }
}

/**
 * Stellt einen Stand aus dem Autosave wieder her. Das Projekt gilt danach als geändert, bis es
 * gespeichert wird (an den ursprünglichen Ort, falls es einen gab). Die Sicherung bleibt bis dahin.
 */
export async function restoreAutosave(info: AutosaveInfo): Promise<boolean> {
  if (!(await confirmDiscardChanges())) return false;
  try {
    const project = JSON.parse(await projectIpc.readAutosave(info.projectId)) as ProjectFile;
    cancelProjectJobs();
    resetSaveStatus();
    resetSaveStatus();
    useEditor.getState().replaceProject(project, info.originalPath, { dirty: true });
    useUi.getState().setAutoFormat(false);
    useUi.getState().setView("editor");
    return true;
  } catch (err) {
    await showError("file.openFailed", err);
    return false;
  }
}

export async function goHome(): Promise<void> {
  if (!(await confirmDiscardChanges())) return;
  cancelProjectJobs();
  resetSaveStatus();
  // Verworfene Änderungen nicht weiter mitschleppen, sonst fragt „Neu“ gleich noch einmal.
  useEditor.getState().replaceProject(createNewProject(i18n.t("app.untitledProject")));
  useUi.getState().setView("home");
}
