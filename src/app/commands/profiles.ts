import {
  BLOCKED_CHORDS,
  findConflicts,
  normalizeChord,
  resolveBindings,
  type Conflict,
} from "./keymap";
import type { AppCommand, Binding, CommandId } from "./types";

/**
 * Tastenprofile (docs/PLAN-phase2.md, Abschnitt 6.4): App-Konfiguration `shortcuts.json`, nie im
 * Projekt. Profile speichern nur Abweichungen vom Standard; eingebaute Profile sind schreibgeschützt.
 * Alles hier ist rein (ohne IO) und getestet; gespeichert wird in `shortcut-config.ts`.
 */

export const SHORTCUTS_SCHEMA_VERSION = 1;
export const STANDARD_PROFILE_ID = "standard";

export interface ShortcutProfile {
  id: string;
  name: string;
  /** Eingebaut = schreibgeschützt (nur duplizieren). */
  builtIn?: boolean;
  basedOn?: string;
  /** Befehl → komplette Belegungsliste (`[]` = bewusst ohne Taste). */
  overrides: Record<CommandId, Binding[]>;
}

export interface ShortcutConfig {
  schemaVersion: number;
  activeProfile: string;
  profiles: ShortcutProfile[];
}

const STANDARD: ShortcutProfile = {
  id: STANDARD_PROFILE_ID,
  name: "Standard",
  builtIn: true,
  overrides: {},
};

export function defaultConfig(): ShortcutConfig {
  return {
    schemaVersion: SHORTCUTS_SCHEMA_VERSION,
    activeProfile: STANDARD_PROFILE_ID,
    profiles: [STANDARD],
  };
}

const KINDS = new Set<Binding["kind"]>(["key", "wheel", "click", "hold"]);

function parseBindings(value: unknown): Binding[] | null {
  if (!Array.isArray(value)) return null;
  const out: Binding[] = [];
  for (const b of value) {
    const kind = (b as { kind?: unknown })?.kind;
    const chord = (b as { chord?: unknown })?.chord;
    if (typeof chord !== "string" || !KINDS.has(kind as Binding["kind"])) continue;
    out.push({ kind: kind as Binding["kind"], chord: normalizeChord(chord) });
  }
  return out;
}

function parseProfile(value: unknown): ShortcutProfile | null {
  const p = value as Partial<ShortcutProfile> | null;
  if (!p || typeof p.id !== "string" || typeof p.name !== "string") return null;
  const overrides: Record<CommandId, Binding[]> = {};
  if (p.overrides && typeof p.overrides === "object") {
    for (const [id, list] of Object.entries(p.overrides)) {
      const parsed = parseBindings(list);
      if (parsed) overrides[id] = parsed;
    }
  }
  return {
    id: p.id,
    name: p.name,
    ...(typeof p.basedOn === "string" ? { basedOn: p.basedOn } : {}),
    overrides,
  };
}

/**
 * Liest eine gespeicherte Konfiguration robust: Unbrauchbares wird verworfen statt zu scheitern,
 * das eingebaute Standardprofil ist immer da und immer unverändert, ein unbekanntes aktives Profil
 * fällt auf Standard zurück. Neuere Schemas als bekannt → Standard (Datei bleibt unangetastet).
 */
export function parseConfig(json: string | null): ShortcutConfig {
  if (!json) return defaultConfig();
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return defaultConfig();
  }
  const c = raw as Partial<ShortcutConfig> | null;
  if (!c || typeof c.schemaVersion !== "number" || c.schemaVersion > SHORTCUTS_SCHEMA_VERSION) {
    return defaultConfig();
  }
  const own = (Array.isArray(c.profiles) ? c.profiles : [])
    .map(parseProfile)
    .filter((p): p is ShortcutProfile => p !== null && p.id !== STANDARD_PROFILE_ID);
  const profiles = [STANDARD, ...own];
  const active = profiles.some((p) => p.id === c.activeProfile)
    ? (c.activeProfile as string)
    : STANDARD_PROFILE_ID;
  return { schemaVersion: SHORTCUTS_SCHEMA_VERSION, activeProfile: active, profiles };
}

export function activeProfile(config: ShortcutConfig): ShortcutProfile {
  return config.profiles.find((p) => p.id === config.activeProfile) ?? STANDARD;
}

/** Eindeutiger Name („Eigenes Profil 2“), damit Liste und Import nie doppelt benennen. */
export function uniqueName(config: ShortcutConfig, wanted: string): string {
  const names = new Set(config.profiles.map((p) => p.name));
  if (!names.has(wanted)) return wanted;
  for (let i = 2; ; i++) if (!names.has(`${wanted} ${i}`)) return `${wanted} ${i}`;
}

let counter = 0;
const newProfileId = () => `p_${Date.now().toString(36)}${(counter++).toString(36)}`;

/** Kopie eines Profils als neues, eigenes (aktives) Profil. */
export function duplicateProfile(
  config: ShortcutConfig,
  sourceId: string,
  name: string,
): ShortcutConfig {
  const source = config.profiles.find((p) => p.id === sourceId) ?? STANDARD;
  const copy: ShortcutProfile = {
    id: newProfileId(),
    name: uniqueName(config, name),
    basedOn: source.builtIn ? source.id : (source.basedOn ?? STANDARD_PROFILE_ID),
    overrides: structuredClone(source.overrides),
  };
  return { ...config, activeProfile: copy.id, profiles: [...config.profiles, copy] };
}

