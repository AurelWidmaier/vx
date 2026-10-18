import { describe, expect, it } from "vitest";
import { activeProfile, defaultConfig } from "./profiles";
import {
  assignChord,
  bindingsOf,
  chordOwner,
  ensureEditable,
  isOverridden,
  matchesQuery,
  removeBinding,
} from "./shortcut-editor";
import type { AppCommand, ShortcutContext } from "./types";

const cmd = (id: string, context: ShortcutContext, ...chords: string[]): AppCommand => ({
  id,
  titleKey: id,
  category: "timeline",
  context,
  defaultBindings: chords.map((chord) => ({ kind: "key", chord })),
  run: () => undefined,
});
const split = cmd("timeline.split", "global", "Mod+B");
const del = cmd("timeline.delete", "timeline", "Delete", "Backspace");
const mediaDel = cmd("media.delete", "mediaPool", "Delete");
const magnet = cmd("timeline.toggleMagnet", "timeline", "P");
const all = [split, del, mediaDel, magnet];
const chords = (c: ReturnType<typeof defaultConfig>, command: AppCommand) =>
  bindingsOf(c, command).map((b) => b.chord);

describe("shortcut editor", () => {
  it("copies the read-only standard profile on the first change", () => {
    const c = ensureEditable(defaultConfig(), "Eigenes Profil");
    expect(activeProfile(c)).toMatchObject({ name: "Eigenes Profil", basedOn: "standard" });
    expect(ensureEditable(c, "x")).toBe(c);
  });

  it("finds owners only in overlapping contexts", () => {
    const c = defaultConfig();
    expect(chordOwner(c, all, magnet, "Delete")?.id).toBe("timeline.delete");
    expect(chordOwner(c, all, mediaDel, "P")).toBeNull(); // Medienpool ≠ Timeline
    expect(chordOwner(c, all, magnet, "mod+b")?.id).toBe("timeline.split"); // global gilt überall
  });

  it("replaces, appends and removes keys; back to default removes the override", () => {
    let c = ensureEditable(defaultConfig(), "Meins");
    c = assignChord(c, all, split, "Mod+K", { replace: 0 });
    expect(chords(c, split)).toEqual(["Mod+K"]);
    c = assignChord(c, all, split, "Mod+J");
    expect(chords(c, split)).toEqual(["Mod+K", "Mod+J"]);
    c = assignChord(c, all, split, "Mod+K"); // doppelt → nur einmal
    expect(chords(c, split)).toEqual(["Mod+K", "Mod+J"]);
    c = removeBinding(c, split, 1);
    c = assignChord(c, all, split, "Mod+B", { replace: 0 });
    expect(isOverridden(c, split.id)).toBe(false);
  });

  it("overwrite takes the key away from the other command", () => {
    let c = ensureEditable(defaultConfig(), "Meins");
    c = assignChord(c, all, magnet, "Delete", { replace: 0, mode: "overwrite" });
    expect(chords(c, magnet)).toEqual(["Delete"]);
    expect(chords(c, del)).toEqual(["Backspace"]);
    expect(chords(c, mediaDel)).toEqual(["Delete"]); // anderer Kontext bleibt
  });

  it("swap gives the other command the replaced key", () => {
    let c = ensureEditable(defaultConfig(), "Meins");
    c = assignChord(c, all, magnet, "Delete", { replace: 0, mode: "swap" });
    expect(chords(c, magnet)).toEqual(["Delete"]);
    expect(chords(c, del)).toEqual(["P", "Backspace"]);
  });

  it("searches titles and key texts", () => {
    expect(matchesQuery("", "Teilen", [])).toBe(true);
    expect(matchesQuery("teil", "Teilen", [])).toBe(true);
    expect(matchesQuery("strg+b", "Teilen", ["Strg+B"])).toBe(true);
    expect(matchesQuery("zoom", "Teilen", ["Strg+B"])).toBe(false);
  });
});
