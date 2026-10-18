import init, * as wasm from "./core-wasm/vx_core_wasm";

export type Core = typeof wasm;

let loading: Promise<Core> | null = null;

/**
 * Lädt vx-core (WASM) genau einmal. Alle Zeit- und Modellrechnungen der Vorschau laufen hierüber,
 * damit sie exakt dem nativen Export entsprechen.
 */
export function loadCore(): Promise<Core> {
  loading ??= init().then(() => (loaded = wasm));
  return loading;
}

let loaded: Core | null = null;

/** Der Kern, falls schon geladen (Startup lädt ihn sofort) – für synchrone Aktionen aus Befehlen. */
export function coreIfLoaded(): Core | null {
  return loaded;
}
