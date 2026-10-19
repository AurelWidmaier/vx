import { open, save } from "@tauri-apps/plugin-dialog";
import { create } from "zustand";
import { i18n } from "../app/i18n";
import { speedPresetsIpc } from "../ipc/speed-presets";
import { toast } from "../ui/toast-store";
import { newId } from "./new-project";
import {
  USER_PRESET_PREFIX,
  parsePresetFile,
  serializePresetFile,
  type PresetPoint,
  type SpeedPreset,
} from "./speed-presets";

/** Namensdialog: neue Vorlage aus der aktuellen Kurve oder vorhandene umbenennen. */
export type PresetNameDialog =
  | { mode: "save"; points: PresetPoint[]; initial: string }
  | { mode: "rename"; id: string; initial: string };

interface UserPresetsState {
  presets: SpeedPreset[];
  loaded: boolean;
  dialog: PresetNameDialog | null;
  setDialog(dialog: PresetNameDialog | null): void;
}

/**
 * Eigene Tempo-Kurven-Vorlagen – App-Konfiguration (wie Tastenprofile), nie im Projekt. Jede
 * Änderung wird sofort geschrieben (Rust: atomar + `.bak`).
 */
export const useUserSpeedPresets = create<UserPresetsState>()((set) => ({
  presets: [],
  loaded: false,
  dialog: null,
  setDialog: (dialog) => set({ dialog }),
}));

let loading: Promise<void> | null = null;

/** Einmal laden (beim ersten Öffnen des Reiters). Ohne Tauri (Browser-Test) bleibt die Liste leer. */
export function loadUserSpeedPresets(): Promise<void> {
  loading ??= speedPresetsIpc
    .read()
    .then((raw) => {
      const presets = raw ? (parsePresetFile(JSON.parse(raw)) ?? []) : [];
      useUserSpeedPresets.setState({ presets: presets.filter(isUser), loaded: true });
    })
    .catch((err: unknown) => {
      console.warn("Eigene Kurven-Vorlagen nicht lesbar", err);
      useUserSpeedPresets.setState({ loaded: true });
    });
  return loading;
}

const isUser = (p: SpeedPreset) => p.id.startsWith(USER_PRESET_PREFIX);

function persist(presets: SpeedPreset[]): void {
  useUserSpeedPresets.setState({ presets });
  speedPresetsIpc.write(serializePresetFile(presets)).catch((err: unknown) =>
    toast({
      kind: "error",
      title: i18n.t("speedPresets.saveFailed"),
      message: String(err),
    }),
  );
}

const list = () => useUserSpeedPresets.getState().presets;

/** Neue eigene Vorlage; liefert ihre ID. */
export function addUserPreset(name: string, points: readonly PresetPoint[]): string {
  const id = `${USER_PRESET_PREFIX}${newId("p")}`;
  persist([...list(), { id, name: name.trim(), points: points.map((p) => ({ ...p })) }]);
  return id;
}

export function renameUserPreset(id: string, name: string): void {
  persist(list().map((p) => (p.id === id ? { ...p, name: name.trim() } : p)));
}

export function duplicateUserPreset(id: string): void {
  const src = list().find((p) => p.id === id);
  if (!src) return;
  const copy = {
    ...src,
    id: `${USER_PRESET_PREFIX}${newId("p")}`,
    name: i18n.t("speedPresets.copyName", { name: src.name ?? "" }),
  };
  const at = list().indexOf(src) + 1;
  persist([...list().slice(0, at), copy, ...list().slice(at)]);
}

export function deleteUserPreset(id: string): void {
  persist(list().filter((p) => p.id !== id));
}

const filters = () => [{ name: i18n.t("speedPresets.fileFilter"), extensions: ["json"] }];

/** Eigene Vorlagen in eine Datei exportieren (alle bzw. eine). */
export async function exportUserPresets(id?: string): Promise<void> {
  const chosen = id ? list().filter((p) => p.id === id) : list();
  if (chosen.length === 0) return;
  const path = await save({
    defaultPath: `${chosen.length === 1 ? chosen[0].name : "vx-speed-presets"}.json`,
    filters: filters(),
  });
  if (!path) return;
  await speedPresetsIpc
    .writeFile(path, serializePresetFile(chosen))
    .catch((err: unknown) =>
      toast({ kind: "error", title: i18n.t("speedPresets.exportFailed"), message: String(err) }),
    );
}

/** Vorlagen aus einer Datei hinzufügen (neue IDs; vorhandene bleiben). */
export async function importUserPresets(): Promise<void> {
  const path = await open({ multiple: false, filters: filters() });
  if (typeof path !== "string") return;
  try {
    const parsed = parsePresetFile(JSON.parse(await speedPresetsIpc.readFile(path)));
    if (!parsed || parsed.length === 0) throw new Error(i18n.t("speedPresets.importEmpty"));
    const added = parsed.map((p) => ({
      id: `${USER_PRESET_PREFIX}${newId("p")}`,
      name: p.name ?? p.id,
      points: p.points,
    }));
    persist([...list(), ...added]);
    toast({
      kind: "success",
      title: i18n.t("speedPresets.imported", { count: added.length }),
      duration: 3000,
    });
  } catch (err) {
    toast({ kind: "error", title: i18n.t("speedPresets.importFailed"), message: String(err) });
  }
}
