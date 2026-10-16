import { create } from "zustand";

/** Zustand der Oberfläche, der NICHT ins Projekt gehört (kein Undo, nicht gespeichert). */
interface UiState {
  view: "home" | "editor";
  setView(view: UiState["view"]): void;
  /** Ausgewählte Medien im Medienpool. */
  selectedMedia: string[];
  setSelectedMedia(ids: string[]): void;
  /** Dateien werden gerade über das Fenster gezogen. */
  fileDragActive: boolean;
  setFileDragActive(active: boolean): void;
}

export const useUi = create<UiState>()((set) => ({
  view: "home",
  setView: (view) => set({ view }),
  selectedMedia: [],
  setSelectedMedia: (selectedMedia) => set({ selectedMedia }),
  fileDragActive: false,
  setFileDragActive: (fileDragActive) => set({ fileDragActive }),
}));
