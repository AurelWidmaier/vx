import { beforeEach, describe, expect, it } from "vitest";
import { CommandRegistry } from "./registry";
import type { AppCommand } from "./types";

describe("command registry", () => {
  let registry: CommandRegistry;
  let runs: string[];
  const make = (id: string, extra: Partial<AppCommand> = {}): AppCommand => ({
    id,
    titleKey: id,
    category: "basic",
    context: "global",
    run: () => void runs.push(id),
    ...extra,
  });

  beforeEach(() => {
    registry = new CommandRegistry();
    runs = [];
  });

  it("registers, lists and executes commands", () => {
    registry.registerAll([make("a"), make("b")]);
    expect(registry.list().map((c) => c.id)).toEqual(["a", "b"]);
    expect(registry.execute("b")).toBe(true);
    expect(runs).toEqual(["b"]);
    expect(registry.version.getState().n).toBe(2);
  });

  it("refuses duplicate ids", () => {
    registry.register(make("a"));
    expect(() => registry.register(make("a"))).toThrow(/bereits registriert/);
  });

  it("does not run disabled or unknown commands", () => {
    registry.register(make("off", { enabled: () => false }));
    expect(registry.execute("off")).toBe(false);
    expect(registry.execute("nope")).toBe(false);
    expect(runs).toEqual([]);
  });

  it("passes the focused area and reports checked state", () => {
    let seen: string | null = "?";
    registry.register(make("t", { run: (ctx) => void (seen = ctx.focus), checked: () => true }));
    registry.execute("t", "timeline");
    expect(seen).toBe("timeline");
    expect(registry.isChecked("t")).toBe(true);
    expect(registry.isChecked("nope")).toBe(false);
  });
});
