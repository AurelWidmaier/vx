import type { Platform } from "../../ui/keys";
import { splitChord } from "../../ui/keys";
import type { AppCommand, Binding, CommandId, ShortcutContext } from "./types";

/**
 * Tasten-Engine (rein, ohne DOM): Kombination aus einem Tastaturereignis bilden, Schreibweise
 * normieren, Belegungen je Kontext auflösen und Konflikte finden. Schreibweise siehe
 * docs/PLAN-phase2.md, Abschnitt 6.3.
 */

const MODIFIER_ORDER = ["Mod", "Ctrl", "Alt", "Shift"] as const;
type Modifier = (typeof MODIFIER_ORDER)[number];

/** `KeyboardEvent.key` → Name in der Schreibweise. */
const KEY_NAMES: Record<string, string> = {
  " ": "Space",
  Spacebar: "Space",
  Esc: "Escape",
  Del: "Delete",
  Left: "ArrowLeft",
  Right: "ArrowRight",
  Up: "ArrowUp",
  Down: "ArrowDown",
};

/** Benannte Tasten in ihrer Schreibweise (für die Normierung unabhängig von Groß/klein). */
const NAMED_KEYS = [
  "Space",
  "Enter",
  "Escape",
  "Tab",
  "Backspace",
  "Delete",
  "Insert",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
  "Wheel",
  "Click",
  ...Array.from({ length: 12 }, (_, i) => `F${i + 1}`),
];

/** Tasten, die selbst Modifier sind – allein nie eine Kombination. */
const MODIFIER_KEYS = new Set(["Control", "Shift", "Alt", "AltGraph", "Meta", "OS", "Dead"]);

/** Bringt eine Kombination in die feste Schreibweise („shift+mod+b“ → „Mod+Shift+B“). */
export function normalizeChord(chord: string): string {
  const parts = splitChord(chord);
  const mods = new Set<Modifier>();
  let key = "";
  for (const p of parts) {
    const asMod = MODIFIER_ORDER.find((m) => m.toLowerCase() === p.toLowerCase());
    const named = NAMED_KEYS.find((k) => k.toLowerCase() === p.toLowerCase());
    if (asMod) mods.add(asMod);
    else key = KEY_NAMES[p] ?? named ?? (p.length === 1 ? p.toUpperCase() : p);
  }
  return [...MODIFIER_ORDER.filter((m) => mods.has(m)), key].filter(Boolean).join("+");
}

export interface KeyLike {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

/**
 * Kombination aus einem Tastaturereignis, oder `null` für reine Modifier-Tasten.
 * - Windows: Strg = `Mod`; macOS: ⌘ = `Mod`, Control = `Ctrl`.
 * - Zeichen, die selbst Umschalt brauchen („+“, „~“, „?“), verlangen kein zusätzliches `Shift`.
 * - AltGr (unter Windows = Strg+Alt) bei Zeichen wird entfernt: „@“ auf QWERTZ ist einfach „@“.
 */
export function chordFromEvent(e: KeyLike, platform: Platform): string | null {
  if (MODIFIER_KEYS.has(e.key)) return null;
  let key = KEY_NAMES[e.key] ?? e.key;
  const printable = key.length === 1;
  if (printable && /[a-z]/i.test(key)) key = key.toUpperCase();
  const isLetterOrDigit = printable && /[A-Z0-9]/.test(key);

  // AltGr (Windows: Strg+Alt) erzeugt Zeichen wie „@“ oder „[“ – das ist keine Kombination.
  const altGr = platform === "windows" && printable && !isLetterOrDigit && e.ctrlKey && e.altKey;
  const mod = !altGr && (platform === "mac" ? e.metaKey : e.ctrlKey);
  const ctrl = platform === "mac" && e.ctrlKey;
  const alt = !altGr && e.altKey;
  // Bei Zeichen ist Umschalt schon im Zeichen enthalten („+“, „~“); bei Buchstaben/Ziffern nicht.
  const shift = e.shiftKey && !(printable && !isLetterOrDigit);
  const mods: Modifier[] = [];
  if (mod) mods.push("Mod");
  if (ctrl) mods.push("Ctrl");
  if (alt) mods.push("Alt");
  if (shift) mods.push("Shift");
  return [...mods, key].join("+");
}

/** Gesperrt: gehören dem System bzw. dem Fenster (Abschnitt 6.4). */
export const BLOCKED_CHORDS = new Set(["Alt+F4", "Alt+Tab", "Mod+Alt+Delete", "Mod+Escape"]);
/** Erlaubt, aber mit Warnung: überschreiben WebView-/Browser-Funktionen, die wir abfangen. */
export const WARN_CHORDS = new Set(["Mod+W", "Mod+R", "Mod+P", "F5", "F11"]);

/** Zwei Kontexte überschneiden sich, wenn sie gleich sind oder einer `global` ist. */
export function contextsOverlap(a: ShortcutContext, b: ShortcutContext): boolean {
  return a === b || a === "global" || b === "global";
}

/** Eine aufgelöste Belegung: Befehl + Kontext + Kombination. */
export interface ResolvedBinding {
  commandId: CommandId;
  context: ShortcutContext;
  binding: Binding;
}

/**
 * Belegungen aus den Befehlen und den Abweichungen eines Profils (`overrides`: Befehl → komplette
 * Belegungsliste, `[]` = keine Taste).
 */
export function resolveBindings(
  commands: readonly AppCommand[],
  overrides: Readonly<Record<CommandId, Binding[]>> = {},
): ResolvedBinding[] {
  const out: ResolvedBinding[] = [];
  for (const c of commands) {
    const list = overrides[c.id] ?? c.defaultBindings ?? [];
    for (const b of list) {
      out.push({
        commandId: c.id,
        context: c.context,
        binding: { ...b, chord: normalizeChord(b.chord) },
      });
    }
  }
  return out;
}

/**
 * Welcher Befehl gehört zu einer Tastenkombination? Der Kontext mit dem Fokus gewinnt vor
 * `global`; Befehle anderer Kontexte reagieren nicht.
 */
export function findCommand(
  chord: string,
  focus: ShortcutContext | null,
  bindings: readonly ResolvedBinding[],
  kind: Binding["kind"] = "key",
): CommandId | null {
  const hits = bindings.filter((b) => b.binding.kind === kind && b.binding.chord === chord);
  return (
    hits.find((b) => focus !== null && b.context === focus)?.commandId ??
    hits.find((b) => b.context === "global")?.commandId ??
    null
  );
}

export interface Conflict {
  chord: string;
  kind: Binding["kind"];
  commands: [CommandId, CommandId];
}

/** Alle Paare von Befehlen, die dieselbe Kombination in überlappenden Kontexten belegen. */
export function findConflicts(bindings: readonly ResolvedBinding[]): Conflict[] {
  const out: Conflict[] = [];
  for (let i = 0; i < bindings.length; i++) {
    for (let j = i + 1; j < bindings.length; j++) {
      const a = bindings[i];
      const b = bindings[j];
      if (a.commandId === b.commandId) continue;
      if (a.binding.kind !== b.binding.kind || a.binding.chord !== b.binding.chord) continue;
      if (!contextsOverlap(a.context, b.context)) continue;
      out.push({
        chord: a.binding.chord,
        kind: a.binding.kind,
        commands: [a.commandId, b.commandId],
      });
    }
  }
  return out;
}
