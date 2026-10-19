import { create } from "zustand";
import { lutsIpc, type LutEntry } from "../ipc/luts";

/**
 * LUTs in der Vorschau: Bibliothek (Liste) und geladene Daten je Kennung. Gelesen und geprüft wird
 * nur in Rust (`vx_core::lut`, über `read_lut`); hier liegen die fertigen Zahlen
 * (Aufbau wie `Lut::to_floats`: Art, Größe, Domain min/max, Einträge).
 */

export interface LutData {
  dims: 1 | 3;
  size: number;
  domainMin: [number, number, number];
  domainMax: [number, number, number];
  /** RGB-Einträge hintereinander (3D: Rot am schnellsten). */
  values: Float32Array;
}

interface LutState {
  library: LutEntry[];
  /** Erhöht sich, sobald eine LUT fertig geladen ist (Vorschau zeichnet dann neu). */
  loaded: number;
}

export const useLuts = create<LutState>()(() => ({ library: [], loaded: 0 }));

const data = new Map<string, LutData | null>();
const pending = new Set<string>();

export function decodeLut(floats: Float32Array): LutData {
  return {
    dims: floats[0] < 2 ? 1 : 3,
    size: floats[1],
    domainMin: [floats[2], floats[3], floats[4]],
    domainMax: [floats[5], floats[6], floats[7]],
    values: floats.subarray(8),
  };
}

/** Geladene LUT oder `undefined` (wird dann im Hintergrund geladen) bzw. `null` (fehlt/kaputt). */
export function lutData(id: string): LutData | null | undefined {
  if (data.has(id)) return data.get(id);
  if (!pending.has(id)) {
    pending.add(id);
    lutsIpc
      .read(id)
      .then((buf) => data.set(id, decodeLut(new Float32Array(buf))))
      .catch((err: unknown) => {
        console.warn(`LUT ${id} nicht lesbar`, err);
        data.set(id, null);
      })
      .finally(() => {
        pending.delete(id);
        useLuts.setState((s) => ({ loaded: s.loaded + 1 }));
      });
  }
  return undefined;
}

/** LUT-Daten, notfalls erst laden (`null` = fehlt oder kaputt). */
export function loadLut(id: string): Promise<LutData | null> {
  const ready = lutData(id);
  if (ready !== undefined) return Promise.resolve(ready);
  return new Promise((resolve) => {
    const stop = useLuts.subscribe(() => {
      const d = lutData(id);
      if (d === undefined) return;
      stop();
      resolve(d);
    });
  });
}

/** Für Tests/Golden: LUT-Daten direkt bereitstellen (ohne Tauri). */
export function registerLut(id: string, floats: Float32Array): void {
  data.set(id, decodeLut(floats));
}

export async function refreshLutLibrary(): Promise<void> {
  try {
    useLuts.setState({ library: await lutsIpc.list() });
  } catch (err) {
    console.warn("LUT-Bibliothek nicht lesbar", err);
  }
}
