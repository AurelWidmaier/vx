import type { MediaAsset, ProjectFile, Sequence } from "@vx/shared-types";
import { clipSourceAt, sourceAt, sourceSpan } from "../timemap";
import { describe, expect, it } from "vitest";
import type { EditCommand } from "../command";
import { emptyHistory, execute, undo } from "../history";
import { createNewProject } from "../new-project";
import { FLICKS_PER_SECOND as SEC } from "../time";
import {
  deleteClips,
  deleteSide,
  extractAudio,
  freezeFrame,
  freezeTarget,
  hasEmbeddedAudio,
  moveClips,
  restoreAudio,
  setClipCurve,
  setFrameBlend,
  setClipSpeed,
  splitAll,
  splitClips,
  toggleClipsEnabled,
  toggleReverse,
  trimClip,
  withLinked,
} from "./clips";
import { importMedia } from "./media";
import { insertAdjustmentClip, insertMediaClip, isAdjustmentClip, mainTrack } from "./timeline";

function asset(id: string, seconds: number, audio = true): MediaAsset {
  return {
    id,
    kind: audio || seconds > 0 ? "video" : "video",
    name: id,
    path: `C:/${id}`,
    fingerprint: { size: 1, mtime: "", partialHash: id },
    info: {
      duration: seconds * SEC,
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
      ...(audio ? { audio: { sampleRate: 48000, channels: 2, codec: "aac" } } : {}),
    },
  };
}

function run(p: ProjectFile, ...cmds: EditCommand[]): ProjectFile {
  let state = { project: p, history: emptyHistory() };
  for (const c of cmds) {
    const next = execute(state.project, state.history, c);
    if (!next) throw new Error(`${c.labelKey} hat nichts geändert`);
    state = next;
  }
  return state.project;
}

const seq = (p: ProjectFile): Sequence => p.sequences[p.rootSequenceId];

/** Projekt mit a(4 s), b(2 s), c(3 s) nacheinander auf der Hauptspur, Ton verknüpft. */
function threeClips() {
  let p = run(createNewProject("T"), importMedia([asset("a", 10), asset("b", 10), asset("c", 10)]));
  const sid = p.rootSequenceId;
  const ins = (id: string) =>
    insertMediaClip({ sequenceId: sid, mediaId: id, trackId: null, at: Infinity, magnetic: true });
  p = run(p, ins("a"), ins("b"), ins("c"));
  // Längen setzen: a 4 s, b 2 s, c 3 s (über Trim am Ende, magnetisch).
  const id = (name: string) =>
    seq(p).tracks[0].clips.find((c) => c.type === "media" && c.mediaId === name)?.id ?? "";
  p = run(
    p,
    trimClip({ sequenceId: sid, clipId: id("a"), edge: "end", delta: -6 * SEC, magnetic: true }),
    trimClip({ sequenceId: sid, clipId: id("b"), edge: "end", delta: -8 * SEC, magnetic: true }),
    trimClip({ sequenceId: sid, clipId: id("c"), edge: "end", delta: -7 * SEC, magnetic: true }),
  );
  return {
    p,
    sid,
    id: (name: string) =>
      seq(p).tracks[0].clips.find((c) => c.type === "media" && c.mediaId === name)?.id ?? "",
  };
}

const layout = (p: ProjectFile) =>
  seq(p).tracks.map(
    (t) =>
      `${t.name}|` +
      t.clips
        .map(
          (c) =>
            `${c.type === "media" ? c.mediaId : "?"}:${c.start / SEC}-${(c.start + c.duration) / SEC}`,
        )
        .join(","),
  );

