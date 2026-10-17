import { create } from "zustand";

export type ToastKind = "success" | "error" | "warning" | "info";

export interface ToastInput {
  kind: ToastKind;
  title: string;
  /** Was ist passiert bzw. was kann man tun (bei Fehlern: Lösungsvorschlag). */
  message?: string;
  action?: { label: string; run(): void };
  /** Anzeigedauer in ms; Fehler bleiben standardmäßig stehen, bis man sie schließt. */
  duration?: number;
}

export interface ToastItem extends ToastInput {
  id: number;
}

let nextId = 1;

export const useToasts = create<{ items: ToastItem[] }>()(() => ({ items: [] }));

export function dismissToast(id: number): void {
  useToasts.setState((s) => ({ items: s.items.filter((t) => t.id !== id) }));
}

/** Zeigt eine Meldung unten rechts; gibt die ID zurück. Höchstens 4 gleichzeitig. */
export function toast(input: ToastInput): number {
  const id = nextId++;
  useToasts.setState((s) => ({ items: [...s.items, { ...input, id }].slice(-4) }));
  return id;
}
