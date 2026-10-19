import type { Clip, MediaAsset, ProjectFile } from "@vx/shared-types";
import { convertFileSrc } from "@tauri-apps/api/core";
import { create } from "zustand";
import { audioMuted, sequenceDuration } from "../editor/commands/timeline";
import { useEditor } from "../editor/store";
import { FLICKS_PER_SECOND, frameToFlicks, flicksToFrame } from "../editor/time";
import { useTransport } from "../editor/transport";
import { mediaIpc } from "../ipc/media";
import { coreIfLoaded } from "./core";
import { cacheKey } from "./thumbnails";

/**
 * Wiedergabe. Takt ist die Audio-Uhr (`AudioContext.currentTime`): Ton läuft sample-genau,
 * das Bild folgt ihr (der Abspielkopf wird pro Bildschirmbild aus der Uhr berechnet).
 * So bleibt die Vorschau lippensynchron, auch wenn einzelne Bilder zu spät kommen.
 */
interface PlaybackState {
  playing: boolean;
  /** Ton wird gerade vorbereitet (erstes Abspielen eines Mediums). */
  preparing: boolean;
}

export const usePlayback = create<PlaybackState>()(() => ({ playing: false, preparing: false }));

let context: AudioContext | null = null;
const buffers = new Map<string, Promise<AudioBuffer | null>>();
let session: { stop(): void } | null = null;

function audioContext(): AudioContext {
  context ??= new AudioContext({ sampleRate: 48_000, latencyHint: "interactive" });
  return context;
}

// Das Audiogerät braucht beim ersten Start einige hundert ms. Schon beim ersten Klick
// aufwecken (Browser erlauben das erst nach einer Nutzeraktion), damit Play sofort läuft.
// (Ohne DOM – Tests – gibt es nichts aufzuwecken.)
if (typeof window !== "undefined") {
  window.addEventListener("pointerdown", () => void audioContext().resume(), { once: true });
}

/**
 * Vorschau-Ton eines Mediums (in Rust einmal nach WAV extrahiert, dann im Speicher). `tempo` ≠ 1:
 * mit beibehaltener Tonhöhe gedehnt (gleicher Filter wie der Export, `vx_media::audio::tempo_filter`).
 */
function audioBuffer(asset: MediaAsset, tempo = 1): Promise<AudioBuffer | null> {
  const key = cacheKey(asset.fingerprint);
  const cacheId = tempo === 1 ? key : `${key}@${tempo}`;
  let buffer = buffers.get(cacheId);
  if (!buffer) {
    buffer = mediaIpc
      .requestPreviewAudio(asset.path, key, tempo)
      .then((path) => fetch(convertFileSrc(path)))
      .then((res) => res.arrayBuffer())
      .then((data) => audioContext().decodeAudioData(data))
      .catch((err: unknown) => {
        console.warn(`Ton von ${asset.name} nicht verfügbar`, err);
        buffers.delete(cacheId); // später erneut versuchen
        return null;
      });
    buffers.set(cacheId, buffer);
  }
  return buffer;
}

const gainFromDb = (db: number) => Math.pow(10, db / 20);

/** Ton eines Clips mit Speed Ramp (in Rust wie im Export gerendert); zwischengespeichert. */
function curveAudioBuffer(
  asset: MediaAsset,
  clip: Extract<Clip, { type: "media" }>,
): Promise<AudioBuffer | null> {
  const cacheId = `curve:${cacheKey(asset.fingerprint)}:${clip.sourceIn}:${clip.duration}:${clip.reversed === true}:${JSON.stringify(clip.timeMap)}:${JSON.stringify(clip.effects.find((e) => e.effectId === "core.volume")?.params.keepPitch ?? null)}`;
  let buffer = buffers.get(cacheId);
  if (!buffer) {
    buffer = mediaIpc
      .requestCurveAudio(asset, clip)
      .then((path) => fetch(convertFileSrc(path)))
      .then((res) => res.arrayBuffer())
      .then((data) => audioContext().decodeAudioData(data))
      .catch((err: unknown) => {
        console.warn(`Ton (Speed Ramp) von ${asset.name} nicht verfügbar`, err);
        buffers.delete(cacheId);
        return null;
      });
    buffers.set(cacheId, buffer);
  }
  return buffer;
}

/** Ton des Clips wird eigens gerendert (Speed Ramp oder umgekehrt) statt aus der Vorschau-WAV. */
function clipRendered(clip: Clip): boolean {
  return clip.type === "media" && (clip.timeMap.kind === "curve" || clip.reversed === true);
}

/** Tempo der Ton-Datei: gedehnt bei „Tonhöhe beibehalten“ und Tempo ≠ 1, sonst Original (1). */
function tempoFile(clip: Clip): number {
  if (clip.type !== "media" || clip.timeMap.kind !== "constant") return 1;
  const keep = clip.effects.find((e) => e.effectId === "core.volume")?.params.keepPitch?.value;
  return keep === false ? 1 : clip.timeMap.speed;
}

/** Schrittweite der Pegelkurve (wie die 10-ms-Blöcke im Export). */
const GAIN_STEP_SECONDS = 0.01;

/**
 * Pegel eines Clips planen: fester Wert, oder – bei Lautstärke-Keyframes bzw. Blenden – die Kurve aus
 * vx-core (`audio::clip_gain`, dieselbe Regel wie der Export) in 10-ms-Schritten.
 */