describe("clip commands", () => {
  it("trims the end with ripple on the magnetic main track (linked audio follows)", () => {
    const { p } = threeClips();
    expect(layout(p)).toEqual(["Video 1|a:0-4,b:4-6,c:6-9", "Audio 1|a:0-4,b:4-6,c:6-9"]);
  });

  it("trims the start: source moves, later clips close up", () => {
    const { p, sid, id } = threeClips();
    const q = run(
      p,
      trimClip({ sequenceId: sid, clipId: id("b"), edge: "start", delta: 1 * SEC, magnetic: true }),
    );
    expect(layout(q)[0]).toBe("Video 1|a:0-4,b:4-5,c:5-8");
    const b = seq(q).tracks[0].clips[1];
    expect(b.type === "media" && b.sourceIn).toBe(1 * SEC);
  });

  it("never trims past the source or below one frame", () => {
    const { p, sid, id } = threeClips();
    // b: Quelle 10 s, sourceIn 0 → Ende höchstens 10 s lang
    const longer = run(
      p,
      trimClip({ sequenceId: sid, clipId: id("b"), edge: "end", delta: 100 * SEC, magnetic: true }),
    );
    expect(layout(longer)[0]).toBe("Video 1|a:0-4,b:4-14,c:14-17");
    // Anfang nach links: sourceIn ist 0 → keine Änderung
    expect(
      execute(
        p,
        emptyHistory(),
        trimClip({
          sequenceId: sid,
          clipId: id("b"),
          edge: "start",
          delta: -1 * SEC,
          magnetic: true,
        }),
      ),
    ).toBeNull();
    const tiny = run(
      p,
      trimClip({
        sequenceId: sid,
        clipId: id("a"),
        edge: "end",
        delta: -100 * SEC,
        magnetic: true,
      }),
    );
    expect(seq(tiny).tracks[0].clips[0].duration).toBe(SEC / 30);
  });

  it("reorders on the magnetic main track and keeps audio in sync", () => {
    const { p, sid, id } = threeClips();
    // c (6–9) nach ganz vorn ziehen
    const ids = withLinked(seq(p), [id("c")]);
    const q = run(
      p,
      moveClips({
        sequenceId: sid,
        clipIds: ids,
        primaryId: id("c"),
        delta: -6 * SEC,
        targetTrackId: null,
        magnetic: true,
      }),
    );
    expect(layout(q)).toEqual(["Video 1|c:0-3,a:3-7,b:7-9", "Audio 1|c:0-3,a:3-7,b:7-9"]);
  });

  it("reorders by the dragged left edge (natural in both directions)", () => {
    const { p, sid, id } = threeClips(); // a 0–4, b 4–6, c 6–9
    // c um 6 s nach links: Kante bei 0 → vor a
    const left = run(
      p,
      moveClips({
        sequenceId: sid,
        clipIds: withLinked(seq(p), [id("c")]),
        primaryId: id("c"),
        delta: -6 * SEC,
        targetTrackId: null,
        magnetic: true,
      }),
    );
    expect(layout(left)[0]).toBe("Video 1|c:0-3,a:3-7,b:7-9");
    // a um 3 s nach rechts: Kante bei 3 → noch vor der Mitte von b (5) → bleibt vorn
    const small = run(
      p,
      moveClips({
        sequenceId: sid,
        clipIds: [id("a")],
        primaryId: id("a"),
        delta: 3 * SEC,
        targetTrackId: null,
        magnetic: true,
      }),
    );
    expect(layout(small)[0]).toBe("Video 1|a:0-4,b:4-6,c:6-9");
    // a um 6 s nach rechts: Kante bei 6 → hinter b
    const far = run(
      p,
      moveClips({
        sequenceId: sid,
        clipIds: [id("a")],
        primaryId: id("a"),
        delta: 6 * SEC,
        targetTrackId: null,
        magnetic: true,
      }),
    );
    expect(layout(far)[0]).toBe("Video 1|b:0-2,a:2-6,c:6-9");
  });

  it("moves a main clip to an overlay track; the gap closes", () => {
    const { p, sid, id } = threeClips();
    // Ohne Magnet bei 1 s eingefügt: Hauptspur belegt → neue Videospur „Video 2“ mit a (1–11 s).
    const withOverlay = run(
      p,
      insertMediaClip({
        sequenceId: sid,
        mediaId: "a",
        trackId: null,
        at: 1 * SEC,
        magnetic: false,
      }),
    );
    const overlayId = seq(withOverlay).tracks[1].id;
    const ids = withLinked(seq(withOverlay), [id("b")]);
    const r = run(
      withOverlay,
      moveClips({
        sequenceId: sid,
        clipIds: ids,
        primaryId: id("b"),
        delta: 10 * SEC,
        targetTrackId: overlayId,
        magnetic: true,
      }),
    );
    expect(layout(r)).toEqual([
      "Video 1|a:0-4,c:4-7",
      "Video 2|a:1-11,b:14-16",
      "Audio 1|a:0-4,c:4-7,b:14-16",
      "Audio 2|a:1-11",
    ]);
  });

  it("free moves clamp at 0 and evict overlapping clips to another track", () => {
    const { p, sid } = threeClips();
    // Ton von a allein (ohne Partner) auf b's Ton schieben → weicht auf neue Audiospur aus
    const audioA = seq(p).tracks[1].clips[0].id;
    const q = run(
      p,
      moveClips({
        sequenceId: sid,
        clipIds: [audioA],
        primaryId: audioA,
        delta: 5 * SEC,
        targetTrackId: null,
        magnetic: true,
      }),
    );
    expect(layout(q)).toEqual([
      "Video 1|a:0-4,b:4-6,c:6-9",
      "Audio 1|b:4-6,c:6-9",
      "Audio 2|a:5-9",
    ]);
  });

  it("splits at the playhead, keeps source continuity and links the right halves", () => {
    const { p, sid } = threeClips();
    const q = run(p, splitClips(sid, [], 5 * SEC)); // ohne Auswahl: Hauptspur unter dem Kopf (b)
    expect(layout(q)).toEqual([
      "Video 1|a:0-4,b:4-5,b:5-6,c:6-9",
      "Audio 1|a:0-4,b:4-5,b:5-6,c:6-9",
    ]);
    const [left, right] = [seq(q).tracks[0].clips[1], seq(q).tracks[0].clips[2]];
    expect(right.type === "media" && right.sourceIn).toBe(1 * SEC);
    expect(right.linkGroup).not.toBe(left.linkGroup);
    expect(right.linkGroup).toBe(seq(q).tracks[1].clips[2].linkGroup);
    expect(right.effects[0].id).not.toBe(left.effects[0].id);
  });

  it("splits exactly between frames when asked (blade tool, stepless)", () => {
    const { p, sid, id } = threeClips();
    const at = 5 * SEC + 1234;
    const q = run(p, splitClips(sid, [id("b")], at, true, true));
    const parts = seq(q).tracks[0].clips.filter((c) => c.type === "media" && c.mediaId === "b");
    expect(parts.map((c) => c.start)).toEqual([4 * SEC, at]);
    expect(parts[0].duration + parts[1].duration).toBe(2 * SEC);
  });

  it("does not split at clip boundaries", () => {
    const { p, sid } = threeClips();
    expect(execute(p, emptyHistory(), splitClips(sid, [], 4 * SEC))).toBeNull();
  });

  it("deletes with partners; main track closes the gap; ripple delete on other tracks", () => {
    const { p, sid, id } = threeClips();
    const q = run(p, deleteClips(sid, [id("b")], false, true));
    expect(layout(q)).toEqual(["Video 1|a:0-4,c:4-7", "Audio 1|a:0-4,c:4-7"]);

    // Ton von b allein löschen (ohne Partner zu treffen geht nicht – Partner werden mitgelöscht)
    const audioOnly = run(
      p,
      moveClips({
        sequenceId: sid,
        clipIds: [seq(p).tracks[1].clips[2].id],
        primaryId: seq(p).tracks[1].clips[2].id,
        delta: 10 * SEC,
        targetTrackId: null,
        magnetic: true,
      }),
    );
    expect(layout(audioOnly)[1]).toBe("Audio 1|a:0-4,b:4-6,c:16-19");
  });

  it("is fully undoable", () => {
    const { p, sid, id } = threeClips();
    const r = execute(p, emptyHistory(), deleteClips(sid, [id("a")], false, true));
    expect(r && undo(r.project, r.history)?.project).toEqual(p);
  });
});

