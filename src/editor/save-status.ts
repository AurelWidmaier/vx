import { create } from "zustand";

/** Letzter Speichervorgang für die Statusanzeige in der Kopfzeile (kein Projektzustand). */
export type SaveStatus = { kind: "autosave" | "save"; at: number } | null;

export const useSaveStatus = create<{ status: SaveStatus }>()(() => ({ status: null }));

export function reportSaved(kind: "autosave" | "save"): void {
  useSaveStatus.setState({ status: { kind, at: Date.now() } });
}

export function resetSaveStatus(): void {
  useSaveStatus.setState({ status: null });
}
