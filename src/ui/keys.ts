/**
 * Darstellung von Tastenkombinationen. Kombinationen sind plattformneutral gespeichert
 * („Mod+Shift+B“, `Mod` = Strg unter Windows / ⌘ unter macOS) und werden erst hier für die Anzeige
 * übersetzt. Dieselbe Schreibweise nutzt später die Keymap (docs/PLAN-phase2.md, Abschnitt 6.3).
 */

export type Platform = "windows" | "mac";

export function currentPlatform(): Platform {
  return typeof navigator !== "undefined" && /Mac/i.test(navigator.platform) ? "mac" : "windows";
}

const MODIFIERS = ["Mod", "Ctrl", "Alt", "Shift"] as const;

/** Bezeichnungen je Plattform und Sprache. Nicht übersetzte Tasten erscheinen so, wie sie heißen. */
const LABELS: Record<Platform, Record<string, Record<string, string>>> = {
  windows: {
    de: {
      Mod: "Strg",
      Ctrl: "Strg",
      Alt: "Alt",
      Shift: "Umschalt",
      Space: "Leertaste",
      Backspace: "Rücktaste",
      Delete: "Entf",
      Escape: "Esc",
      Enter: "Eingabe",
      Tab: "Tab",
      Home: "Pos1",
      End: "Ende",
      PageUp: "Bild↑",
      PageDown: "Bild↓",
      Wheel: "Mausrad",
      Click: "Klick",
    },
    en: {
      Mod: "Ctrl",
      Ctrl: "Ctrl",
      Shift: "Shift",
      Delete: "Del",
      Escape: "Esc",
      PageUp: "PgUp",
      PageDown: "PgDn",
      Wheel: "Wheel",
      Click: "Click",
    },
  },
  mac: {
    de: { Mod: "⌘", Ctrl: "⌃", Alt: "⌥", Shift: "⇧", Space: "Leertaste", Wheel: "Mausrad" },
    en: { Mod: "⌘", Ctrl: "⌃", Alt: "⌥", Shift: "⇧", Space: "Space", Wheel: "Wheel" },
  },
};

const SYMBOLS: Record<string, string> = {
  ArrowLeft: "←",
  ArrowRight: "→",
  ArrowUp: "↑",
  ArrowDown: "↓",
};

/** Zerlegt „Mod+Shift+B“ in Teile; „+“ als Taste ist erlaubt („Mod++“). */
export function splitChord(chord: string): string[] {
  const parts: string[] = [];
  let rest = chord;
  while (rest.length > 0) {
    const i = rest.indexOf("+", 1);
    if (i === -1) {
      parts.push(rest);
      break;
    }
    parts.push(rest.slice(0, i));
    rest = rest.slice(i + 1);
  }
  return parts.filter((p) => p.length > 0);
}

/** Anzeigetexte der einzelnen Tasten einer Kombination, Modifier zuerst in fester Reihenfolge. */
export function chordLabels(
  chord: string,
  language: string,
  platform: Platform = currentPlatform(),
): string[] {
  const parts = splitChord(chord);
  const mods = MODIFIERS.filter((m) => parts.includes(m));
  const keys = parts.filter((p) => !(MODIFIERS as readonly string[]).includes(p));
  const table = LABELS[platform][language.startsWith("de") ? "de" : "en"];
  const fallback = LABELS[platform].en;
  const label = (k: string) => table[k] ?? fallback[k] ?? SYMBOLS[k] ?? k;
  return [...mods.map(label), ...keys.map(label)];
}

/** Einzeilige Darstellung, z. B. für Tooltips: „Strg+Umschalt+B“. */
export function formatChord(chord: string, language: string, platform?: Platform): string {
  return chordLabels(chord, language, platform).join("+");
}
