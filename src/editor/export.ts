import { invoke } from "@tauri-apps/api/core";
import { create } from "zustand";
import { mediaIpc } from "../ipc/media";
import { useEditor } from "./store";

export type ExportQuality = "high" | "standard" | "small";

export type ExportState =
  | { state: "idle" }
  | {
      state: "running";
      progress: number;
      startedAt: number;
      path: string;
      /** Geschätzte Restzeit in Sekunden (ab etwas Fortschritt). */
      remaining: number | null;
    }
  | { state: "done"; path: string; seconds: number }
  | { state: "error"; message: string };

/** Export-Zustand (kein Projektzustand). Fortschritt kommt über `job-update` (kind "export"). */
export const useExport = create<ExportState>()(() => ({ state: "idle" }));

export function exportProgress(progress: number): void {
  const s = useExport.getState();
  if (s.state !== "running") return;
  const elapsed = (performance.now() - s.startedAt) / 1000;
  const remaining = progress > 0.03 ? elapsed * ((1 - progress) / progress) : null;
  useExport.setState({ ...s, progress, remaining }, true);
}

/** Startet den Export des aktuellen Projekts nach `path` (Rust: crates/vx-export). */
export async function startExport(path: string, quality: ExportQuality): Promise<void> {
  if (useExport.getState().state === "running") return;
  const startedAt = performance.now();
  useExport.setState({ state: "running", progress: 0, startedAt, path, remaining: null }, true);
  try {
    const json = JSON.stringify(useEditor.getState().project);
    const out = await invoke<string>("export_project", { json, path, quality });
    useExport.setState(
      { state: "done", path: out, seconds: (performance.now() - startedAt) / 1000 },
      true, // Zustand ersetzen statt mischen (sonst blieben Felder von „running“ hängen)
    );
  } catch (err) {
    const message = String(err);
    useExport.setState(
      message.includes("abgebrochen") ? { state: "idle" } : { state: "error", message },
      true,
    );
  }
}

export function cancelExport(): void {
  void mediaIpc.cancelJobs("export");
}

export function resetExport(): void {
  if (useExport.getState().state !== "running") useExport.setState({ state: "idle" }, true);
}
