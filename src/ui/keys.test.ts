import { describe, expect, it } from "vitest";
import { chordLabels, formatChord, splitChord } from "./keys";

describe("key chords", () => {
  it("splits chords including a literal plus", () => {
    expect(splitChord("Mod+Shift+B")).toEqual(["Mod", "Shift", "B"]);
    expect(splitChord("Mod++")).toEqual(["Mod", "+"]);
    expect(splitChord("+")).toEqual(["+"]);
    expect(splitChord("Alt+Shift+-")).toEqual(["Alt", "Shift", "-"]);
  });

  it("orders modifiers and translates per platform and language", () => {
    expect(chordLabels("Shift+Mod+B", "de", "windows")).toEqual(["Strg", "Umschalt", "B"]);
    expect(formatChord("Mod+Shift+B", "en", "windows")).toBe("Ctrl+Shift+B");
    expect(formatChord("Mod+Shift+B", "de", "mac")).toBe("⌘+⇧+B");
    expect(formatChord("Shift+ArrowLeft", "de", "windows")).toBe("Umschalt+←");
    expect(formatChord("Space", "de", "windows")).toBe("Leertaste");
    expect(formatChord("Mod+Wheel", "de", "windows")).toBe("Strg+Mausrad");
  });
});
