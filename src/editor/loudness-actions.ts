import type { MediaAsset } from "@vx/shared-types";
import { i18n } from "../app/i18n";
import { mediaIpc } from "../ipc/media";
import { toast } from "../ui/toast-store";
import { liveSelection } from "./clip-actions";
import {
  applyLoudness,
  disableLoudness,
  isNormalized,
  loudnessClips,
  measuredRange,
} from "./commands/loudness";
import { selectRootSequence, useEditor } from "./store";

/** Clips, auf die „Lautstärke anpassen“ gerade wirken würde. */
function targets() {
  return loudnessClips(selectRootSequence(useEditor.getState()), liveSelection());
}

export const canNormalize = () => targets().length > 0;

/** Häkchen: alle betroffenen Clips sind angeglichen. */
export const allNormalized = () => {
  const clips = targets();
  return clips.length > 0 && clips.every(isNormalized);
};

let running = false;

/**
 * „Lautstärke anpassen“ umschalten. Einschalten misst jeden Clip neu (EBU R128 über seinen genutzten
 * Quellbereich, als Job) und übernimmt alle Messwerte in EINEM Undo-Schritt; Ausschalten lässt die
 * Messwerte stehen. `remeasure`: auch angeglichene Clips neu messen (nach Trimmen).
 */
export async function toggleLoudness(remeasure = false): Promise<void> {
  if (running) return;
  const clips = targets();
  if (clips.length === 0) return;
  const { project, dispatch } = useEditor.getState();
  const sequenceId = project.rootSequenceId;
  if (!remeasure && clips.every(isNormalized)) {
    dispatch(
      disableLoudness(
        sequenceId,
        clips.map((c) => c.id),
      ),
    );
    return;
  }
  running = true;
  try {
    const results = await Promise.allSettled(
      clips.map(async (clip) => {
        const asset = project.media[clip.mediaId] as MediaAsset | undefined;
        if (!asset?.info.audio) throw new Error(i18n.t("loudness.noAudio"));
        const { start, duration } = measuredRange(clip);
        const r = await mediaIpc.measureLoudness(
          asset.path,
          start,
          duration,
          asset.info.audio.channels,
        );
        return { clipId: clip.id, lufs: r.integratedLufs, peak: r.truePeakDb };
      }),
    );
    const ok = results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
    if (ok.length > 0) useEditor.getState().dispatch(applyLoudness(sequenceId, ok));
    const failed = results.length - ok.length;
    if (failed > 0) {
      const first = results.find((r) => r.status === "rejected");
      toast({
        kind: "error",
        title: i18n.t("loudness.failed", { count: failed }),
        message: first && first.status === "rejected" ? String(first.reason) : undefined,
      });
    }
  } finally {
    running = false;
  }
}
