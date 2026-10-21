import { create } from "zustand";

/** Eine Schrift, die Text-Clips benutzen können. */
export interface FontFamily {
  /** Kennung (Fontsource-ID), steht im Projekt. */
  id: string;
  /** Angezeigter Name. */
  family: string;
  weights: number[];
}

/**
 * Verfügbare Schriften. Mitgeliefert ist Inter (immer da, auch offline); die Fontsource-Datenbank
 * kommt in T2 dazu (bei Bedarf geladen und lokal zwischengespeichert).
 */
export const useFonts = create<{ families: FontFamily[] }>()(() => ({
  families: [{ id: "inter", family: "Inter", weights: [400, 700] }],
}));