function updateProfile(
  config: ShortcutConfig,
  profileId: string,
  change: (p: ShortcutProfile) => ShortcutProfile,
): ShortcutConfig {
  return {
    ...config,
    profiles: config.profiles.map((p) => (p.id === profileId && !p.builtIn ? change(p) : p)),
  };
}

export function renameProfile(config: ShortcutConfig, profileId: string, name: string) {
  const trimmed = name.trim();
  if (!trimmed) return config;
  return updateProfile(config, profileId, (p) => ({ ...p, name: uniqueName(config, trimmed) }));
}

/** Eigenes Profil löschen; war es aktiv, gilt danach Standard. */
export function deleteProfile(config: ShortcutConfig, profileId: string): ShortcutConfig {
  const target = config.profiles.find((p) => p.id === profileId);
  if (!target || target.builtIn) return config;
  return {
    ...config,
    activeProfile: config.activeProfile === profileId ? STANDARD_PROFILE_ID : config.activeProfile,
    profiles: config.profiles.filter((p) => p.id !== profileId),
  };
}

export class BlockedChordError extends Error {
  constructor(readonly chord: string) {
    super(`Die Kombination ${chord} gehört dem System und kann nicht belegt werden.`);
  }
}

/**
 * Belegung eines Befehls im Profil setzen (komplette Liste). Entspricht sie dem Standard, wird die
 * Abweichung entfernt – Profile bleiben so klein und erhalten künftige Standardänderungen.
 */
export function setBindings(
  config: ShortcutConfig,
  profileId: string,
  command: AppCommand,
  bindings: Binding[],
): ShortcutConfig {
  const normalized = bindings.map((b) => ({ ...b, chord: normalizeChord(b.chord) }));
  const blocked = normalized.find((b) => b.kind === "key" && BLOCKED_CHORDS.has(b.chord));
  if (blocked) throw new BlockedChordError(blocked.chord);
  const defaults = (command.defaultBindings ?? []).map((b) => ({
    ...b,
    chord: normalizeChord(b.chord),
  }));
  const same = JSON.stringify(normalized) === JSON.stringify(defaults);
  return updateProfile(config, profileId, (p) => ({
    ...p,
    overrides: same
      ? without(p.overrides, command.id)
      : { ...p.overrides, [command.id]: normalized },
  }));
}

/** Abweichungen ohne einen Befehl (neues Objekt statt `delete`). */
function without(
  overrides: Record<CommandId, Binding[]>,
  id: CommandId,
): Record<CommandId, Binding[]> {
  return Object.fromEntries(Object.entries(overrides).filter(([k]) => k !== id));
}

/** Einen Befehl auf den Standard zurücksetzen. */
export function resetCommand(config: ShortcutConfig, profileId: string, id: CommandId) {
  return updateProfile(config, profileId, (p) => ({ ...p, overrides: without(p.overrides, id) }));
}

/** Alle Belegungen des Profils auf den Standard zurücksetzen. */
export function resetAll(config: ShortcutConfig, profileId: string) {
  return updateProfile(config, profileId, (p) => ({ ...p, overrides: {} }));
}

/** Ein Profil als eigenständige Datei (Export). */
export function exportProfile(profile: ShortcutProfile): string {
  // Ohne ID und „eingebaut“: beim Import entsteht immer ein neues, eigenes Profil.
  const exported = {
    name: profile.name,
    ...(profile.basedOn ? { basedOn: profile.basedOn } : {}),
    overrides: profile.overrides,
  };
  return JSON.stringify({ schemaVersion: SHORTCUTS_SCHEMA_VERSION, profile: exported }, null, 2);
}

/** Import: neues eigenes Profil (neue ID, eindeutiger Name), wird aktiv. `null` = keine gültige Datei. */
export function importProfile(config: ShortcutConfig, json: string): ShortcutConfig | null {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return null;
  }
  const file = raw as { schemaVersion?: unknown; profile?: unknown } | null;
  if (!file || typeof file.schemaVersion !== "number") return null;
  if (file.schemaVersion > SHORTCUTS_SCHEMA_VERSION) return null;
  const parsed = parseProfile({ ...(file.profile as object), id: "import" });
  if (!parsed) return null;
  const profile: ShortcutProfile = {
    ...parsed,
    id: newProfileId(),
    name: uniqueName(config, parsed.name),
  };
  return { ...config, activeProfile: profile.id, profiles: [...config.profiles, profile] };
}

/**
 * Konflikte im aktiven Profil – z. B. nach einem Update, wenn ein neuer Befehl eine Standardtaste
 * mitbringt, die das eigene Profil schon anders vergeben hat.
 */
export function profileConflicts(
  config: ShortcutConfig,
  commands: readonly AppCommand[],
): Conflict[] {
  return findConflicts(resolveBindings(commands, activeProfile(config).overrides));
}
