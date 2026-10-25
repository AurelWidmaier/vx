import type { MediaAsset, ProjectFile, Sequence } from "@vx/shared-types";
import { describe, expect, it } from "vitest";
import { emptyHistory, execute } from "../history";
import { createNewProject } from "../new-project";
import { FLICKS_PER_SECOND as SEC } from "../time";
import { importMedia } from "./media";
import {
  IMAGE_DEFAULT_DURATION,
  copyClips,
  insertMediaClip,
  pasteClips,
  sequenceDuration,
  insertAdjustmentClip,
  insertAdjustmentBelow,
  isAdjustmentClip,
} from "./timeline";

function asset(id: string, seconds: number, kind: MediaAsset["kind"] = "video", audio = true) {
  const m: MediaAsset = {
    id,
    kind,
    name: id,
    path: `C:/${id}`,
    fingerprint: { size: 1, mtime: "", partialHash: id },
    info: {
      duration: kind === "image" ? 0 : seconds * SEC,
      ...(kind !== "audio"
        ? {
            video: {
              width: 1920,
              height: 1080,
              rotation: 0,
              frameRate: { num: 30, den: 1 },
              vfr: false,
              codec: "h264",
              bitDepth: 8,
              color: { primaries: "bt709", transfer: "bt709", matrix: "bt709", range: "limited" },
            },
          }
        : {}),
      ...(audio && kind !== "image"
        ? { audio: { sampleRate: 48000, channels: 2, codec: "aac" } }
        : {}),
    },
  };
  return m;
}

function setup(...assets: MediaAsset[]) {
  const r = execute(createNewProject("T"), emptyHistory(), importMedia(assets));
  if (!r) throw new Error("import");
  return r.project;
}

function insert(
  project: ProjectFile,
  mediaId: string,
  at: number,
  trackId: string | null = null,
  magnetic = true,
) {
  const r = execute(
    project,
    emptyHistory(),
    insertMediaClip({ sequenceId: project.rootSequenceId, mediaId, trackId, at, magnetic }),
  );
  if (!r) throw new Error("insert hat nichts geändert");
  return r.project;
}

const seq = (p: ProjectFile): Sequence => p.sequences[p.rootSequenceId];
/** Kompakte Sicht: pro Spur "name:startSek-endeSek". */
const layout = (p: ProjectFile) =>
  seq(p).tracks.map(
    (t) =>
      `${t.name}|` +
      t.clips
        .map(
          (c) =>
            `${p.media[c.type === "media" ? c.mediaId : ""]?.name}:${c.start / SEC}-${(c.start + c.duration) / SEC}`,
        )
        .join(","),
  );

