import { create } from "zustand";

/** Zustand der Oberfläche, der NICHT ins Projekt gehört (kein Undo, nicht gespeichert). */
interface UiState {
  view: "home" | "editor";
  setView(view: UiState["view"]): void;
}

export const useUi = create<UiState>()((set) => ({
  view: "home",
  setView: (view) => set({ view }),
}));
