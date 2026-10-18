import { create } from "zustand";
import { shortcutsIpc } from "../../ipc/shortcuts";
import { toast } from "../../ui/toast-store";
import { i18n } from "../i18n";
import { useKeymap } from "./keymap-store";
import {
  activeProfile,
  defaultConfig,
  exportProfile,
  importProfile,
  parseConfig,
  profileConflicts,
  type ShortcutConfig,
} from "./profiles";
import { registry } from "./registry";

/**
 * Gespeicherte Tastenprofile. Jede Änderung geht über `updateShortcuts`: übernimmt die Abweichungen
 * des aktiven Profils in die Keymap und schreibt `shortcuts.json` (atomar, in Rust).
 */
export const useShortcutConfig = create<{ config: ShortcutConfig; loaded: boolean }>()(() => ({
  config: defaultConfig(),
  loaded: false,
}));

function apply(config: ShortcutConfig): void {
  useShortcutConfig.setState({ config, loaded: true });
  useKeymap.getState().setOverrides(activeProfile(config).overrides);
}

/** Beim Start: Profil laden; Konflikte (z. B. nach einem Update) melden statt still zu überschreiben. */
export async function loadShortcuts(): Promise<void> {
  let json: string | null = null;
  try {
    json = await shortcutsIpc.read();
  } catch (e) {
    console.warn("shortcuts.json nicht lesbar – Standardbelegung", e);
  }
  const config = parseConfig(json);
  apply(config);
  const conflicts = profileConflicts(config, registry.list());
  if (conflicts.length > 0) {
    toast({
      kind: "warning",
      title: i18n.t("shortcuts.conflictsTitle"),
      message: i18n.t("shortcuts.conflictsMessage", {
        count: conflicts.length,
        keys: conflicts.map((c) => c.chord).join(", "),
      }),
    });
  }
}

export async function updateShortcuts(change: (c: ShortcutConfig) => ShortcutConfig) {
  const before = useShortcutConfig.getState().config;
  const next = change(before);
  if (next === before) return;
  apply(next);
  try {
    await shortcutsIpc.write(JSON.stringify(next, null, 2));
  } catch (e) {
    toast({ kind: "error", title: i18n.t("shortcuts.saveFailed"), message: String(e) });
  }
}

export async function exportActiveProfile(path: string): Promise<void> {
  const profile = activeProfile(useShortcutConfig.getState().config);
  await shortcutsIpc.writeFile(path, exportProfile(profile));
}

/** `false` = keine gültige Profildatei. */
export async function importProfileFrom(path: string): Promise<boolean> {
  const json = await shortcutsIpc.readFile(path);
  const next = importProfile(useShortcutConfig.getState().config, json);
  if (!next) return false;
  await updateShortcuts(() => next);
  return true;
}
