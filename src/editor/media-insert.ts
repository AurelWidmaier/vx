import { i18n } from "../app/i18n";
import { useUi } from "../app/ui-store";
import { formatFrameRate } from "../ui/format";
import { toast } from "../ui/toast-store";
import type { EditCommand } from "./command";
import { insertMediaClip } from "./commands/timeline";
import { setSequenceSettings } from "./commands/project";
import { selectRootSequence, useEditor } from "./store";

const settingsOf = () => {
  const { width, height, frameRate } = selectRootSequence(useEditor.getState()).format;
  return { width, height, frameRate };
};

/**
 * Medium einfügen. Bestimmt der erste Videoclip das Format der neuen Sequenz (`autoFormat`), sagt ein
 * Hinweis, was eingestellt wurde – mit dem Weg zurück zum bisherigen Format.
 */
export function dispatchMediaInsert(command: EditCommand): void {
  const { autoFormat, setAutoFormat } = useUi.getState();
  const before = settingsOf();
  useEditor.getState().dispatch(command);
  const seq = selectRootSequence(useEditor.getState());
  const { project } = useEditor.getState();
  const hasVideo = seq.tracks.some((t) =>
    t.clips.some((c) => c.type === "media" && project.media[c.mediaId]?.kind === "video"),
  );
  if (!autoFormat || !hasVideo) return;
  setAutoFormat(false);
  const after = settingsOf();
  if (JSON.stringify(before) === JSON.stringify(after)) return;
  const label = (s: typeof before) =>
    `${s.width} × ${s.height}, ${formatFrameRate(s.frameRate, i18n.language)}`;
  toast({
    kind: "info",
    title: i18n.t("projectSettings.matched"),
    message: label(after),
    action: {
      label: i18n.t("projectSettings.keepBefore", { format: `${before.width} × ${before.height}` }),
      run: () => useEditor.getState().dispatch(setSequenceSettings(seq.id, before)),
    },
  });
}

/** „+“ an der Kachel: ans Ende der Hauptspur. */
export function appendMedia(mediaId: string): void {
  const { magnetic, autoFormat } = useUi.getState();
  dispatchMediaInsert(
    insertMediaClip({
      sequenceId: useEditor.getState().project.rootSequenceId,
      mediaId,
      trackId: null,
      at: Infinity,
      magnetic,
      matchFormat: autoFormat,
    }),
  );
}
