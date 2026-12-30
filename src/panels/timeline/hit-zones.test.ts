import type { Clip, Sequence } from "@vx/shared-types";
import { describe, expect, it } from "vitest";
import { hitTracks, type LaneRect } from "../../editor/track-hit";
import { edgeZones } from "./edge-zones";

const clip = (id: string, start: number, duration: number) => ({ id, start, duration }) as Clip;
const px = (f: number) => f;

describe("edgeZones", () => {
  const overlaps = (clips: Clip[], tool: "select" | "trim") => {
    const z = edgeZones(clips, px, tool).sort((a, b) => a.left - b.left);
    return z.slice(1).some((n, i) => n.left < z[i].left + z[i].width - 1e-9);
  };

  it("reaches beyond free edges and offers rolling at cuts", () => {
    const z = edgeZones([clip("a", 100, 100), clip("b", 200, 100)], px, "select");
    expect(z.map((x) => `${x.kind}:${x.clipId}`)).toEqual(
      ["trim-start:a", "trim-end:a", "roll:a", "trim-start:b", "trim-end:b"].sort(
        (a, b) =>
          z.findIndex((x) => `${x.kind}:${x.clipId}` === a) -
          z.findIndex((x) => `${x.kind}:${x.clipId}` === b),
      ),
    );
    expect(z[0]).toMatchObject({ left: 94, width: 16 });
    expect(z.find((x) => x.kind === "roll")).toMatchObject({ left: 197, width: 6 });
  });

  it("never overlaps, even with tiny clips and small gaps", () => {
    for (const tool of ["select", "trim"] as const) {
      expect(overlaps([clip("a", 0, 6), clip("b", 6, 4), clip("c", 13, 9)], tool)).toBe(false);
      expect(overlaps([clip("a", 3, 300), clip("b", 303, 40), clip("c", 345, 2)], tool)).toBe(
        false,
      );
    }
  });

  it("has no zones for the blade, hand and zoom tools", () => {
    expect(edgeZones([clip("a", 0, 100)], px, "blade")).toEqual([]);
    expect(edgeZones([clip("a", 0, 100)], px, "hand")).toEqual([]);
  });
});

describe("hitTracks", () => {
  const seq = {
    tracks: [
      { id: "main", kind: "video", clips: [] },
      { id: "v2", kind: "video", clips: [] },
      { id: "a1", kind: "audio", clips: [] },
    ],
  } as unknown as Sequence;
  // gezeichnet: v2 oben, dann die Hauptspur, dann Ton
  const lanes: LaneRect[] = [
    { id: "v2", kind: "video", top: 100, bottom: 160 },
    { id: "main", kind: "video", top: 164, bottom: 240 },
    { id: "a1", kind: "audio", top: 244, bottom: 286 },
  ];
  const hit = (y: number, kind: "video" | "audio" = "video") => hitTracks(y, kind, lanes, seq);

  it("hits tracks in the middle and inserts at their edges", () => {
    expect(hit(130)?.trackId).toBe("v2");
    expect(hit(200)?.trackId).toBe("main");
    expect(hit(102)?.newTrackAt).toBe(2);
    expect(hit(50)?.newTrackAt).toBe(2);
    expect(hit(158)?.newTrackAt).toBe(1);
    expect(hit(166)?.newTrackAt).toBe(1);
    // unter der Hauptspur entsteht keine Videospur
    expect(hit(239)?.trackId).toBe("main");
  });

  it("keeps video and audio apart", () => {
    expect(hit(265)).toBeNull();
    expect(hit(130, "audio")).toBeNull();
    expect(hit(265, "audio")?.trackId).toBe("a1");
    expect(hit(400, "audio")?.newTrackAt).toBe(3);
  });
});
