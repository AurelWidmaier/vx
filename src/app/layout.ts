import type {
  GroupImperativeHandle,
  LayoutStorage,
  PanelImperativeHandle,
} from "react-resizable-panels";

/**
 * Fenster-Layout (App-Einstellung, nicht im Projekt): gespeicherte Größen, Ein-/Ausklappen,
 * Zurücksetzen. Die Panels und Gruppen melden sich in `AppShell` hier an.
 */

/** Standardaufteilung in Prozent je Gruppe (Panel-ID → Anteil). */
export const DEFAULT_LAYOUT = {
  main: { top: 58, timeline: 42 },
  top: { "media-pool": 26, preview: 46, inspector: 28 },
} as const;

/**
 * Speicher, der nie wirft: im privaten Modus oder bei gesperrtem Speicher arbeitet das Layout
 * einfach ohne Gedächtnis weiter.
 */
export const layoutStorage: LayoutStorage = {
  getItem(key) {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  setItem(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch {
      // nicht speicherbar – kein Problem
    }
  },
};

export type CollapsiblePanel = "media-pool" | "inspector" | "timeline";

const panels = new Map<CollapsiblePanel, PanelImperativeHandle>();
const groups = new Map<keyof typeof DEFAULT_LAYOUT, GroupImperativeHandle>();

export function registerPanel(id: CollapsiblePanel, handle: PanelImperativeHandle | null): void {
  if (handle) panels.set(id, handle);
  else panels.delete(id);
}

export function registerGroup(
  id: keyof typeof DEFAULT_LAYOUT,
  handle: GroupImperativeHandle | null,
): void {
  if (handle) groups.set(id, handle);
  else groups.delete(id);
}

export function isPanelCollapsed(id: CollapsiblePanel): boolean {
  return panels.get(id)?.isCollapsed() ?? false;
}

/** Klappt ein Panel ein bzw. wieder auf (auf seine letzte Größe). */
export function togglePanel(id: CollapsiblePanel): void {
  const p = panels.get(id);
  if (!p) return;
  if (p.isCollapsed()) p.expand();
  else p.collapse();
}

/** Alle Panels aufklappen und die Standardaufteilung herstellen. */
export function resetLayout(): void {
  for (const p of panels.values()) if (p.isCollapsed()) p.expand();
  for (const [id, g] of groups) g.setLayout({ ...DEFAULT_LAYOUT[id] });
}