describe("insertMediaClip", () => {
  it("inserts a source range with given ids, clamped to the file end", () => {
    const p0 = setup(asset("a", 10));
    const run = (extra: Partial<Parameters<typeof insertMediaClip>[0]>) => {
      const r = execute(
        p0,
        emptyHistory(),
        insertMediaClip({
          sequenceId: p0.rootSequenceId,
          mediaId: "a",
          trackId: null,
          at: 0,
          magnetic: true,
          ...extra,
        }),
      );
      if (!r) throw new Error("insert");
      return r.project;
    };
    const p = run({ sourceIn: 2 * SEC, duration: 3 * SEC, ids: { video: "v1", audio: "a1" } });
    const v = seq(p).tracks[0].clips[0];
    expect(v.id).toBe("v1");
    expect(v.type === "media" && v.sourceIn).toBe(2 * SEC);
    expect(v.duration).toBe(3 * SEC);
    expect(seq(p).tracks[1].clips[0].id).toBe("a1");
    // Länger als die restliche Quelle → bis zum Dateiende.
    expect(seq(run({ sourceIn: 8 * SEC, duration: 5 * SEC })).tracks[0].clips[0].duration).toBe(
      2 * SEC,
    );
  });

  it("puts an overlay on a new video track with newTrack", () => {
    let p = setup(asset("a", 4), asset("b", 2, "video", false));
    p = insert(p, "a", 0);
    const r = execute(
      p,
      emptyHistory(),
      insertMediaClip({
        sequenceId: p.rootSequenceId,
        mediaId: "b",
        trackId: null,
        at: SEC,
        magnetic: true,
        newTrack: true,
      }),
    );
    if (!r) throw new Error("insert");
    expect(layout(r.project)).toEqual(["Video 1|a:0-4", "Video 2|b:1-3", "Audio 1|a:0-4"]);
  });

  it("puts video on the main track and linked audio on the audio track", () => {
    let p = setup(asset("a", 4));
    p = insert(p, "a", 0);
    expect(layout(p)).toEqual(["Video 1|a:0-4", "Audio 1|a:0-4"]);
    const [v, a] = [seq(p).tracks[0].clips[0], seq(p).tracks[1].clips[0]];
    expect(v.linkGroup).toBeDefined();
    expect(v.linkGroup).toBe(a.linkGroup);
    expect(v.effects.map((e) => e.effectId)).toEqual(["core.transform", "core.opacity"]);
    expect(a.effects.map((e) => e.effectId)).toEqual(["core.volume"]);
  });

  it("appends at the end and inserts at the nearest boundary with ripple on the main track", () => {
    let p = setup(asset("a", 4), asset("b", 2), asset("c", 3));
    p = insert(p, "a", 0);
    p = insert(p, "b", Infinity); // ans Ende
    expect(layout(p)[0]).toBe("Video 1|a:0-4,b:4-6");
    // Bei 1 s fallen gelassen → nächste Grenze ist 0 → c vorn, Rest rückt nach (auch Audio).
    p = insert(p, "c", 1 * SEC);
    expect(layout(p)).toEqual(["Video 1|c:0-3,a:3-7,b:7-9", "Audio 1|c:0-3,a:3-7,b:7-9"]);
  });

  it("places clips freely on overlay tracks and creates new tracks when occupied", () => {
    let p = setup(asset("a", 4), asset("b", 2, "video", false), asset("c", 2, "video", false));
    p = insert(p, "a", 0);
    // Ohne Magnet auf Hauptspur belegt → neue Videospur über der Hauptspur.
    p = insert(p, "b", 1 * SEC, null, false);
    expect(layout(p)).toEqual(["Video 1|a:0-4", "Video 2|b:1-3", "Audio 1|a:0-4"]);
    const overlay = seq(p).tracks[1].id;
    p = insert(p, "c", 2 * SEC, overlay); // überlappt b → noch eine Spur
    expect(layout(p).map((l) => l.split("|")[0])).toEqual([
      "Video 1",
      "Video 2",
      "Video 3",
      "Audio 1",
    ]);
  });

  it("puts audio-only media on a free audio track at the drop position", () => {
    let p = setup(asset("a", 4), asset("music", 10, "audio"));
    p = insert(p, "a", 0);
    p = insert(p, "music", 2.5 * SEC);
    // Audio 1 ist bei 2,5 s belegt → neue Audiospur; Position auf Frames gerastet.
    expect(layout(p)).toEqual(["Video 1|a:0-4", "Audio 1|a:0-4", "Audio 2|music:2.5-12.5"]);
  });

  it("gives images a default duration and no audio", () => {
    let p = setup(asset("img", 0, "image"));
    p = insert(p, "img", 0);
    expect(seq(p).tracks[0].clips[0].duration).toBe(IMAGE_DEFAULT_DURATION);
    expect(seq(p).tracks[1].clips).toHaveLength(0);
    expect(sequenceDuration(seq(p))).toBe(IMAGE_DEFAULT_DURATION);
  });

  it("cuts clip length to whole frames so it never exceeds the source", () => {
    const odd = asset("odd", 0);
    odd.info.duration = 2 * SEC + 1000; // knapp über 2 s
    let p = setup(odd);
    p = insert(p, "odd", 0);
    expect(seq(p).tracks[0].clips[0].duration).toBe(2 * SEC);
  });
});

