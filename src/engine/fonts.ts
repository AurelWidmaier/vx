import { create } from "zustand";
import { fontsIpc } from "../ipc/fonts";
import { coreIfLoaded, loadCore } from "./core";

/** Eine Schrift, die Text-Clips benutzen können. */
export interface FontFamily {
  /** Kennung (Fontsource-ID), steht im Projekt. */
  id: string;
  /** Angezeigter Name. */
  family: string;
  weights: number[];
  italic: boolean;
  category: string;
  license: string;
}

/** Mitgeliefert (crates/vx-text/fonts): immer da, auch offline. */
const INTER: FontFamily = {
  id: "inter",
  family: "Inter",
  weights: [100, 200, 300, 400, 500, 600, 700, 800, 900],
  italic: true,
  category: "sans-serif",
  license: "OFL-1.1",
};

interface FontState {
  families: FontFamily[];
  catalog: "idle" | "loading" | "ready" | "error";
  /** Erhöht sich, sobald ein Schnitt geladen ist (Vorschau rastert Texte dann neu). */
  loaded: number;
}

export const useFonts = create<FontState>()(() => ({
  families: [INTER],
  catalog: "idle",
  loaded: 0,
}));

const hasTauri = () => "__TAURI_INTERNALS__" in window;

/** Schriftliste laden (einmal; Rust hält eine Kopie, offline gilt die letzte). */
export function loadFontCatalog(): void {
  if (useFonts.getState().catalog !== "idle" || !hasTauri()) return;
  useFonts.setState({ catalog: "loading" });
  fontsIpc
    .catalog()
    .then((list) => {
      const families = list.map((f): FontFamily => ({
        id: f.id,
        family: f.family,
        weights: f.weights,
        italic: f.styles.includes("italic"),
        category: f.category,
        license: f.license,
      }));
      families.sort((a, b) => a.family.localeCompare(b.family));
      useFonts.setState({ families, catalog: "ready" });
    })
    .catch((err: unknown) => {
      console.warn("Schriftliste nicht verfügbar", err);
      useFonts.setState({ catalog: "error" });
    });
}

/** Inter 400/700 aufrecht ist im Kern eingebaut – dafür nichts laden. */
const builtIn = (id: string, weight: number, italic: boolean) =>
  id === "inter" && !italic && (weight === 400 || weight === 700);

const variants = new Map<string, Promise<void>>();

/**
 * Schnitt für die Vorschau bereitstellen: Dateien in Rust laden/holen und im WASM-Rasterer
 * registrieren (dieselben Dateien wie der Export). Bis dahin setzt vx-text mit dem nächsten
 * vorhandenen Schnitt bzw. Inter.
 */
export function ensureFontVariant(id: string, weight: number, italic: boolean): Promise<void> {
  if (builtIn(id, weight, italic) || !hasTauri()) return Promise.resolve();
  const key = `${id}:${weight}:${italic ? "i" : "n"}`;
  let p = variants.get(key);
  if (!p) {
    p = (async () => {
      const core = coreIfLoaded() ?? (await loadCore());
      const files = await fontsIpc.ensure(id, weight, italic);
      for (const f of files) core.textAddFont(id, new Uint8Array(await fontsIpc.read(id, f)));
      useFonts.setState((s) => ({ loaded: s.loaded + 1 }));
    })().catch((err: unknown) => {
      console.warn(`Schrift ${key} nicht verfügbar`, err);
    });
    variants.set(key, p);
  }
  return p;
}