describe("audio embedded in the video clip", () => {
  const audioClips = (p: ProjectFile) =>
    seq(p)
      .tracks.filter((t) => t.kind === "audio")
      .flatMap((t) => t.clips);

  it("embeds the audio of an inserted video, keeps it aligned when editing", () => {
    const { p } = threeClips();
    const audio = audioClips(p);
    expect(audio.length).toBe(3);
    expect(audio.every((c) => c.type === "media" && c.embedded === true)).toBe(true);
    // Jeder eingebettete Ton liegt deckungsgleich zu seinem Video.
    const video = seq(p).tracks[0].clips;
    for (const a of audio) {
      const v = video.find((c) => c.linkGroup === a.linkGroup);
      expect([a.start, a.duration]).toEqual([v?.start, v?.duration]);
    }
  });

  it("extracts to its own track and restores aligned", () => {
    const { p, sid } = threeClips();
    const videoId = seq(p).tracks[0].clips[1].id;
    expect(hasEmbeddedAudio(seq(p), [videoId])).toBe(true);
    let q = run(p, extractAudio(sid, [videoId]));
    const extracted = audioClips(q).filter((c) => c.type === "media" && !c.embedded);
    expect(extracted.length).toBe(1);
    expect(hasEmbeddedAudio(seq(q), [videoId])).toBe(false);
    // Ton nachträglich verschieben (z. B. später nach dem Lösen der Verknüpfung) …
    q = structuredClone(q);
    const a = seq(q)
      .tracks.flatMap((t) => t.clips)
      .find((c) => c.id === extracted[0].id);
    if (!a) throw new Error("Ton fehlt");
    a.start += 7 * SEC;
    // … „Wiederherstellen“ legt ihn wieder deckungsgleich und eingebettet an das Video.
    const r = run(q, restoreAudio(sid, [videoId]));
    const v = seq(r).tracks[0].clips[1];
    const back = audioClips(r).find((c) => c.id === extracted[0].id);
    expect(back?.type === "media" && back.embedded).toBe(true);
    expect([back?.start, back?.duration]).toEqual([v.start, v.duration]);
  });

  it("moves hidden embedded audio aside instead of blocking or bumping visible clips", () => {
    const { p, sid, id } = threeClips();
    // b entfernen (Lücke 4–6 s), Ton von c extrahieren, lösen und in die Lücke auf die Spur von a legen.
    let q = run(p, deleteClips(sid, [id("b")], false, false), extractAudio(sid, [id("c")]));
    q = structuredClone(q);
    const tracks = seq(q).tracks.filter((t) => t.kind === "audio");
    const holder = tracks.find((t) => t.clips.some((c) => c.type === "media" && c.mediaId === "a"));
    const loose = tracks
      .flatMap((t) => t.clips)
      .find((c) => c.type === "media" && c.mediaId === "c");
    if (!holder || !loose) throw new Error("Aufbau fehlt");
    for (const t of tracks) t.clips = t.clips.filter((c) => c !== loose);
    delete loose.linkGroup;
    loose.start = 4.5 * SEC;
    holder.clips.push(loose);
    // a um 1 s verlängern: der unsichtbare Ton von a weicht aus, der sichtbare Ton bleibt liegen.
    const r = run(
      q,
      trimClip({ sequenceId: sid, clipId: id("a"), edge: "end", delta: SEC, magnetic: false }),
    );
    const audio = seq(r).tracks.filter((t) => t.kind === "audio");
    const at = (media: string) =>
      audio.find((t) => t.clips.some((c) => c.type === "media" && c.mediaId === media))?.id;
    expect(seq(r).tracks[0].clips[0].duration).toBe(5 * SEC);
    expect(at("c")).toBe(holder.id);
    expect(at("a")).not.toBe(holder.id);
  });
});