describe("copy and paste", () => {
  const ids = (p: ProjectFile) => seq(p).tracks.flatMap((t) => t.clips.map((c) => c.id));
  const paste = (p: ProjectFile, ids: string[], at: number, magnetic = true) => {
    const content = copyClips(seq(p), p.media, ids);
    if (!content) throw new Error("nichts kopiert");
    const { command, clipIds } = pasteClips({
      sequenceId: p.rootSequenceId,
      content,
      at,
      magnetic,
    });
    const r = execute(p, emptyHistory(), command);
    if (!r) throw new Error("paste hat nichts geändert");
    return { p: r.project, clipIds };
  };

  it("pastes a main-track clip at the nearest boundary; later clips and embedded audio follow", () => {
    let p = setup(asset("a", 4), asset("b", 2));
    p = insert(p, "a", Infinity);
    p = insert(p, "b", Infinity);
    const a = seq(p).tracks[0].clips[0];
    const aAudio = seq(p).tracks[1].clips[0];
    const r = paste(p, [a.id, aAudio.id], 4.2 * SEC);
    expect(layout(r.p)).toEqual(["Video 1|a:0-4,a:4-8,b:8-10", "Audio 1|a:0-4,a:4-8,b:8-10"]);
    // alles neu: IDs eindeutig, Kopie hat eigene Verknüpfung, eingebetteter Ton bleibt eingebettet
    expect(new Set(ids(r.p)).size).toBe(ids(r.p).length);
    const copy = seq(r.p)
      .tracks.flatMap((t) => t.clips)
      .filter((c) => r.clipIds.includes(c.id));
    expect(copy.length).toBe(2);
    expect(copy[0].linkGroup).toBe(copy[1].linkGroup);
    expect(copy[0].linkGroup).not.toBe(a.linkGroup);
    expect(copy.some((c) => c.type === "media" && c.embedded)).toBe(true);
  });

  it("without the magnet pastes at the playhead on a free or new track", () => {
    let p = setup(asset("a", 4));
    p = insert(p, "a", Infinity);
    const a = seq(p).tracks[0].clips[0];
    const audio = seq(p).tracks[1].clips[0];
    const r = paste(p, [a.id, audio.id], 2 * SEC, false);
    expect(layout(r.p)).toEqual([
      "Video 1|a:0-4",
      "Video 2|a:2-6",
      "Audio 1|a:0-4",
      "Audio 2|a:2-6",
    ]);
  });

  it("brings missing media along (paste into another project)", () => {
    let p = setup(asset("a", 4));
    p = insert(p, "a", Infinity);
    const content = copyClips(seq(p), p.media, ids(p));
    if (!content) throw new Error("nichts kopiert");
    const other = createNewProject("Anderes");
    const { command } = pasteClips({
      sequenceId: other.rootSequenceId,
      content,
      at: 0,
      magnetic: true,
    });
    const r = execute(other, emptyHistory(), command);
    expect(Object.keys(r?.project.media ?? {})).toEqual(["a"]);
    expect(r && layout(r.project)).toEqual(["Video 1|a:0-4", "Audio 1|a:0-4"]);
  });
});

describe("adjustment clip", () => {
  it("goes above the main track on a new track, then reuses the top track when free", () => {
    const run = (p: ProjectFile, c: Parameters<typeof execute>[2]) => {
      const next = execute(p, emptyHistory(), c);
      if (!next) throw new Error("nichts geändert");
      return next.project;
    };
    let p = createNewProject("T");
    const sid = p.rootSequenceId;
    p = run(p, insertAdjustmentClip(sid, 0, 5 * SEC, "adj1"));
    const tracks = p.sequences[sid].tracks.filter((t) => t.kind === "video");
    expect(tracks).toHaveLength(2); // Hauptspur + neue Spur darüber
    const top = tracks[1].clips[0];
    expect(top).toMatchObject({ id: "adj1", type: "generator", generatorId: "core.adjustment" });
    expect(isAdjustmentClip(top)).toBe(true);
    // später frei auf derselben Spur → keine weitere Spur
    p = run(p, insertAdjustmentClip(sid, 10 * SEC, 5 * SEC, "adj2"));
    expect(p.sequences[sid].tracks.filter((t) => t.kind === "video")).toHaveLength(2);
    // überlappend → neue Spur darüber
    p = run(p, insertAdjustmentClip(sid, 2 * SEC, 5 * SEC, "adj3"));
    expect(p.sequences[sid].tracks.filter((t) => t.kind === "video")).toHaveLength(3);
  });

  it("puts a background adjustment clip below the given track, not on top", () => {
    const run = (p: ProjectFile, c: Parameters<typeof execute>[2]) => {
      const next = execute(p, emptyHistory(), c);
      if (!next) throw new Error("nichts geändert");
      return next.project;
    };
    let p = createNewProject("T");
    const sid = p.rootSequenceId;
    p = run(p, insertAdjustmentClip(sid, 0, 5 * SEC, "card"));
    const cardTrack = p.sequences[sid].tracks.filter((t) => t.kind === "video")[1].id;
    p = run(p, insertAdjustmentBelow(sid, cardTrack, 0, 5 * SEC, "bg", []));
    const ids = () =>
      p.sequences[sid].tracks
        .filter((t) => t.kind === "video")
        .map((t) => t.clips.map((c) => c.id));
    expect(ids()).toEqual([[], ["bg"], ["card"]]);
    // freie Spur dazwischen wird weiterbenutzt
    p = run(p, insertAdjustmentBelow(sid, cardTrack, 6 * SEC, 2 * SEC, "bg2", []));
    expect(ids()).toEqual([[], ["bg", "bg2"], ["card"]]);
    // nie auf oder unter die Hauptspur
    const main = p.sequences[sid].tracks.find((t) => t.kind === "video")?.id ?? "";
    expect(
      execute(p, emptyHistory(), insertAdjustmentBelow(sid, main, 0, SEC, "x", [])),
    ).toBeNull();
  });
});
