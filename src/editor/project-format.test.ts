import type { Clip, ProjectFile } from "@vx/shared-types";
import { describe, expect, it } from "vitest";
import example from "../../crates/vx-core/fixtures/example-project.json";

// Dieselbe Beispieldatei, die Rust im Roundtrip-Test liest. JSON-Importe verlieren in TS die
// Literaltypen ("video" → string), daher der Cast; die Typtreue garantiert ts-rs (Typen aus Rust)
// zusammen mit dem Rust-Roundtrip. Hier prüfen wir, dass die Felder in TS so heißen wie erwartet.
const project = example as unknown as ProjectFile;

describe("project format (shared with vx-core)", () => {
  it("exposes the root sequence with typed tracks and clips", () => {
    const seq = project.sequences[project.rootSequenceId];
    expect(seq.format.frameRate).toEqual({ num: 30, den: 1 });
    expect(seq.tracks.map((t) => t.kind)).toEqual(["video", "audio"]);

    const clip: Clip = seq.tracks[0].clips[0];
    expect(clip.type).toBe("media");
    if (clip.type === "media") {
      expect(clip.sourceIn).toBe(1_411_200_000); // 2 s in Flicks
      expect(clip.timeMap).toEqual({ kind: "constant", speed: 1 });
      expect(clip.effects.map((e) => e.effectId)).toEqual(["core.transform", "core.opacity"]);
    }
  });
});