describe("delete left/right and split all", () => {
  it("Q removes the part left of the playhead and closes the gap (main track, magnetic)", () => {
    const { p, sid, id } = threeClips();
    const q = run(p, deleteSide(sid, [id("b")], 5 * SEC, "left", true));
    expect(layout(q)).toEqual(["Video 1|a:0-4,b:4-5,c:5-8", "Audio 1|a:0-4,b:4-5,c:5-8"]);
    const b = seq(q).tracks[0].clips[1];
    expect(b.type === "media" && b.sourceIn).toBe(1 * SEC); // Quelle läuft ab der Schnittstelle weiter
  });

  it("W removes the part right of the playhead; without selection the main clip under it", () => {
    const { p, sid } = threeClips();
    const q = run(p, deleteSide(sid, [], 2 * SEC, "right", true));
    expect(layout(q)).toEqual(["Video 1|a:0-2,b:2-4,c:4-7", "Audio 1|a:0-2,b:2-4,c:4-7"]);
  });

  it("ripples without the magnet too and does nothing at clip boundaries", () => {
    const { p, sid, id } = threeClips();
    const q = run(p, deleteSide(sid, [id("a")], 1 * SEC, "left", false));
    expect(layout(q)).toEqual(["Video 1|a:0-3,b:3-5,c:5-8", "Audio 1|a:0-3,b:3-5,c:5-8"]);
    expect(execute(p, emptyHistory(), deleteSide(sid, [], 4 * SEC, "right", true))).toBeNull();
  });

  it("split all cuts every clip under the playhead", () => {
    const { p, sid } = threeClips();
    const q = run(p, splitAll(sid, 5 * SEC));
    expect(layout(q)).toEqual([
      "Video 1|a:0-4,b:4-5,b:5-6,c:6-9",
      "Audio 1|a:0-4,b:4-5,b:5-6,c:6-9",
    ]);
  });
});

