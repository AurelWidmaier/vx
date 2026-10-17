import type { ProjectFile } from "@vx/shared-types";
import { create } from "zustand";

/**
 * Wiedergabe-Zustand, den mehrere Panels teilen (Player, Timeline). Später kommt hier die
 * Wiedergabeuhr dazu (Audio-Uhr als Takt). Kein Projektzustand.
 */
interface TransportState {
  /** Abspielkopf in Flicks. */
  playhead: number;
  setPlayhead(t: number): void;
}

export const useTransport = create<TransportState>()((set) => ({
  playhead: 0,
  // Flicks sind Ganzzahlen; Rechenreste (z. B. 9.8 × 705600000) hier abfangen.
  setPlayhead: (playhead) => set({ playhead: Math.max(0, Math.round(playhead)) }),
}));

/**
 * Bild, das der Player vorübergehend statt des Abspielkopfs zeigt – mit einem noch nicht
 * übernommenen Projektstand (z. B. die Kante beim Trimmen). `null` = normaler Abspielkopf.
 * Nie für Wiedergabe oder Export: das Modell bleibt die einzige Wahrheit.
 */
export const usePlayerPreview = create<{
  frame: { project: ProjectFile; time: number } | null;
}>()(() => ({ frame: null }));
