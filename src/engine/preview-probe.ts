import type { ProbeRequest, ProbeResult } from "./compositor";

/**
 * Zugang zur laufenden Vorschau für Messungen (Pipetten, Auto) außerhalb des Players. Der Player
 * meldet seine Engine an; ohne Player (oder ohne Antwort) liefert eine Messung `null`.
 */
interface Probeable {
  probe(req: ProbeRequest): Promise<ProbeResult | null>;
}

let active: Probeable | null = null;

export function setActivePreview(engine: Probeable | null): void {
  active = engine;
}

/** Misst das Bild einer Ebene vor einer Effekt-Instanz (siehe `ProbeRequest`). */
export function probeLayer(req: ProbeRequest, timeoutMs = 2000): Promise<ProbeResult | null> {
  if (!active) return Promise.resolve(null);
  return Promise.race([
    active.probe(req),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs)),
  ]);
}

/** Mittelwert (RGB, linear) einer Messung. */
export function averageRgb(result: ProbeResult): [number, number, number] {
  const n = result.width * result.height;
  const sum: [number, number, number] = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 3; k++) sum[k] += result.data[i * 4 + k];
  }
  return [sum[0] / n, sum[1] / n, sum[2] / n];
}