describe("enable/disable and linked selection", () => {
  const all = (p: ProjectFile) => seq(p).tracks.flatMap((t) => t.clips);

  it("V disables a clip with its embedded audio, a second V enables it again", () => {
    const { p, sid, id } = threeClips();
    const off = run(p, toggleClipsEnabled(sid, [id("b")]));
    const b = all(off).filter((c) => c.type === "media" && c.mediaId === "b");
    expect(b.map((c) => c.enabled)).toEqual([false, false]); // Video + eingebetteter Ton
    const on = run(off, toggleClipsEnabled(sid, [id("b")]));
    expect(all(on).every((c) => c.enabled)).toBe(true);
  });

  it("with linking off, embedded audio still follows but extracted audio does not", () => {
    const { p, sid, id } = threeClips();
    expect(withLinked(seq(p), [id("b")], false).length).toBe(2); // eingebettet: gehört dazu
    const q = run(p, extractAudio(sid, [id("b")]));
    expect(withLinked(seq(q), [id("b")], false)).toEqual([id("b")]);
    expect(withLinked(seq(q), [id("b")], true).length).toBe(2);
  });

  it("trims and deletes only the video when linking is off", () => {
    const { p, sid, id } = threeClips();
    let q = run(p, extractAudio(sid, [id("c")]));
    const audioOfC = () =>
      all(q).find((c) => c.type === "media" && c.mediaId === "c" && c.id !== id("c"));
    q = run(
      q,
      trimClip({
        sequenceId: sid,
        clipId: id("c"),
        edge: "end",
        delta: -1 * SEC,
        magnetic: true,
        linked: false,
      }),
    );
    const video = all(q).find((c) => c.id === id("c"));
    expect([video?.duration, audioOfC()?.duration]).toEqual([2 * SEC, 3 * SEC]);
    q = run(q, deleteClips(sid, [id("c")], false, true, false));
    expect(all(q).some((c) => c.id === id("c"))).toBe(false);
    expect(audioOfC()?.duration).toBe(3 * SEC);
  });
});

describe("constant speed", () => {
  it("2x halves the length, keeps the source range, audio follows, later clips close up", () => {
    const { p, sid, id } = threeClips();
    const q = run(p, setClipSpeed(sid, [id("b")], 2, true));
    expect(layout(q)).toEqual(["Video 1|a:0-4,b:4-5,c:5-8", "Audio 1|a:0-4,b:4-5,c:5-8"]);
    const b = seq(q)
      .tracks.flatMap((t) => t.clips)
      .filter((c) => c.type === "media" && c.mediaId === "b");
    expect(b.map((c) => c.type === "media" && c.timeMap)).toEqual([
      { kind: "constant", speed: 2 },
      { kind: "constant", speed: 2 },
    ]);
  });

  it("0.5x doubles the length; limits are 0.1x and 100x; dragging is one undo step", () => {
    const { p, sid, id } = threeClips();
    let state = { project: p, history: emptyHistory() };
    for (const v of [0.8, 0.6, 0.5]) {
      const next = execute(
        state.project,
        state.history,
        setClipSpeed(sid, [id("a")], v, true, "drag"),
      );
      if (next) state = next;
    }
    expect(state.history.past.length).toBe(1);
    expect(layout(state.project)[0]).toBe("Video 1|a:0-8,b:8-10,c:10-13");
    const fast = run(p, setClipSpeed(sid, [id("a")], 1000, true));
    const a = seq(fast).tracks[0].clips[0];
    expect(a.type === "media" && a.timeMap.kind === "constant" && a.timeMap.speed).toBe(100);
    expect(a.duration).toBeGreaterThan(0); // mindestens ein Bild
  });
});

