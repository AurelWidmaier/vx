import { describe, expect, it } from "vitest";
import de from "../locales/de.json";
import en from "../locales/en.json";
import { BUILTIN_COMMANDS, DEV_COMMANDS } from "./builtin";
import { findConflicts, normalizeChord, resolveBindings } from "./keymap";

const lookup = (tree: unknown, key: string): unknown =>
  key
    .split(".")
    .reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], tree);

describe("built-in commands", () => {
  const all = [...BUILTIN_COMMANDS, ...DEV_COMMANDS];

  it("have unique, stable ids", () => {
    const ids = all.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("have no shortcut conflicts in the standard profile", () => {
    expect(findConflicts(resolveBindings(all))).toEqual([]);
  });

  it("write their default chords in normalised form", () => {
    for (const c of all) {
      for (const b of c.defaultBindings ?? []) expect(normalizeChord(b.chord), c.id).toBe(b.chord);
    }
  });

  it("have a title in German and English", () => {
    for (const c of all) {
      expect(typeof lookup(de, c.titleKey), `de ${c.titleKey}`).toBe("string");
      expect(typeof lookup(en, c.titleKey), `en ${c.titleKey}`).toBe("string");
    }
  });

  it("keep the agreed keys (plan 6.5)", () => {
    const keys = Object.fromEntries(
      resolveBindings(all).map((b) => [b.binding.chord + "@" + b.context, b.commandId]),
    );
    expect(keys["Mod+Alt+S@global"]).toBe("file.saveAs");
    expect(keys["Mod+Shift+S@global"]).toBe("timeline.extractAudio");
    expect(keys["Mod+B@global"]).toBe("timeline.split");
    expect(keys["Delete@timeline"]).toBe("timeline.delete");
    expect(keys["Delete@mediaPool"]).toBe("media.delete");
  });
});
