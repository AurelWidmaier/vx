import { describe, expect, it } from "vitest";
import {
  chordFromEvent,
  contextsOverlap,
  findCommand,
  findConflicts,
  normalizeChord,
  resolveBindings,
  type KeyLike,
} from "./keymap";
import type { AppCommand } from "./types";

const key = (k: string, mods: Partial<KeyLike> = {}): KeyLike => ({
  key: k,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...mods,
});

const cmd = (id: string, context: AppCommand["context"], ...chords: string[]): AppCommand => ({
  id,
  titleKey: id,
  category: "timeline",
  context,
  defaultBindings: chords.map((chord) => ({ kind: "key", chord })),
  run: () => undefined,
});

describe("keymap: chords", () => {
  it("normalizes spelling and modifier order", () => {
    expect(normalizeChord("shift+mod+b")).toBe("Mod+Shift+B");
    expect(normalizeChord("Alt+arrowleft")).toBe("Alt+ArrowLeft");
    expect(normalizeChord("Mod++")).toBe("Mod++");
    expect(normalizeChord(" ")).toBe("Space");
    expect(normalizeChord("f5")).toBe("F5");
  });

  it("builds chords from keyboard events (Windows)", () => {
    expect(chordFromEvent(key("b", { ctrlKey: true }), "windows")).toBe("Mod+B");
    expect(chordFromEvent(key("B", { ctrlKey: true, shiftKey: true }), "windows")).toBe(
      "Mod+Shift+B",
    );
    expect(chordFromEvent(key(" "), "windows")).toBe("Space");
    expect(chordFromEvent(key("ArrowLeft", { shiftKey: true }), "windows")).toBe("Shift+ArrowLeft");
    expect(chordFromEvent(key("Delete"), "windows")).toBe("Delete");
    expect(chordFromEvent(key("Control", { ctrlKey: true }), "windows")).toBeNull();
  });

  it("does not ask for Shift on characters that need it, and ignores AltGr", () => {
    // QWERTZ: „+“ ist eine eigene Taste, auf QWERTY braucht es Umschalt – beides „Mod++“.
    expect(chordFromEvent(key("+", { ctrlKey: true, shiftKey: true }), "windows")).toBe("Mod++");
    expect(chordFromEvent(key("~", { shiftKey: true }), "windows")).toBe("~");
    // AltGr+Q = „@“ auf QWERTZ (Windows meldet Strg+Alt) → nur „@“.
    expect(chordFromEvent(key("@", { ctrlKey: true, altKey: true }), "windows")).toBe("@");
    // Echte Strg+Alt-Kombination mit Buchstabe bleibt erhalten.
    expect(chordFromEvent(key("s", { ctrlKey: true, altKey: true }), "windows")).toBe("Mod+Alt+S");
  });

  it("maps Cmd to Mod and keeps Control separate on macOS", () => {
    expect(chordFromEvent(key("b", { metaKey: true }), "mac")).toBe("Mod+B");
    expect(chordFromEvent(key("b", { ctrlKey: true }), "mac")).toBe("Ctrl+B");
  });
});

describe("keymap: bindings and conflicts", () => {
  const commands = [
    cmd("file.save", "global", "Mod+S"),
    cmd("timeline.split", "timeline", "Mod+B"),
    cmd("player.fullscreen", "player", "Mod+B"),
    cmd("timeline.delete", "timeline", "Delete", "Backspace"),
    cmd("media.delete", "mediaPool", "Delete"),
  ];

  it("applies profile overrides (full replacement, [] = unbound)", () => {
    const b = resolveBindings(commands, {
      "timeline.split": [{ kind: "key", chord: "mod+k" }],
      "file.save": [],
    });
    expect(b.filter((x) => x.commandId === "timeline.split").map((x) => x.binding.chord)).toEqual([
      "Mod+K",
    ]);
    expect(b.some((x) => x.commandId === "file.save")).toBe(false);
  });

  it("prefers the focused context, then global; other contexts never fire", () => {
    const b = resolveBindings(commands);
    expect(findCommand("Delete", "timeline", b)).toBe("timeline.delete");
    expect(findCommand("Delete", "mediaPool", b)).toBe("media.delete");
    expect(findCommand("Delete", "inspector", b)).toBeNull();
    expect(findCommand("Mod+S", "player", b)).toBe("file.save");
    expect(findCommand("Mod+B", "player", b)).toBe("player.fullscreen");
  });

  it("reports conflicts per context; global clashes with everything", () => {
    expect(contextsOverlap("global", "timeline")).toBe(true);
    expect(contextsOverlap("timeline", "player")).toBe(false);
    const ok = findConflicts(resolveBindings(commands));
    expect(ok).toEqual([]); // gleiche Taste in getrennten Kontexten ist erlaubt
    const clash = findConflicts(
      resolveBindings([...commands, cmd("file.export", "global", "Mod+B")]),
    );
    expect(clash.map((c) => c.commands.sort().join(" / "))).toEqual(
      ["file.export / timeline.split", "file.export / player.fullscreen"].map((s) =>
        s.split(" / ").sort().join(" / "),
      ),
    );
  });
});
