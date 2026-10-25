import { useUi } from "../app/ui-store";
import { startExport, useExport, type ExportQuality } from "../editor/export";
import { openProjectAt, PROJECT_EXTENSION, saveProjectTo } from "../editor/project-actions";
import { selectIsDirty, useEditor } from "../editor/store";
import { optBool, optStr, S, str, ToolError, type AiTool } from "./tool";

/**
 * Projekt öffnen, speichern und exportieren (docs/PLAN-motion-v2.md, MG6) – ohne Dialoge: Pfade
 * gibt Claude an. Ungespeicherte Änderungen werden nie stillschweigend verworfen.
 */

/** Unter der Zeitgrenze der Brücke bleiben; der Export läuft danach weiter (`vx_export_status`). */
const EXPORT_PATIENCE_MS = 540_000;
const QUALITIES: ExportQuality[] = ["high", "standard", "small"];

const isAbsolute = (p: string) => /^[a-zA-Z]:[\\/]/.test(p) || p.startsWith("\\\\");

function exportStatus(): Record<string, unknown> {
  const s = useExport.getState();
  switch (s.state) {
    case "running":
      return {
        state: "running",
        progress: Math.round(s.progress * 100) / 100,
        remainingSeconds: s.remaining === null ? null : Math.round(s.remaining),
        path: s.path,
      };
    case "done":
      return { state: "done", path: s.path, seconds: Math.round(s.seconds * 10) / 10 };
    case "error":
      return { state: "error", message: s.message };
    default:
      return { state: "idle" };
  }
}

export const PROJECT_TOOLS: AiTool[] = [
  {
    name: "vx_open_project",
    description: `Open a project file (.${PROJECT_EXTENSION}) by absolute path. Refuses when the open project has unsaved changes (ask the user to save, or use vx_save_project first).`,
    inputSchema: S.obj({ path: S.str("Absolute path of the .vxproj file.") }, ["path"]),
    run: async (args) => {
      const path = str(args, "path");
      if (!isAbsolute(path) || !path.toLowerCase().endsWith(`.${PROJECT_EXTENSION}`)) {
        throw new ToolError(`"path" must be an absolute path to a .${PROJECT_EXTENSION} file.`);
      }
      if (useUi.getState().view === "editor" && selectIsDirty(useEditor.getState())) {
        throw new ToolError("The open project has unsaved changes. Ask the user to save it first.");
      }
      try {
        await openProjectAt(path, { skipConfirm: true, quiet: true });
      } catch (err) {
        throw new ToolError(`Could not open ${path}: ${String(err)}`);
      }
      const { project } = useEditor.getState();
      return { opened: path, name: project.name, media: Object.keys(project.media).length };
    },
  },
  {
    name: "vx_save_project",
    description: `Save the open project. Without path it saves to its current file; a new project needs an absolute path (.${PROJECT_EXTENSION}) – the project name then follows the file name. Backups are kept automatically.`,
    inputSchema: S.obj({ path: S.str(`Absolute path (.${PROJECT_EXTENSION}), optional.`) }),
    needsEditor: true,
    run: async (args) => {
      const path = optStr(args, "path") ?? useEditor.getState().filePath ?? undefined;
      if (!path) {
        throw new ToolError(
          `The project has no file yet – give an absolute "path" ending in .${PROJECT_EXTENSION}.`,
        );
      }
      if (!isAbsolute(path) || !path.toLowerCase().endsWith(`.${PROJECT_EXTENSION}`)) {
        throw new ToolError(`"path" must be an absolute path to a .${PROJECT_EXTENSION} file.`);
      }
      try {
        await saveProjectTo(path);
      } catch (err) {
        throw new ToolError(`Could not save to ${path}: ${String(err)}`);
      }
      return { saved: path, name: useEditor.getState().project.name };
    },
  },
  {
    name: "vx_export",
    description:
      "Render the timeline to an MP4 (H.264/AAC, same rendering as the preview). Waits until done (up to ~9 minutes); longer exports keep running – then poll vx_export_status. Check frames with vx_render_frames first.",
    inputSchema: S.obj(
      {
        path: S.str("Absolute output path ending in .mp4."),
        quality: S.str('"high", "standard" (default) or "small".'),
        wait: S.bool("Wait for the result (default true)."),
      },
      ["path"],
    ),
    needsEditor: true,
    run: async (args) => {
      const path = str(args, "path");
      if (!isAbsolute(path) || !path.toLowerCase().endsWith(".mp4")) {
        throw new ToolError('"path" must be an absolute path ending in .mp4.');
      }
      const quality = (optStr(args, "quality") ?? "standard") as ExportQuality;
      if (!QUALITIES.includes(quality)) {
        throw new ToolError(`"quality" must be one of ${QUALITIES.join(", ")}.`);
      }
      if (useExport.getState().state === "running") {
        throw new ToolError("An export is already running – see vx_export_status.");
      }
      const done = startExport(path, quality);
      if (optBool(args, "wait") === false) return exportStatus();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<"late">((resolve) => {
        timer = setTimeout(() => resolve("late"), EXPORT_PATIENCE_MS);
      });
      try {
        if ((await Promise.race([done, late])) === "late") {
          return { ...exportStatus(), note: "Still exporting – call vx_export_status later." };
        }
      } finally {
        clearTimeout(timer);
      }
      const status = exportStatus();
      if (status.state === "error") throw new ToolError(`Export failed: ${String(status.message)}`);
      return status;
    },
  },
  {
    name: "vx_export_status",
    description:
      "State of the current/last export: running (progress 0…1, remaining seconds), done (path, seconds) or error.",
    inputSchema: S.obj({}),
    run: () => exportStatus(),
  },
];
