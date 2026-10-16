import { useEffect, useState } from "react";
import { loadCore, type Core } from "./core";

/** Liefert vx-core, sobald das WASM-Modul geladen ist (vorher `null`). */
export function useCore(): Core | null {
  const [core, setCore] = useState<Core | null>(null);
  useEffect(() => {
    let alive = true;
    loadCore().then(
      (c) => alive && setCore(c),
      (err: unknown) => console.error("vx-core (WASM) konnte nicht geladen werden", err),
    );
    return () => {
      alive = false;
    };
  }, []);
  return core;
}
