import { invoke } from "@tauri-apps/api/core";
import { create } from "zustand";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { i18n } from "../app/i18n";
import { mediaIpc } from "../ipc/media";
import { toast } from "../ui/toast-store";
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
    const seconds = (performance.now() - startedAt) / 1000;
    useExport.setState(
      { state: "done", path: out, seconds },
      true, // Zustand ersetzen statt mischen (sonst blieben Felder von „running“ hängen)
    );
    // Auch sichtbar, wenn der Dialog inzwischen geschlossen wurde.
    toast({
      kind: "success",
      title: i18n.t("export.done", { seconds: seconds.toFixed(1) }),
      message: out.split(/[\\/]/).pop(),
      action: { label: i18n.t("export.reveal"), run: () => void revealItemInDir(out) },
    });
  } catch (err) {
    const message = String(err);
    const cancelled = message.includes("abgebrochen");
    useExport.setState(cancelled ? { state: "idle" } : { state: "error", message }, true);
    if (!cancelled) {
      toast({
        kind: "error",
        title: i18n.t("export.failed"),
        message: `${i18n.t("export.failedHint")} (${message})`,
      });
    }
  }
}

export function cancelExport(): void {
  void mediaIpc.cancelJobs("export");
}

export function resetExport(): void {
  if (useExport.getState().state !== "running") useExport.setState({ state: "idle" }, true);
}