function applyGain(
  param: AudioParam,
  clip: Extract<Clip, { type: "media" }>,
  skip: number,
  when: number,
  seconds: number,
): void {
  const volume = clip.effects.find((e) => e.effectId === "core.volume" && e.enabled);
  const p = volume?.params;
  const animated = (p?.gainDb?.keyframes?.length ?? 0) > 0;
  const fades = Number(p?.fadeIn?.value ?? 0) > 0 || Number(p?.fadeOut?.value ?? 0) > 0;
  const core = coreIfLoaded();
  if ((!animated && !fades) || !core || seconds <= 0) {
    param.value = volume ? gainFromDb(Number(p?.gainDb?.value ?? 0)) : 1;
    return;
  }
  const count = Math.max(2, Math.ceil(seconds / GAIN_STEP_SECONDS) + 1);
  const curve = core.clipGainCurve(
    JSON.stringify(clip),
    skip,
    GAIN_STEP_SECONDS * FLICKS_PER_SECOND,
    count,
  );
  param.setValueCurveAtTime(curve, when, (count - 1) * GAIN_STEP_SECONDS);
}

/** Hörbare Tonclips (Stumm-Regel wie im Export, siehe `audioMuted`). */
function audibleClips(project: ProjectFile): Clip[] {
  const seq = project.sequences[project.rootSequenceId];
  return seq.tracks
    .filter((t) => t.kind === "audio")
    .flatMap((t) => t.clips.filter((c) => !audioMuted(seq, t, c)));
}

/** Startet die Wiedergabe ab dem aktuellen Abspielkopf. */
export async function play(): Promise<void> {
  if (usePlayback.getState().playing || usePlayback.getState().preparing) return;
  const project = useEditor.getState().project;
  const seq = project.sequences[project.rootSequenceId];
  const end = sequenceDuration(seq);
  let from = useTransport.getState().playhead;
  if (from >= end) from = 0; // am Ende → von vorn
  if (end === 0) return;

  const ctx = audioContext();
  await ctx.resume();

  // Ton aller hörbaren Clips ab `from` vorbereiten.
  const clips = audibleClips(project).filter(
    (c) => c.enabled && c.type === "media" && c.start + c.duration > from,
  );
  usePlayback.setState({ preparing: true });
  const prepared = await Promise.all(
    clips.map(async (clip) => {
      if (clip.type !== "media") return null;
      const asset = project.media[clip.mediaId] as MediaAsset | undefined;
      if (!asset?.info.audio) return null;
      // Speed Ramp / umgekehrt: eigener, wie im Export gerenderter Ton des Clips (ab Clipanfang).
      const buffer = clipRendered(clip)
        ? await curveAudioBuffer(asset, clip)
        : await audioBuffer(asset, tempoFile(clip));
      return buffer ? { clip, buffer } : null;
    }),
  );
  usePlayback.setState({ preparing: false });
  // Während des Vorbereitens wurde bearbeitet oder anderswo gestartet → nicht loslegen.
  if (useEditor.getState().project !== project || usePlayback.getState().playing) return;

  const startAt = ctx.currentTime + 0.06; // kleiner Vorlauf, damit alles sicher geplant ist
  const nodes: AudioScheduledSourceNode[] = [];
  for (const item of prepared) {
    if (!item || item.clip.type !== "media") continue;
    const { clip, buffer } = item;
    const speed = clip.timeMap.kind === "constant" ? clip.timeMap.speed : 1;
    const skip = Math.max(0, from - clip.start); // Teil des Clips vor dem Startpunkt
    const when = startAt + Math.max(0, clip.start - from) / FLICKS_PER_SECOND;
    // Gedehnte Datei (Tonhöhe beibehalten): ihre Zeit ist Quellzeit / Tempo, abgespielt mit Rate 1.
    // Speed Ramp: die Datei beginnt am Clipanfang, ihre Zeit ist die Ausgabezeit.
    const curve = clipRendered(clip);
    const stretched = curve || tempoFile(clip) !== 1;
    const rate = stretched ? 1 : speed;
    const sourceAt = clip.sourceIn + skip * speed; // Quellzeit am Startpunkt (festes Tempo)
    const offset = (curve ? skip : stretched ? sourceAt / speed : sourceAt) / FLICKS_PER_SECOND;
    const duration = ((clip.duration - skip) * rate) / FLICKS_PER_SECOND;
    if (duration <= 0 || offset >= buffer.duration) continue;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = rate;
    const gain = ctx.createGain();
    applyGain(gain.gain, clip, skip, when, (clip.duration - skip) / FLICKS_PER_SECOND);
    source.connect(gain).connect(ctx.destination);
    source.start(when, offset, duration);
    nodes.push(source);
  }

  const rate = seq.format.frameRate;
  let raf = 0;
  const tick = () => {
    const t = from + Math.max(0, ctx.currentTime - startAt) * FLICKS_PER_SECOND;
    if (t >= end) {
      stop(end);
      return;
    }
    // Auf Bildgrenzen abrunden: Anzeige und Timecode zeigen das Bild, das gerade läuft.
    useTransport.getState().setPlayhead(frameToFlicks(flicksToFrame(t, rate, "floor"), rate));
    raf = requestAnimationFrame(tick);
  };
  const stop = (at?: number) => {
    cancelAnimationFrame(raf);
    for (const n of nodes) {
      try {
        n.stop();
      } catch {
        // schon beendet
      }
    }
    session = null;
    usePlayback.setState({ playing: false });
    if (at !== undefined) useTransport.getState().setPlayhead(at);
  };
  session = { stop: () => stop() };
  usePlayback.setState({ playing: true });
  raf = requestAnimationFrame(tick);
}

export function pause(): void {
  session?.stop();
}

export function togglePlayback(): void {
  if (usePlayback.getState().playing) pause();
  else void play();
}

// Jede Bearbeitung beendet die Wiedergabe (die geplanten Töne passen sonst nicht mehr).
useEditor.subscribe((state, prev) => {
  if (state.project !== prev.project) pause();
});