describe("speed ramp", () => {
  it("a curve keeps the source range, the length follows, audio gets the same curve", () => {
    const { p, sid, id } = threeClips();
    // b: 2 s Quelle. Kurve 1× → 3× linear im Log-Raum: Dauer = 2 · ∫ 3^-x dx = 2 · (2/3)/ln 3
    // ≈ 1,2137 s → 36 Bilder
    const q = run(
      p,
      setClipCurve(
        sid,
        [id("b")],
        {
          points: [
            { id: "p0", x: 0, speed: 1, mode: "linear" },
            { id: "p1", x: 1, speed: 3, mode: "linear" },
          ],
        },
        true,
      ),
    );
    const b = seq(q)
      .tracks.flatMap((t) => t.clips)
      .filter((c) => c.type === "media" && c.mediaId === "b");
    expect(b.map((c) => c.duration / SEC)).toEqual([36 / 30, 36 / 30]);
    expect(b.every((c) => c.type === "media" && c.timeMap.kind === "curve")).toBe(true);
    expect(layout(q)[0]).toBe(`Video 1|a:0-4,b:4-${4 + 36 / 30},c:${4 + 36 / 30}-${7 + 36 / 30}`);
    // zurück auf festes Tempo: gleicher Inhalt → wieder ≈ 2 s bei 1×. Die Kurvenlänge wurde auf ganze
    // Bilder abgerundet (nie über das Quellende); am Ende (3×) kostet ein Bild bis zu 3 Quellbilder.
    const back = run(q, setClipSpeed(sid, [id("b")], 1, true));
    const nb = seq(back).tracks[0].clips[1];
    expect(Math.abs(nb.duration / SEC - 2)).toBeLessThanOrEqual(3 / 30 + 1e-9);
  });

  it("frame blending switches on curves (and partners) without changing the length", () => {
    const { p, sid, id } = threeClips();
    const curve = {
      points: [
        { id: "p0", x: 0, speed: 0.5, mode: "linear" as const },
        { id: "p1", x: 1, speed: 0.5, mode: "linear" as const },
      ],
    };
    const q = run(p, setClipCurve(sid, [id("b")], curve, true));
    const r = run(q, setFrameBlend(sid, [id("b")], "blend"));
    const b = seq(r)
      .tracks.flatMap((t) => t.clips)
      .filter((c) => c.type === "media" && c.mediaId === "b");
    expect(
      b.map((c) => c.type === "media" && c.timeMap.kind === "curve" && c.timeMap.frameBlend),
    ).toEqual(["blend", "blend"]);
    expect(b.map((c) => c.duration)).toEqual(
      seq(q)
        .tracks.flatMap((t) => t.clips)
        .filter((c) => c.type === "media" && c.mediaId === "b")
        .map((c) => c.duration),
    );
    // eine neue Kurve behält die Einstellung
    const s2 = run(r, setClipCurve(sid, [id("b")], curve, true));
    const nb = seq(s2).tracks[0].clips[1];
    expect(nb.type === "media" && nb.timeMap.kind === "curve" && nb.timeMap.frameBlend).toBe(
      "blend",
    );
  });

  it("trimming a ramp scales the curve and stops at the source end", () => {
    const { p, sid, id } = threeClips();
    const curve = {
      points: [
        { id: "p0", x: 0, speed: 1, mode: "linear" as const },
        { id: "p1", x: 1, speed: 3, mode: "linear" as const },
      ],
    };
    let q = run(p, setClipCurve(sid, [id("b")], curve, true));
    // Ende weit hinausziehen: b spielt 2 s Quelle in 36 Bildern (1,2 s) – die Kurve skaliert mit,
    // also passen die 10 s Quelle in genau 5 · 1,2 s = 6 s (180 Bilder).
    q = run(
      q,
      trimClip({ sequenceId: sid, clipId: id("b"), edge: "end", delta: 100 * SEC, magnetic: true }),
    );
    const b = seq(q).tracks[0].clips[1];
    if (b.type !== "media") throw new Error("Medienclip erwartet");
    expect(b.duration).toBe(180 * (SEC / 30));
    expect(b.sourceIn + sourceSpan(b.timeMap, b.duration)).toBeLessThanOrEqual(10 * SEC);
    // Punkte unverändert (Kurve hängt am Anteil der Quellstrecke)
    expect(b.timeMap.kind === "curve" && b.timeMap.points.map((x) => x.speed)).toEqual([1, 3]);
    // Anfang nach rechts: Quellende bleibt
    const end = b.sourceIn + sourceSpan(b.timeMap, b.duration);
    q = run(
      q,
      trimClip({ sequenceId: sid, clipId: id("b"), edge: "start", delta: SEC, magnetic: true }),
    );
    const nb = seq(q).tracks[0].clips[1];
    if (nb.type !== "media") throw new Error("Medienclip erwartet");
    expect(Math.abs(nb.sourceIn + sourceSpan(nb.timeMap, nb.duration) - end)).toBeLessThanOrEqual(
      1,
    );
  });

  it("splitting a ramp keeps every picture where it was", () => {
    const { p, sid, id } = threeClips();
    let q = run(
      p,
      setClipCurve(
        sid,
        [id("b")],
        {
          points: [
            { id: "p0", x: 0, speed: 1, mode: "linear" },
            { id: "p1", x: 1, speed: 3, mode: "linear" },
          ],
        },
        true,
      ),
    );
    const before = seq(q).tracks[0].clips[1];
    q = run(q, splitClips(sid, [id("b")], before.start + 15 * (SEC / 30)));
    const [left, right] = seq(q).tracks[0].clips.slice(1, 3);
    expect(left.duration + right.duration).toBe(before.duration);
    if (right.type !== "media" || before.type !== "media") throw new Error("Medienclip erwartet");
    if (left.type !== "media") throw new Error("Medienclip erwartet");
    // rechte Hälfte beginnt genau an der Quellstelle, die vorher bei Bild 15 lag
    expect(right.sourceIn).toBe(
      sourceAt(before.timeMap, before.sourceIn, before.duration, 15 * (SEC / 30)),
    );
    // jede Hälfte hat ihren Teil der Kurve; an der Schnittstelle dasselbe Tempo
    if (left.timeMap.kind !== "curve" || right.timeMap.kind !== "curve") throw new Error("Kurve");
    const [lp, rp] = [left.timeMap.points, right.timeMap.points];
    expect([lp[0].speed, rp[rp.length - 1].speed]).toEqual([1, 3]);
    expect(lp[lp.length - 1].speed).toBeCloseTo(rp[0].speed, 12);
    // Bildstelle bleibt: Quelle am Ende der linken Hälfte ≈ Anfang der rechten (±1 Quellbild)
    const leftEnd = left.sourceIn + sourceSpan(left.timeMap, left.duration);
    expect(Math.abs(leftEnd - right.sourceIn)).toBeLessThan(SEC / 30);
  });
});

