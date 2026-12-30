import type { Clip, Sequence, Track } from "@vx/shared-types";
import { memo, useMemo } from "react";
import { isEmbedded } from "../../editor/commands/clips";
import { useMediaDrag } from "../../editor/media-drag";
import { selectRootSequence, useEditor } from "../../editor/store";
import { useClipPreview } from "./clip-drag";
import { ClipView } from "./ClipView";
import { EdgeHandles } from "./EdgeHandles";
import { TransitionMarks } from "./TransitionMarks";

type EmbeddedAudio = Extract<Clip, { type: "media" }>;

/** Sequenz, die gerade zu sehen ist: während einer Geste deren gerechnetes Ergebnis. */
function useShownSequence(): Sequence {
  const drag = useClipPreview((s) => s.preview?.result ?? null);
  const drop = useMediaDrag((s) => s.result);
  const model = useEditor(selectRootSequence);
  return drag ?? drop ?? model;
}

/** Eingebetteter Ton je Verknüpfung – er wird im Videoclip gezeichnet, nicht auf seiner Spur. */
function useEmbeddedAudio(seq: Sequence): ReadonlyMap<string, EmbeddedAudio> {
  return useMemo(() => {
    const map = new Map<string, EmbeddedAudio>();
    for (const track of seq.tracks) {
      if (track.kind !== "audio") continue;
      for (const c of track.clips)
        if (c.type === "media" && c.embedded && c.linkGroup) map.set(c.linkGroup, c);
    }
    return map;
  }, [seq]);
}

/**
 * Clips, Greifzonen und Übergänge einer Spur. Eigene Komponente, damit beim Ziehen pro Bild nur sie
 * neu gerechnet wird und nicht das ganze Panel mit Werkzeugleiste, Lineal und Spurköpfen.
 */
export const TrackContent = memo(function TrackContent({
  track: model,
  toX,
}: {
  track: Track;
  toX: (flicks: number) => number;
}) {
  const seq = useShownSequence();
  const embedded = useEmbeddedAudio(seq);
  const track = seq.tracks.find((t) => t.id === model.id);
  // Im Ergebnis leer geworden und deshalb entfernt: die Zeile bleibt bis zum Loslassen stehen.
  if (!track) return null;
  const clips = track.clips.filter((c) => !isEmbedded(c));
  return (
    <>
      {clips.map((clip) => (
        <ClipView
          key={clip.id}
          clip={clip}
          trackKind={track.kind}
          toX={toX}
          embeddedAudio={
            track.kind === "video" && clip.linkGroup ? embedded.get(clip.linkGroup) : undefined
          }
        />
      ))}
      {!track.locked && <EdgeHandles clips={clips} toX={toX} />}
      {track.kind === "video" && <TransitionMarks track={track} toX={toX} />}
    </>
  );
});

/** Gezogene Clips unter der Maus; ihr Landeplatz ist in den Spuren schon zu sehen. */
export function FloatingClips({ left, toX }: { left: number; toX: (flicks: number) => number }) {
  const floating = useClipPreview((s) => s.preview?.floating);
  const embedded = useEmbeddedAudio(useEditor(selectRootSequence));
  if (!floating) return null;
  return floating.map((f) => (
    <div key={f.clip.id} className="floating-clip" style={{ left, top: f.top, height: f.height }}>
      <ClipView
        clip={f.clip}
        trackKind={f.trackKind}
        toX={toX}
        floating
        embeddedAudio={
          f.trackKind === "video" && f.clip.linkGroup ? embedded.get(f.clip.linkGroup) : undefined
        }
      />
    </div>
  ));
}
