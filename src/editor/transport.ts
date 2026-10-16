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
  setPlayhead: (playhead) => set({ playhead: Math.max(0, playhead) }),
}));
