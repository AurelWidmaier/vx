import { create } from "zustand";
import { resolveBindings, type ResolvedBinding } from "./keymap";
import { registry } from "./registry";
import type { Binding, CommandId } from "./types";

/**
 * Aktive Tastenbelegung: Standard aus den Befehlen plus Abweichungen des aktiven Profils
 * (ab M2.3 aus `shortcuts.json`). Aufgelöst wird erst bei Bedarf und dann zwischengespeichert.
 */
interface KeymapState {
  overrides: Record<CommandId, Binding[]>;
  setOverrides(overrides: Record<CommandId, Binding[]>): void;
}

export const useKeymap = create<KeymapState>()((set) => ({
  overrides: {},
  setOverrides: (overrides) => set({ overrides }),
}));

let cache: {
  version: number;
  overrides: KeymapState["overrides"];
  bindings: ResolvedBinding[];
} | null = null;

/** Alle aktuell gültigen Belegungen. */
export function currentBindings(): ResolvedBinding[] {
  const version = registry.version.getState().n;
  const { overrides } = useKeymap.getState();
  if (!cache || cache.version !== version || cache.overrides !== overrides) {
    cache = { version, overrides, bindings: resolveBindings(registry.list(), overrides) };
  }
  return cache.bindings;
}

/** Erste Tastenkombination eines Befehls (für Tooltips und Menüs), sonst `undefined`. */
export function shortcutFor(id: CommandId): string | undefined {
  return currentBindings().find((b) => b.commandId === id && b.binding.kind === "key")?.binding
    .chord;
}