describe("freeze frame", () => {
  it("splits, inserts a 3 s still without audio and ripples (one undo step)", () => {
    const { p, sid, id } = threeClips();
    const target = freezeTarget(seq(p), [], 5 * SEC);
    expect(target).toBe(id("b"));
    const { command, freezeId } = freezeFrame(sid, id("b"), 5 * SEC, true);
    const state = execute(p, emptyHistory(), command);
    if (!state) throw new Error("nichts geändert");
    const q = state.project;
    expect(layout(q)[0]).toBe("Video 1|a:0-4,b:4-5,b:5-8,b:8-9,c:9-12");
    const still = seq(q).tracks[0].clips.find((c) => c.id === freezeId);
    if (!still || still.type !== "media") throw new Error("Standbild erwartet");
    expect(still.timeMap).toEqual({ kind: "freeze" });
    expect(still.sourceIn).toBe(1 * SEC); // b beginnt bei Quelle 0, Kopf 1 s im Clip
    expect(still.linkGroup).toBeUndefined();
    // Ton: kein Ton unter dem Standbild, der Rest von b rückt mit
    const audio = seq(q)
      .tracks.filter((t) => t.kind === "audio")
      .flatMap((t) => t.clips);
    expect(audio.some((c) => c.start < 8 * SEC && c.start + c.duration > 5 * SEC)).toBe(false);
    // ein Undo-Schritt stellt alles wieder her
    expect(undo(q, state.history)?.project).toEqual(p);
  });

  it("at the clip start inserts in front; a still can be trimmed freely but not frozen again", () => {
    const { p, sid, id } = threeClips();
    const { command, freezeId } = freezeFrame(sid, id("b"), 4 * SEC, true);
    let q = run(p, command);
    expect(layout(q)[0]).toBe("Video 1|a:0-4,b:4-7,b:7-9,c:9-12");
    expect(freezeTarget(seq(q), [freezeId], 5 * SEC)).toBeNull();
    q = run(
      q,
      trimClip({ sequenceId: sid, clipId: freezeId, edge: "end", delta: 20 * SEC, magnetic: true }),
    );
    expect(layout(q)[0]).toBe("Video 1|a:0-4,b:4-27,b:27-29,c:29-32");
    // Tempo lässt sich am Standbild nicht setzen (nichts geändert)
    expect(execute(q, emptyHistory(), setClipSpeed(sid, [freezeId], 2, true))).toBeNull();
  });
});

