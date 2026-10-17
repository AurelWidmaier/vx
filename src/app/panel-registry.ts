import type { ComponentType } from "react";

/**
 * Ein Panel meldet sich hier an, statt direkt im Layout importiert zu werden.
 * So kann später ein frei anpassbares Profi-Layout (andocken, Tabs, Farbseite)
 * Panels nach ID platzieren, ohne die Panels selbst zu ändern.
 */
export interface PanelDefinition {
  id: string;
  /** i18n-Schlüssel für den Titel */
  titleKey: string;
  component: ComponentType;
  /**
   * Eigene Titelzeile im Rahmen. Die meisten Panels beginnen direkt mit ihrem Inhalt
   * (Kategorie-Leiste, Reiter, Werkzeugleiste) – wie in der UI-Vorlage.
   */
  showTitle?: boolean;
}

const panels = new Map<string, PanelDefinition>();

export function registerPanel(definition: PanelDefinition): void {
  if (panels.has(definition.id)) {
    throw new Error(`Panel "${definition.id}" ist bereits registriert`);
  }
  panels.set(definition.id, definition);
}

export function getPanel(id: string): PanelDefinition {
  const panel = panels.get(id);
  if (!panel) throw new Error(`Unbekanntes Panel "${id}"`);
  return panel;
}

export function listPanels(): PanelDefinition[] {
  return [...panels.values()];
}

/** Nur für Tests. */
export function clearPanels(): void {
  panels.clear();
}
