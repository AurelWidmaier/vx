import { describe, expect, it } from "vitest";
import {
  BlockedChordError,
  STANDARD_PROFILE_ID,
  activeProfile,
  defaultConfig,
  deleteProfile,
  duplicateProfile,
  exportProfile,
  importProfile,
  parseConfig,
  profileConflicts,
  renameProfile,
  resetAll,
  resetCommand,
  setBindings,
} from "./profiles";
import type { AppCommand } from "./types";

const cmd = (id: string, ...chords: string[]): AppCommand => ({
  id,
  titleKey: id,
  category: "timeline",
  context: "global",
  defaultBindings: chords.map((chord) => ({ kind: "key", chord })),
  run: () => undefined,
});
const split = cmd("timeline.split", "Mod+B");
const save = cmd("file.save", "Mod+S");

describe("shortcut profiles", () => {
  it("reads missing, broken or newer files as the standard profile", () => {
    for (const json of [null, "", "{nope", '{"schemaVersion":99,"profiles":[]}', "[]"]) {
      const c = parseConfig(json);
      expect(c.activeProfile).toBe(STANDARD_PROFILE_ID);
      expect(c.profiles.map((p) => p.id)).toEqual([STANDARD_PROFILE_ID]);
    }
  });

  it("keeps own profiles, drops junk, never lets a file change the built-in profile", () => {
    const c = parseConfig(
      JSON.stringify({
        schemaVersion: 1,
        activeProfile: "p1",
        profiles: [
          { id: "standard", name: "Hacked", overrides: { "file.save": [] } },
          {
            id: "p1",
            name: "Meins",
            overrides: {
              "timeline.split": [
                { kind: "key", chord: "mod+k" },
                { kind: "x", chord: "Q" },
              ],
            },
          },
          { name: "ohne id" },
        ],
      }),
    );
    expect(c.profiles.map((p) => p.id)).toEqual(["standard", "p1"]);
    expect(c.profiles[0]).toMatchObject({ name: "Standard", builtIn: true, overrides: {} });
    expect(activeProfile(c).overrides["timeline.split"]).toEqual([{ kind: "key", chord: "Mod+K" }]);
  });

  it("duplicates (active), renames uniquely and deletes back to standard", () => {
    let c = duplicateProfile(defaultConfig(), STANDARD_PROFILE_ID, "Eigenes Profil");
    const id = c.activeProfile;
    expect(id).not.toBe(STANDARD_PROFILE_ID);
    c = duplicateProfile(c, id, "Eigenes Profil");
    expect(c.profiles.map((p) => p.name)).toEqual([
      "Standard",
      "Eigenes Profil",
      "Eigenes Profil 2",
    ]);
    c = renameProfile(c, id, "  Schnitt  ");
    expect(c.profiles.find((p) => p.id === id)?.name).toBe("Schnitt");
    c = deleteProfile(c, c.activeProfile);
    expect(c.activeProfile).toBe(STANDARD_PROFILE_ID);
    expect(deleteProfile(c, STANDARD_PROFILE_ID)).toBe(c); // eingebaut: nicht löschbar
  });

  it("stores only differences from the standard and refuses system chords", () => {
    let c = duplicateProfile(defaultConfig(), STANDARD_PROFILE_ID, "Meins");
    const id = c.activeProfile;
    c = setBindings(c, id, split, [{ kind: "key", chord: "mod+k" }]);
    expect(activeProfile(c).overrides).toEqual({
      "timeline.split": [{ kind: "key", chord: "Mod+K" }],
    });
    c = setBindings(c, id, split, [{ kind: "key", chord: "Mod+B" }]); // wieder Standard
    expect(activeProfile(c).overrides).toEqual({});
    c = setBindings(c, id, save, []); // bewusst ohne Taste
    expect(activeProfile(c).overrides).toEqual({ "file.save": [] });
    c = resetCommand(c, id, "file.save");
    expect(activeProfile(c).overrides).toEqual({});
    expect(() => setBindings(c, id, split, [{ kind: "key", chord: "Alt+F4" }])).toThrow(
      BlockedChordError,
    );
    // eingebautes Profil bleibt unverändert
    expect(
      setBindings(defaultConfig(), STANDARD_PROFILE_ID, split, [{ kind: "key", chord: "Q" }]),
    ).toEqual(defaultConfig());
  });

  it("exports and imports a profile as a new, uniquely named profile", () => {
    let c = duplicateProfile(defaultConfig(), STANDARD_PROFILE_ID, "Meins");
    c = setBindings(c, c.activeProfile, split, [{ kind: "key", chord: "Mod+K" }]);
    const file = exportProfile(activeProfile(c));
    expect(file).not.toContain('"id"');
    const imported = importProfile(c, file);
    if (!imported) throw new Error("Import fehlgeschlagen");
    const p = activeProfile(imported);
    expect(p.name).toBe("Meins 2");
    expect(p.overrides["timeline.split"]).toEqual([{ kind: "key", chord: "Mod+K" }]);
    expect(importProfile(c, "kaputt")).toBeNull();
    expect(importProfile(c, '{"schemaVersion":99,"profile":{"name":"x"}}')).toBeNull();
  });

  it("reports conflicts after an update (new default key already used by the profile)", () => {
    let c = duplicateProfile(defaultConfig(), STANDARD_PROFILE_ID, "Meins");
    c = setBindings(c, c.activeProfile, split, [{ kind: "key", chord: "Mod+E" }]);
    const exportCmd = cmd("file.export", "Mod+E"); // kam mit dem Update dazu
    expect(profileConflicts(c, [split, save, exportCmd]).map((x) => x.chord)).toEqual(["Mod+E"]);
    c = resetAll(c, c.activeProfile);
    expect(profileConflicts(c, [split, save, exportCmd])).toEqual([]);
  });
});
