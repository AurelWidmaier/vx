import { invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import { i18n } from "../app/i18n";
import { useUi } from "../app/ui-store";
import { toast } from "../ui/toast-store";
import { insertSubtitles, subtitleCues } from "./commands/subtitles";
import { parseSubtitleFile, toSrt } from "./srt";
import { selectRootSequence, useEditor } from "./store";
import { TEXT_STYLES } from "./text-actions";
import { FLICKS_PER_SECOND } from "./time";
import { useTransport } from "./transport";

/** Länge eines neu hinzugefügten Untertitels (s). */
const SUBTITLE_SECONDS = 2;

const style = () => TEXT_STYLES.find((s) => s.id === "subtitle")?.params ?? {};
const trackName = () => i18n.t("subtitles.track");

/** Untertitel-Datei (SRT, VTT, LRC, ASS) wählen und als Untertitel ab 0 einfügen (ein Undo-Schritt). */
export async function importSubtitleFile(): Promise<void> {
  const path = await open({
    multiple: false,
    filters: [
      { name: i18n.t("subtitles.filter"), extensions: ["srt", "vtt", "lrc", "ass", "ssa"] },
    ],
  });
  if (typeof path !== "string") return;
  try {
    const cues = parseSubtitleFile(path, await invoke<string>("read_subtitle_file", { path }));
    if (cues.length === 0) {
      toast({ kind: "warning", title: i18n.t("subtitles.empty") });
      return;
    }
    const { dispatch } = useEditor.getState();
    dispatch(
      insertSubtitles(selectRootSequence(useEditor.getState()).id, cues, style(), trackName()),
    );
    useUi.getState().setSelectedClips([]);
    toast({ kind: "success", title: i18n.t("subtitles.imported", { count: cues.length }) });
  } catch (err) {
    toast({ kind: "error", title: i18n.t("subtitles.importFailed"), message: String(err) });
  }
}

/** Einen Untertitel am Abspielkopf hinzufügen (Untertitelspur, Stil „Untertitel“). */
export function addSubtitle(): void {
  const { dispatch } = useEditor.getState();
  const seq = selectRootSequence(useEditor.getState());
  const at = useTransport.getState().playhead / FLICKS_PER_SECOND;
  dispatch(
    insertSubtitles(
      seq.id,
      [{ start: at, end: at + SUBTITLE_SECONDS, text: i18n.t("subtitles.placeholder") }],
      style(),
      trackName(),
    ),
  );
  // Den neuen Clip auswählen, damit der Text gleich im Inspector steht.
  const after = selectRootSequence(useEditor.getState());
  const placed = after.tracks
    .filter((t) => t.name === trackName())
    .flatMap((t) => t.clips)
    .find((c) => Math.abs(c.start / FLICKS_PER_SECOND - at) < 0.05);
  if (placed) useUi.getState().setSelectedClips([placed.id]);
}

export const hasSubtitles = () => subtitleCues(selectRootSequence(useEditor.getState())).length > 0;

/** Alle Text-Clips der Sequenz als SRT-Datei speichern. */
export async function exportSubtitleFile(): Promise<void> {
  const cues = subtitleCues(selectRootSequence(useEditor.getState()));
  if (cues.length === 0) return;
  const name = useEditor.getState().project.name || "untertitel";
  const path = await save({
    defaultPath: `${name}.srt`,
    filters: [{ name: "SubRip", extensions: ["srt"] }],
  });
  if (!path) return;
  try {
    await invoke("write_subtitle_file", { path, text: toSrt(cues) });
    toast({ kind: "success", title: i18n.t("subtitles.exported", { count: cues.length }) });
  } catch (err) {
    toast({ kind: "error", title: i18n.t("subtitles.exportFailed"), message: String(err) });
  }
}
