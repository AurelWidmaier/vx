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
  /**
   * Hinweise, die man abschalten kann: zeigt „Nicht mehr erinnern“. Wer das wählt, sieht Toasts mit
   * diesem Schlüssel nicht wieder (pro Nutzer gespeichert).
   */
  remindKey?: string;
}

export interface ToastItem extends ToastInput {
  id: number;
}

let nextId = 1;

export const useToasts = create<{ items: ToastItem[] }>()(() => ({ items: [] }));

const MUTED_KEY = "vx.toasts.muted";

/** Abgeschaltete Hinweise. Ohne Speicher (privates Fenster o. ä.) gilt: nichts abgeschaltet. */
function mutedKeys(): string[] {
  try {
    const raw = localStorage.getItem(MUTED_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((k): k is string => typeof k === "string") : [];
  } catch {
    return [];
  }
}

export function isToastMuted(remindKey: string): boolean {
  return mutedKeys().includes(remindKey);
}

/** „Nicht mehr erinnern“: Schlüssel merken und offene Toasts dieser Art schließen. */
export function muteToast(remindKey: string): void {
  try {
    const keys = mutedKeys();
    if (!keys.includes(remindKey))
      localStorage.setItem(MUTED_KEY, JSON.stringify([...keys, remindKey]));
  } catch {
    // Speicher nicht verfügbar: dann wenigstens für jetzt schließen
  }
  useToasts.setState((s) => ({ items: s.items.filter((t) => t.remindKey !== remindKey) }));
}

export function dismissToast(id: number): void {
  useToasts.setState((s) => ({ items: s.items.filter((t) => t.id !== id) }));
}

/**
 * Zeigt eine Meldung unten rechts; gibt die ID zurück (bzw. `null`, wenn der Hinweis abgeschaltet
 * ist). Höchstens 4 gleichzeitig; ein Hinweis mit gleichem `remindKey` ersetzt den vorigen.
 */
export function toast(input: ToastInput): number | null {
  if (input.remindKey && isToastMuted(input.remindKey)) return null;
  const id = nextId++;
  useToasts.setState((s) => ({
    items: [
      ...s.items.filter((t) => !input.remindKey || t.remindKey !== input.remindKey),
      { ...input, id },
    ].slice(-4),
  }));
  return id;
}
