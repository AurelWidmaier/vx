import type { MediaAsset } from "@vx/shared-types";
import { create } from "zustand";
import { i18n } from "../app/i18n";
import { useUi } from "../app/ui-store";
import { aiIpc } from "../ipc/ai";
import { toast } from "../ui/toast-store";
import {
  captionable,
  DEFAULT_CUE_OPTIONS,
  fitChars,
  wordsOnTimeline,
  wordsToCues,
  type CueOptions,
  type Transcript,
} from "./auto-subtitles";
import type { EditCommand } from "./command";
import { withLinked } from "./commands/clips";
import { insertSubtitles } from "./commands/subtitles";
import { selectRootSequence, useEditor } from "./store";
import { TEXT_STYLES } from "./text-actions";

/** Transkript eines Mediums (Cache in Rust). `language` = ISO-Code, sonst automatisch. */
export function transcribeMedia(asset: MediaAsset, language?: string): Promise<Transcript> {
  return aiIpc.transcribe(asset.path, asset.fingerprint.partialHash, language ?? null);
}

export interface AutoSubtitleOptions {
  /** Nur Ton dieser Clips (inkl. verknüpftem Ton); sonst alles Hörbare der Sequenz. */
  clipIds?: string[];
  language?: string;
  /** Text-Stil (`presets/text-styles.json`), Standard „Untertitel“. */
  styleId?: string;
  cue?: Partial<CueOptions>;
  dispatch?: (command: EditCommand) => void;
}

/**
 * Transkribiert den hörbaren Ton und legt Untertitel als Text-Clips auf die Untertitelspur (ein
 * Undo-Schritt). Liefert die Zahl der Untertitel und der berücksichtigten Clips.
 */
export async function createAutoSubtitles(
  opts: AutoSubtitleOptions = {},
): Promise<{ cues: number; clips: number; languages: string[] }> {
  const project = useEditor.getState().project;
  const seq = selectRootSequence(useEditor.getState());
  const wanted = opts.clipIds ? new Set(withLinked(seq, opts.clipIds, true)) : null;
  const clips = seq.tracks
    .flatMap((t) => t.clips)
    .filter((c) => (!wanted || wanted.has(c.id)) && captionable(seq, c, project));
  if (clips.length === 0) return { cues: 0, clips: 0, languages: [] };

  // Jede Datei nur einmal transkribieren, auch wenn sie mehrfach geschnitten auf der Timeline liegt.
  const transcripts = new Map<string, Transcript>();
  for (const clip of clips) {
    if (clip.type !== "media" || transcripts.has(clip.mediaId)) continue;
    transcripts.set(
      clip.mediaId,
      await transcribeMedia(project.media[clip.mediaId], opts.language),
    );
  }
  const words = clips
    .flatMap((c) => {
      const transcript = c.type === "media" ? transcripts.get(c.mediaId) : undefined;
      return transcript ? wordsOnTimeline(c, transcript) : [];
    })
    .sort((a, b) => a.start - b.start);
  const style =
    TEXT_STYLES.find((s) => s.id === (opts.styleId ?? "subtitle"))?.params ??
    TEXT_STYLES.find((s) => s.id === "subtitle")?.params ??
    {};
  const size = typeof style.size === "number" ? style.size : 80;
  const maxChars = fitChars(seq.format.width, seq.format.height, size);
  const cues = wordsToCues(words, { ...DEFAULT_CUE_OPTIONS, maxChars, ...opts.cue });
  if (cues.length > 0) {
    const command = insertSubtitles(seq.id, cues, style, i18n.t("subtitles.track"));
    (opts.dispatch ?? useEditor.getState().dispatch)(command);
  }
  return {
    cues: cues.length,
    clips: clips.length,
    languages: [...new Set([...transcripts.values()].map((t) => t.language))],
  };
}

/** Läuft gerade eine automatische Untertitelung (Knopf gesperrt)? */
export const useAutoSubtitles = create<{ running: boolean }>()(() => ({ running: false }));

/** Knopf „Automatisch (KI)“: Auswahl bzw. ganze Sequenz untertiteln, mit Meldungen. */
export async function autoSubtitlesFromUi(): Promise<void> {
  if (useAutoSubtitles.getState().running) return;
  const selected = useUi.getState().selectedClips;
  const ready = await aiIpc.whisperReady().catch(() => false);
  if (!ready) toast({ kind: "info", title: i18n.t("subtitles.autoDownload") });
  useAutoSubtitles.setState({ running: true });
  try {
    const result = await createAutoSubtitles(selected.length > 0 ? { clipIds: selected } : {});
    if (result.clips === 0) {
      toast({ kind: "warning", title: i18n.t("subtitles.autoNone") });
    } else {
      toast({ kind: "success", title: i18n.t("subtitles.autoDone", { count: result.cues }) });
    }
  } catch (err) {
    toast({ kind: "error", title: i18n.t("subtitles.autoFailed"), message: String(err) });
  } finally {
    useAutoSubtitles.setState({ running: false });
  }
}
