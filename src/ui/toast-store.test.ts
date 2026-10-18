import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isToastMuted, muteToast, toast, useToasts } from "./toast-store";

/** Minimaler Ersatz für den Browser-Speicher (Vitest läuft ohne DOM). */
function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (k) => data.get(k) ?? null,
    key: (i) => [...data.keys()][i] ?? null,
    removeItem: (k) => void data.delete(k),
    setItem: (k, v) => void data.set(k, String(v)),
  };
}

describe("toasts", () => {
  beforeEach(() => {
    Object.assign(globalThis, { localStorage: memoryStorage() });
    useToasts.setState({ items: [] });
  });
  afterEach(() => {
    Reflect.deleteProperty(globalThis, "localStorage");
  });

  it("keeps at most four toasts", () => {
    for (let i = 0; i < 6; i++) toast({ kind: "info", title: `t${i}` });
    expect(useToasts.getState().items.map((t) => t.title)).toEqual(["t2", "t3", "t4", "t5"]);
  });

  it("'don't remind me again' hides the hint now and in the future", () => {
    expect(toast({ kind: "info", title: "Proxy", remindKey: "proxy" })).not.toBeNull();
    toast({ kind: "info", title: "Anderes" });
    muteToast("proxy");
    expect(isToastMuted("proxy")).toBe(true);
    expect(useToasts.getState().items.map((t) => t.title)).toEqual(["Anderes"]);
    expect(toast({ kind: "info", title: "Proxy", remindKey: "proxy" })).toBeNull();
  });

  it("replaces an open hint with the same key instead of stacking it", () => {
    toast({ kind: "info", title: "a", remindKey: "k" });
    toast({ kind: "info", title: "b", remindKey: "k" });
    expect(useToasts.getState().items.map((t) => t.title)).toEqual(["b"]);
  });

  it("works without storage (private window): nothing is muted", () => {
    Reflect.deleteProperty(globalThis, "localStorage");
    expect(isToastMuted("proxy")).toBe(false);
    muteToast("proxy"); // wirft nicht
  });
});