describe("reverse", () => {
  const clipOf = (p: ProjectFile, name: string, stream = "video") =>
    seq(p)
      .tracks.flatMap((t) => t.clips)
      .filter((c) => c.type === "media" && c.mediaId === name && c.stream === stream);

  it("plays the same source range backwards; audio follows; toggles back", () => {
    const { p, sid, id } = threeClips();
    const q = run(p, toggleReverse(sid, [id("b")]));
    const [v] = clipOf(q, "b");
    const [a] = clipOf(q, "b", "audio");
    expect(v.type === "media" && v.reversed && a.type === "media" && a.reversed).toBe(true);
    // b: Quelle 0–2 s → erstes Bild kurz vor 2 s, letztes Bild bei 0
    expect(clipSourceAt(v, 0)).toBe(2 * SEC - 1);
    expect(clipSourceAt(v, 2 * SEC - SEC / 30)).toBe(SEC / 30 - 1);
    const back = run(q, toggleReverse(sid, [id("b")]));
    expect(clipOf(back, "b").every((c) => c.type === "media" && !c.reversed)).toBe(true);
  });

  it("split and trim keep every picture where it was", () => {
    const { p, sid, id } = threeClips();
    let q = run(p, toggleReverse(sid, [id("b")]));
    const before = clipOf(q, "b")[0];
    const show = (t: number) => {
      const c = seq(q).tracks[0].clips.find((x) => x.start <= t && x.start + x.duration > t);
      return c ? clipSourceAt(c, t - c.start) : NaN;
    };
    const times = [4, 4.5, 5, 5.5, 5.9].map((s) => s * SEC);
    const want = times.map(show);
    q = run(q, splitClips(sid, [before.id], 5 * SEC));
    expect(times.map(show)).toEqual(want);
    // Trim am Ende (rechts) holt frühere Quelle – hier nicht möglich (Quelle beginnt bei 0)
    const right = seq(q).tracks[0].clips[2];
    expect(right.type === "media" && right.sourceIn).toBe(0);
    q = run(
      q,
      trimClip({ sequenceId: sid, clipId: right.id, edge: "end", delta: -SEC / 2, magnetic: true }),
    );
    const trimmed = seq(q).tracks[0].clips[2];
    // rechte Kante kürzer: der Quellanfang rückt nach (umgekehrt), die Bilder davor bleiben
    expect(trimmed.type === "media" && trimmed.sourceIn).toBe(SEC / 2);
    expect(clipSourceAt(trimmed, 0)).toBe(want[2]);
  });
});

describe("adjustment clips", () => {
  it("extend freely over neighbours (which move away) and never land on the main track", () => {
    const { p: base, sid } = threeClips();
    let p = run(
      base,
      insertAdjustmentClip(sid, 0, 2 * SEC, "adj1"),
      insertAdjustmentClip(sid, 3 * SEC, 2 * SEC, "adj2"),
    );
    const track = () => seq(p).tracks.find((t) => t.clips.some((c) => c.id === "adj1"));
    const adj2Track = () => seq(p).tracks.find((t) => t.clips.some((c) => c.id === "adj2"));
    expect(track()).toBe(adj2Track());
    // adj1 über adj2 hinweg auf 6 s verlängern: adj1 bleibt, adj2 weicht aus
    p = run(
      p,
      trimClip({ sequenceId: sid, clipId: "adj1", edge: "end", delta: 4 * SEC, magnetic: true }),
    );
    const a1 = track()?.clips.find((c) => c.id === "adj1");
    expect(a1?.duration).toBe(6 * SEC);
    expect(track()).not.toBe(adj2Track());
    expect(track()).not.toBe(mainTrack(seq(p)));
    // nach links nicht vor 0
    p = run(
      p,
      trimClip({
        sequenceId: sid,
        clipId: "adj2",
        edge: "start",
        delta: -10 * SEC,
        magnetic: true,
      }),
    );
    expect(adj2Track()?.clips.find((c) => c.id === "adj2")?.start).toBe(0);
    // auf die Hauptspur ziehen: bleibt auf seiner Spur
    const main = mainTrack(seq(p));
    if (!main) throw new Error("Hauptspur fehlt");
    p = run(
      p,
      moveClips({
        sequenceId: sid,
        clipIds: ["adj1"],
        primaryId: "adj1",
        delta: SEC,
        targetTrackId: main.id,
        magnetic: true,
      }),
    );
    expect(mainTrack(seq(p))?.clips.some(isAdjustmentClip)).toBe(false);
  });
});
