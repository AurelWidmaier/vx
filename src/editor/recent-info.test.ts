import type { MediaAsset } from "@vx/shared-types";
import { describe, expect, it } from "vitest";
import { emptyHistory, execute } from "./history";
import { importMedia } from "./commands/media";
import { insertMediaClip } from "./commands/timeline";
import { createNewProject, DEFAULT_SETTINGS } from "./new-project";
import { coverMedia, recentBasics } from "./recent-info";
import { FLICKS_PER_SECOND as SEC } from "./time";

const asset = (
  id: string,
  kind: MediaAsset["kind"],
  size: number,
  seconds: number,
): MediaAsset => ({
  id,
  kind,
  name: id,
  path: `C:/${id}`,
  fingerprint: { size, mtime: "", partialHash: id },
  info: {
    duration: seconds * SEC,
    ...(kind === "audio"
      ? {}
      : {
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
        }),
    ...(kind !== "image" ? { audio: { sampleRate: 48000, channels: 2, codec: "aac" } } : {}),
  },
});

describe("start page tile info", () => {
  it("sums media sizes, reads duration and format, picks the first main-track clip as cover", () => {
    let state = {
      project: createNewProject("T", { ...DEFAULT_SETTINGS, width: 1080, height: 1920 }),
      history: emptyHistory(),
    };
    const run = (c: Parameters<typeof execute>[2]) => {
      const next = execute(state.project, state.history, c);
      if (next) state = next;
    };
    run(
      importMedia([
        asset("music", "audio", 1000, 30),
        asset("b", "video", 500, 4),
        asset("c", "video", 250, 6),
      ]),
    );
    const sid = state.project.rootSequenceId;
    run(
      insertMediaClip({
        sequenceId: sid,
        mediaId: "c",
        trackId: null,
        at: Infinity,
        magnetic: true,
      }),
    );
    run(
      insertMediaClip({
        sequenceId: sid,
        mediaId: "b",
        trackId: null,
        at: Infinity,
        magnetic: true,
      }),
    );
    expect(recentBasics(state.project)).toEqual({ duration: 10, mediaSize: 1750, aspect: "9:16" });
    expect(coverMedia(state.project)?.id).toBe("c");
  });

  it("falls back to the first picture/video, never to audio", () => {
    let project = createNewProject("T");
    project =
      execute(
        project,
        emptyHistory(),
        importMedia([asset("music", "audio", 1, 3), asset("p", "image", 1, 0)]),
      )?.project ?? project;
    expect(coverMedia(project)?.id).toBe("p");
    expect(recentBasics(project).duration).toBe(0);
  });
});
