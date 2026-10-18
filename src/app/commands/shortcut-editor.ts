import { contextsOverlap, normalizeChord } from "./keymap";
import {
  STANDARD_PROFILE_ID,
  activeProfile,
  duplicateProfile,
  setBindings,
  type ShortcutConfig,
} from "./profiles";
import type { AppCommand, Binding, CommandId } from "./types";

/**
 * Bearbeitungslogik des Kurzbefehle-Dialogs (rein, getestet). Der Dialog arbeitet auf einem Entwurf;
 * erst „Speichern“ übernimmt ihn.
 */

/** Aktuelle Belegung eines Befehls im Profil (Abweichung, sonst Standard). */
export function bindingsOf(config: ShortcutConfig, command: AppCommand): Binding[] {
  return activeProfile(config).overrides[command.id] ?? command.defaultBindings ?? [];
}

export function isOverridden(config: ShortcutConfig, id: CommandId): boolean {
  return id in activeProfile(config).overrides;
}

/**
 * Eingebaute Profile sind schreibgeschützt: Die erste Änderung legt automatisch eine eigene Kopie
 * an und macht sie aktiv – so muss niemand vorher „Duplizieren“ kennen.
 */
export function ensureEditable(config: ShortcutConfig, copyName: string): ShortcutConfig {
  return activeProfile(config).builtIn
    ? duplicateProfile(config, config.activeProfile, copyName)
    : config;
}

/** Welcher andere Befehl hat diese Taste schon (im selben oder überlappenden Kontext)? */
export function chordOwner(
  config: ShortcutConfig,
  commands: readonly AppCommand[],
  command: AppCommand,
  chord: string,
): AppCommand | null {
  const wanted = normalizeChord(chord);
  for (const other of commands) {
    if (other.id === command.id || !contextsOverlap(other.context, command.context)) continue;
    if (bindingsOf(config, other).some((b) => b.kind === "key" && b.chord === wanted)) return other;
  }
  return null;
}

export type ConflictMode = "overwrite" | "swap";

/**
 * Taste zuweisen. `replace` = Index der ersetzten Belegung (sonst wird angehängt). Bei einem Konflikt
 * entscheidet `mode`: „overwrite“ nimmt dem anderen Befehl die Taste weg, „swap“ gibt ihm die
 * ersetzte Taste dieses Befehls (gibt es keine, verliert er sie nur).
 */
export function assignChord(
  config: ShortcutConfig,
  commands: readonly AppCommand[],
  command: AppCommand,
  chord: string,
  { replace, mode = "overwrite" }: { replace?: number; mode?: ConflictMode } = {},
): ShortcutConfig {
  const wanted = normalizeChord(chord);
  const profileId = config.activeProfile;
  const current = bindingsOf(config, command);
  const replaced = replace === undefined ? undefined : current[replace];
  const next =
    replace === undefined || !replaced
      ? [...current, { kind: "key" as const, chord: wanted }]
      : current.map((b, i) => (i === replace ? { kind: "key" as const, chord: wanted } : b));
  // Doppelte Einträge desselben Befehls zusammenfassen.
  const unique = next.filter(
    (b, i) => next.findIndex((o) => o.kind === b.kind && o.chord === b.chord) === i,
  );

  let result = config;
  const owner = chordOwner(config, commands, command, wanted);
  if (owner) {
    const giveBack =
      mode === "swap" && replaced?.kind === "key" && replaced.chord !== wanted
        ? replaced.chord
        : null;
    const ownerBindings = bindingsOf(config, owner).flatMap((b) =>
      b.kind === "key" && b.chord === wanted
        ? giveBack
          ? [{ kind: "key" as const, chord: giveBack }]
          : []
        : [b],
    );
    result = setBindings(result, profileId, owner, ownerBindings);
  }
  return setBindings(result, profileId, command, unique);
}

/** Eine Belegung entfernen (Befehl bleibt ggf. ohne Taste). */
export function removeBinding(
  config: ShortcutConfig,
  command: AppCommand,
  index: number,
): ShortcutConfig {
  const next = bindingsOf(config, command).filter((_, i) => i !== index);
  return setBindings(config, config.activeProfile, command, next);
}

/** Text, in dem die Suche Befehle findet: Titel und angezeigte Tasten. */
export function matchesQuery(query: string, title: string, chordTexts: readonly string[]) {
  const q = query.trim().toLocaleLowerCase();
  if (!q) return true;
  return [title, ...chordTexts].some((s) => s.toLocaleLowerCase().includes(q));
}

export { STANDARD_PROFILE_ID };
