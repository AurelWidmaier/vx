import type { LucideIcon } from "lucide-react";
import { create } from "zustand";

/**
 * Menüs sind Daten: dieselbe Beschreibung dient Kontextmenüs, Menüleiste und (ab M2) Einträgen aus
 * der Command-Registry. Ein Eintrag zeigt immer die aktuelle Taste (`shortcut`).
 */
export type MenuEntry =
  | {
      kind?: "item";
      label: string;
      icon?: LucideIcon;
      shortcut?: string;
      disabled?: boolean;
      checked?: boolean;
      danger?: boolean;
      onSelect(): void;
    }
  | { kind: "separator" }
  | { kind: "submenu"; label: string; icon?: LucideIcon; disabled?: boolean; items: MenuEntry[] };

export type MenuAnchor =
  | { x: number; y: number }
  | { element: HTMLElement; align?: "below" | "right" }
  /** Untermenüs: neben dem Eintrag mit dieser DOM-ID. */
  | { id: string; align: "right" };

interface MenuState {
  open: { items: MenuEntry[]; anchor: MenuAnchor; restoreFocus: HTMLElement | null } | null;
  show(items: MenuEntry[], anchor: MenuAnchor): void;
  close(): void;
}

/** Es gibt immer nur ein offenes (Kontext-)Menü; der Host in der App zeigt es an. */
export const useMenu = create<MenuState>()((set, get) => ({
  open: null,
  show: (items, anchor) =>
    set({
      open: { items, anchor, restoreFocus: document.activeElement as HTMLElement | null },
    }),
  close: () => {
    const o = get().open;
    set({ open: null });
    o?.restoreFocus?.focus?.();
  },
}));

/** Öffnet ein Kontextmenü an der Mausposition (für `onContextMenu`). */
export function openContextMenu(
  e: { clientX: number; clientY: number; preventDefault(): void },
  items: MenuEntry[],
): void {
  e.preventDefault();
  useMenu.getState().show(items, { x: e.clientX, y: e.clientY });
}

/** Öffnet ein Menü unter (bzw. neben) einem Element, z. B. Menüknopf in der Titelleiste. */
export function openMenuAt(element: HTMLElement, items: MenuEntry[]): void {
  useMenu.getState().show(items, { element, align: "below" });
}
