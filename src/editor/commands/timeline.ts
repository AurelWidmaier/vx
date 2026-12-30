import type {
  Clip,
  EffectInstance,
  MediaAsset,
  MediaClip,
  ParamValue,
  ProjectFile,
  Sequence,
  Track,
  TrackKind,
} from "@vx/shared-types";
import { defaultParams, newEffectInstance } from "../../engine/effects";
import { current, isDraft } from "immer";
import type { EditCommand } from "../command";
import { opacityEffect, transformEffect, volumeEffect } from "../default-effects";
import { newId, settingsFromMedia } from "../new-project";
import { applyFrameRate } from "./project";
import { floorToFrame, frameToFlicks, secondsToFlicks, snapToFrame } from "../time";

/** Standbilder haben keine eigene Dauer; so lang werden sie beim Einfügen. */
export const IMAGE_DEFAULT_DURATION = secondsToFlicks(5);

export const clipEnd = (c: Clip) => c.start + c.duration;

/**
 * Ist ein Tonclip stumm? Spur stumm – oder eingebetteter Ton, dessen Videospur stumm ist.
 * Gleiche Regel wie `vx_core::resolve::audio_muted` (Vorschau/Export).
 */
export function audioMuted(seq: Sequence, track: Track, clip: Clip): boolean {
  if (track.muted) return true;
  if (clip.type !== "media" || clip.embedded !== true || !clip.linkGroup) return false;
  return seq.tracks.some(
    (t) => t.kind === "video" && t.muted && t.clips.some((c) => c.linkGroup === clip.linkGroup),
  );
}

export function sequenceDuration(seq: Sequence): number {
  let end = 0;
  for (const t of seq.tracks) for (const c of t.clips) end = Math.max(end, clipEnd(c));
  return end;
}

/** Hauptspur = unterste Videospur. Auf ihr sind Clips magnetisch (lückenlos, Einfügen schiebt). */
export function mainTrack(seq: Sequence): Track | undefined {
  return seq.tracks.find((t) => t.kind === "video");
}

function isFree(track: Track, start: number, end: number): boolean {
  return track.clips.every((c) => clipEnd(c) <= start || c.start >= end);
}

function sortClips(track: Track): void {
  track.clips.sort((a, b) => a.start - b.start);
}

/** Erster freier Name „Video n“ bzw. „Audio n“ (keine doppelten Namen nach dem Löschen). */
function trackName(seq: Sequence, kind: TrackKind): string {
  const prefix = kind === "video" ? "Video" : "Audio";
  let n = seq.tracks.filter((t) => t.kind === kind).length + 1;
  while (seq.tracks.some((t) => t.name === `${prefix} ${n}`)) n++;
  return `${prefix} ${n}`;
}

/**
 * Neue Spur an Position `index` in `seq.tracks` (fehlt = Video ganz oben, Audio ganz unten). Der Index
 * wird auf den Block der eigenen Art begrenzt, Videospuren liegen immer über der Hauptspur – sonst
 * würde die neue Spur selbst zur Hauptspur.
 */
export function addTrack(seq: Sequence, kind: TrackKind, index?: number): Track {
  const kinds = seq.tracks.map((t) => t.kind);
  const last = kinds.lastIndexOf(kind);
  const end = last === -1 ? seq.tracks.length : last + 1;
  const first = kinds.indexOf(kind);
  const begin = first === -1 ? end : kind === "video" ? first + 1 : first;
  const at = index === undefined ? end : Math.min(end, Math.max(begin, index));
  const track: Track = {
    id: newId("t"),
    kind,
    name: trackName(seq, kind),
    muted: false,
    locked: false,
    hidden: false,
    clips: [],
    transitions: [],
    effects: [],
  };
  seq.tracks.splice(at, 0, track);
  // Den Entwurf aus der Liste zurückgeben (nicht das eingefügte Objekt), damit Immer Änderungen sieht.
  return seq.tracks[at];
}

/**
 * Freie Spur der Art (bevorzugt `preferred`), sonst eine neue. `exclude`: Spur, die nie gewählt wird
 * (die magnetische Hauptspur – ein frei abgelegter Clip würde dort eine Lücke reißen).
 */
export function freeTrack(
  seq: Sequence,
  kind: TrackKind,
  start: number,
  end: number,
  preferred?: Track,
  exclude?: Track,
): Track {
  const ok = (t: Track) => t !== exclude && !t.locked && isFree(t, start, end);
  if (preferred?.kind === kind && ok(preferred)) return preferred;
  const from = preferred?.kind === kind ? seq.tracks.indexOf(preferred) : -1;
  // Belegt: zuerst die nächste freie Spur dahinter (Video: darüber), dann davor.
  const after = seq.tracks.slice(from + 1);
  const before = seq.tracks.slice(0, Math.max(0, from)).reverse();
  return (
    [...after, ...before].find((t) => t.kind === kind && ok(t)) ??
    addTrack(seq, kind, from === -1 ? undefined : from + 1)
  );
}

/**
 * Spur für eine Überlagerung, die in `[start, end)` über allem liegen soll: die unterste, über der in
 * diesem Bereich nichts mehr liegt – sonst eine neue ganz oben. So bleibt die Timeline flach, statt
 * mit jedem Text oder B-Roll um eine Spur zu wachsen. Medien und quelllose Clips (Text, Effekte)
 * teilen sich keine Spur.
 */
export function overlayTrack(
  seq: Sequence,
  start: number,
  end: number,
  content: "media" | "sourceless",
): Track {
  const main = mainTrack(seq);
  let found: Track | undefined;
  for (const track of seq.tracks.filter((t) => t.kind === "video").reverse()) {
    if (track === main || !isFree(track, start, end)) break;
    const matches = track.clips.every((c) => (content === "sourceless") === isSourceless(c));
    if (!track.locked && !track.hidden && matches) found = track;
  }
  return found ?? addTrack(seq, "video");
}

/** Nächstgelegene Clip-Grenze auf der Hauptspur (0, jedes Clip-Ende). Dort wird eingefügt. */
export function magneticInsertPoint(track: Track, at: number): number {
  const bounds = [0, ...track.clips.map(clipEnd)];
  if (!Number.isFinite(at)) return Math.max(...bounds); // „ans Ende“
  return bounds.reduce((best, b) => (Math.abs(b - at) < Math.abs(best - at) ? b : best), 0);
}

/** Verschiebt alle Clips mit Start ≥ `from` auf allen Spuren um `by` (Ripple, synchron). */
export function rippleAll(seq: Sequence, from: number, by: number): void {
  for (const t of seq.tracks) {
    for (const c of t.clips) if (c.start >= from) c.start += by;
  }
}

/** Liegt schon ein Videoclip in der Sequenz? (Dann steht ihr Format fest.) */
const hasVideoMedia = (project: ProjectFile, seq: Sequence) =>
  seq.tracks.some((t) =>
    t.clips.some((c) => c.type === "media" && project.media[c.mediaId]?.kind === "video"),
  );

export interface InsertMediaParams {
  sequenceId: string;
  mediaId: string;
  /** Spur unter dem Mauszeiger; `null` = Hauptspur bzw. passende Standardspur. */
  trackId: string | null;
  /** Zeitpunkt unter dem Mauszeiger (Flicks); `Infinity` = ans Ende der Hauptspur. */
  at: number;
  /** Magnetische Hauptspur an/aus (Werkzeugleiste). */
  magnetic: boolean;
  /** Quellausschnitt ab `sourceIn` mit Länge `duration` (Flicks); fehlt = ganzes Medium. */
  sourceIn?: number;
  duration?: number;
  /** Überlagerung über allem, was im Zeitbereich liegt (freie Spur dort oben, sonst eine neue). */
  overlay?: boolean;
  /** Neue Spur an dieser Stelle in `sequence.tracks` (Ablegen zwischen zwei Spuren). */
  newTrackAt?: number;
  /** Noch kein Video in der Sequenz: Größe und Bildrate vom Medium übernehmen (neues Projekt). */
  matchFormat?: boolean;
  /** Vorgegebene Clip-IDs (die KI-Werkzeuge melden sie zurück). */
  ids?: { video?: string; audio?: string };
}

/**
 * Fügt ein Medium als Clip ein: Bild-Teil auf eine Videospur, Ton-Teil verknüpft auf eine
 * Audiospur. Auf der magnetischen Hauptspur wird an der nächsten Clip-Grenze eingefügt und alles
 * Spätere rückt nach; sonst landet der Clip frei an der Mausposition (bei Belegung auf neuer Spur).
 */
export function insertMediaClip(p: InsertMediaParams): EditCommand {
  return {
    labelKey: "commands.insertClip",
    apply(draft) {
      const seq = draft.sequences[p.sequenceId];
      const asset = draft.media[p.mediaId] as (typeof draft.media)[string] | undefined;
      if (!seq || !asset) return;
      const settings =
        p.matchFormat && !hasVideoMedia(draft, seq) ? settingsFromMedia(asset) : null;
      if (settings) {
        applyFrameRate(draft, seq, settings.frameRate);
        seq.format.width = settings.width;
        seq.format.height = settings.height;
      }
      const rate = seq.format.frameRate;

      const hasVideo = asset.kind === "image" || asset.info.video !== undefined;
      const hasAudio = asset.kind !== "image" && asset.info.audio !== undefined;
      const image = asset.kind === "image";
      // Quellausschnitt: nie über das Dateiende, mindestens ein Bild lang.
      const frame = frameToFlicks(1, rate);
      const sourceIn = image ? 0 : Math.max(0, Math.round(p.sourceIn ?? 0));
      const available = image ? Infinity : floorToFrame(asset.info.duration - sourceIn, rate);
      const wanted = p.duration ?? (image ? IMAGE_DEFAULT_DURATION : available);
      const duration = Math.min(available, Math.max(frame, floorToFrame(wanted, rate)));
      if (duration <= 0 || (!hasVideo && !hasAudio)) return;

      const target = seq.tracks.find((t) => t.id === p.trackId);
      const main = mainTrack(seq);
      const toMain =
        hasVideo &&
        !p.overlay &&
        p.newTrackAt === undefined &&
        main !== undefined &&
        !main.locked &&
        p.magnetic &&
        (target === undefined || target === main);

      let start: number;
      if (toMain) {
        start = magneticInsertPoint(main, p.at);
        rippleAll(seq, start, duration);
      } else {
        start = Number.isFinite(p.at)
          ? Math.max(0, snapToFrame(p.at, rate))
          : sequenceDuration(seq);
      }
      const end = start + duration;
      const linkGroup = hasVideo && hasAudio ? newId("l") : undefined;

      const base = (stream: "video" | "audio"): MediaClip => ({
        id: p.ids?.[stream] ?? newId("c"),
        start,
        duration,
        enabled: true,
        ...(linkGroup ? { linkGroup } : {}),
        effects: stream === "video" ? [transformEffect(), opacityEffect()] : [volumeEffect()],
        markers: [],
        mediaId: asset.id,
        stream,
        sourceIn,
        timeMap: { kind: "constant", speed: 1 },
      });

      if (hasVideo) {
        const track =
          toMain && main
            ? main
            : p.newTrackAt !== undefined
              ? addTrack(seq, "video", p.newTrackAt)
              : p.overlay
                ? overlayTrack(seq, start, end, "media")
                : freeTrack(seq, "video", start, end, target, p.magnetic ? main : undefined);
        track.clips.push({ type: "media", ...base("video") });
        sortClips(track);
      }
      if (hasAudio) {
        const preferred = target?.kind === "audio" ? target : undefined;
        const track =
          !hasVideo && p.newTrackAt !== undefined
            ? addTrack(seq, "audio", p.newTrackAt)
            : freeTrack(seq, "audio", start, end, preferred);
        // Ton eines Videos wird im Videoclip angezeigt (ein Clip in der Timeline); reine Audiodateien
        // liegen sichtbar auf ihrer Spur.
        track.clips.push({
          type: "media",
          ...base("audio"),
          ...(hasVideo ? { embedded: true } : {}),
        });
        sortClips(track);
      }
    },
  };
}

// ---------------------------------------------------------------------------
// Kopieren / Einfügen
// ---------------------------------------------------------------------------

/** App-Zwischenablage: Kopien von Clips mit ihrer Spur und die Medien, die sie benutzen. */
export interface ClipboardContent {
  clips: { clip: Clip; trackId: string; kind: TrackKind; onMain: boolean }[];
  media: Record<string, MediaAsset>;
}

/** Kopiert die Clips (unveränderliche Schnappschüsse, auch aus Immer-Entwürfen). */
export function copyClips(
  seq: Sequence,
  media: Record<string, MediaAsset>,
  clipIds: string[],
): ClipboardContent | null {
  const main = mainTrack(seq);
  const ids = new Set(clipIds);
  const clips: ClipboardContent["clips"] = [];
  const used: Record<string, MediaAsset> = {};
  for (const track of seq.tracks) {
    for (const clip of track.clips) {
      if (!ids.has(clip.id)) continue;
      const snapshot = structuredClone(isDraft(clip) ? current(clip) : clip);
      clips.push({ clip: snapshot, trackId: track.id, kind: track.kind, onMain: track === main });
      if (clip.type === "media" && media[clip.mediaId]) {
        used[clip.mediaId] = structuredClone(media[clip.mediaId]);
      }
    }
  }
  return clips.length > 0 ? { clips, media: used } : null;
}

export interface PasteParams {
  sequenceId: string;
  content: ClipboardContent;
  /** Abspielkopf (Flicks). */
  at: number;
  magnetic: boolean;
}

/**
 * Fügt die Zwischenablage am Abspielkopf ein; liefert den Befehl und die neuen Clip-IDs (für die
 * Auswahl). Alles bekommt neue IDs (Clips, Verknüpfungen, Effekte, Marker). Magnetisch: Kopien von
 * der Hauptspur werden an der nächsten Clip-Grenze eingefügt (Rest rückt nach, wie beim Einfügen aus
 * dem Medienpool); verknüpfter Ton bleibt deckungsgleich. Übrige Clips: alte Spur, wenn dort Platz
 * ist, sonst eine freie bzw. neue Spur gleicher Art – so entsteht nie eine Überlappung.
 */
export function pasteClips(p: PasteParams): { command: EditCommand; clipIds: string[] } {
  const groups = new Map<string, string>();
  const items = p.content.clips.map((item) => {
    const clip = structuredClone(item.clip);
    clip.id = newId("c");
    if (clip.linkGroup) {
      const group = groups.get(clip.linkGroup) ?? newId("l");
      groups.set(clip.linkGroup, group);
      clip.linkGroup = group;
    }
    clip.effects = clip.effects.map((e) => ({ ...e, id: newId("e") }));
    clip.markers = clip.markers.map((m) => ({ ...m, id: newId("mk") }));
    return { ...item, clip };
  });
  const command: EditCommand = {
    labelKey: "commands.paste",
    apply(draft) {
      const seq = draft.sequences[p.sequenceId];
      if (!seq || items.length === 0) return;
      // Frische Kopien: die vorbereiteten Clips bleiben unberührt (Immer friert Eingefügtes ein).
      const work = items.map((i) => ({ ...i, clip: structuredClone(i.clip) }));
      for (const [id, asset] of Object.entries(p.content.media)) {
        if (!(id in draft.media)) draft.media[id] = structuredClone(asset);
      }
      const origin = Math.min(...work.map((i) => i.clip.start));
      const main = mainTrack(seq);
      const onMain =
        p.magnetic && main !== undefined && !main.locked
          ? work.filter((i) => i.onMain).sort((a, b) => a.clip.start - b.clip.start)
          : [];
      const delta = new Map<string, number>(); // linkGroup → Versatz der Hauptspur-Kopie
      let anchor = snapToFrame(p.at, seq.format.frameRate);

      if (main && onMain.length > 0) {
        anchor = magneticInsertPoint(main, p.at);
        rippleAll(
          seq,
          anchor,
          onMain.reduce((sum, i) => sum + i.clip.duration, 0),
        );
        let cursor = anchor;
        for (const { clip } of onMain) {
          if (clip.linkGroup) delta.set(clip.linkGroup, cursor - clip.start);
          clip.start = cursor;
          cursor += clip.duration;
          main.clips.push(clip);
        }
        sortClips(main);
      }
      for (const item of work) {
        if (onMain.includes(item)) continue;
        const { clip } = item;
        const linked = clip.linkGroup ? delta.get(clip.linkGroup) : undefined;
        clip.start += linked ?? anchor - origin;
        const original = seq.tracks.find((t) => t.id === item.trackId);
        const track = freeTrack(
          seq,
          item.kind,
          clip.start,
          clipEnd(clip),
          original,
          p.magnetic ? main : undefined,
        );
        track.clips.push(clip);
        sortClips(track);
      }
    },
  };
  return { command, clipIds: items.map((i) => i.clip.id) };
}

/** Generator-Kennung des Anpassungsclips (wie `vx_core::resolve::ADJUSTMENT_GENERATOR`). */
export const ADJUSTMENT_GENERATOR = "core.adjustment";

/** Ist der Clip ein Anpassungsclip? */
export const isAdjustmentClip = (c: Clip) =>
  c.type === "generator" && c.generatorId === ADJUSTMENT_GENERATOR;

/** Generator eines Effekt-Clips (`vx_core::resolve::FX_GENERATOR`): ein Bildeffekt auf alles darunter. */
export const FX_GENERATOR = "core.fx";
export const isFxClip = (c: Clip) => c.type === "generator" && c.generatorId === FX_GENERATOR;
/** Der Bildeffekt eines Effekt-Clips (`effects/fx.*`). */
export const fxEffectOf = (c: Clip) => c.effects.find((e) => e.effectId.startsWith("fx."));

/**
 * Effekt-Clip am Kopf einfügen (wie ein Anpassungsclip: oberste freie Videospur außer der
 * Hauptspur, sonst neue Spur).
 */
export function insertEffectClip(
  sequenceId: string,
  at: number,
  duration: number,
  clipId: string,
  effectId: string,
): EditCommand {
  return {
    labelKey: "commands.insertEffect",
    apply(draft) {
      const seq = draft.sequences[sequenceId];
      if (!seq) return;
      const start = Math.max(0, snapToFrame(at, seq.format.frameRate));
      const end = start + duration;
      const track = overlayTrack(seq, start, end, "sourceless");
      track.clips.push({
        type: "generator",
        id: clipId,
        start,
        duration,
        enabled: true,
        effects: [opacityEffect(), newEffectInstance(effectId)],
        markers: [],
        generatorId: FX_GENERATOR,
        params: {},
      });
      sortClips(track);
    },
  };
}

/** Bildeffekt der Effekt-Clips ersetzen (Werte des neuen Effekts: Standard). */
export function replaceClipEffect(
  sequenceId: string,
  clipIds: string[],
  effectId: string,
): EditCommand {
  return {
    labelKey: "commands.replaceEffect",
    apply(draft) {
      const seq = draft.sequences[sequenceId];
      for (const track of seq?.tracks ?? []) {
        if (track.locked) continue;
        for (const clip of track.clips) {
          if (!clipIds.includes(clip.id) || !isFxClip(clip)) continue;
          const i = clip.effects.findIndex((e) => e.effectId.startsWith("fx."));
          if (i >= 0 && clip.effects[i].effectId === effectId) continue;
          const next = newEffectInstance(effectId);
          if (i >= 0) clip.effects[i] = next;
          else clip.effects.push(next);
        }
      }
    },
  };
}

/** Generator eines Sticker-Clips (`vx_core::sticker::STICKER_GENERATOR`). */
export const STICKER_GENERATOR = "core.sticker";
export const isStickerClip = (c: Clip) =>
  c.type === "generator" && c.generatorId === STICKER_GENERATOR;

/** Sticker-Clip am Kopf einfügen (Spurwahl wie bei Text). */
export function insertStickerClip(
  sequenceId: string,
  at: number,
  duration: number,
  clipId: string,
  stickerId: string,
): EditCommand {
  return {
    labelKey: "commands.insertSticker",
    apply(draft) {
      const seq = draft.sequences[sequenceId];
      if (!seq) return;
      const start = Math.max(0, snapToFrame(at, seq.format.frameRate));
      const end = start + duration;
      const track = overlayTrack(seq, start, end, "sourceless");
      const values = { ...defaultParams(STICKER_GENERATOR) };
      values.sticker = { value: stickerId };
      track.clips.push({
        type: "generator",
        id: clipId,
        start,
        duration,
        enabled: true,
        effects: [transformEffect(), opacityEffect()],
        markers: [],
        generatorId: STICKER_GENERATOR,
        params: values,
      });
      sortClips(track);
    },
  };
}

/** Generator eines Text-Clips (`vx_core::text::TEXT_GENERATOR`). */
export const TEXT_GENERATOR = "core.text";
export const isTextClip = (c: Clip) => c.type === "generator" && c.generatorId === TEXT_GENERATOR;

/**
 * Clip ohne Quelle (Anpassung, Text): frei in beide Richtungen trimmbar, nie auf der Hauptspur,
 * überdeckt beim Verlängern Nachbarn (die weichen aus).
 */
export const isSourceless = (c: Clip) => c.type === "generator";

/**
 * Text-Clip am Kopf einfügen: auf der obersten Videospur, wenn sie dort frei ist und nicht die
 * Hauptspur ist, sonst auf einer neuen Spur darüber. `params`: Werte, die vom Manifest abweichen.
 */
export function insertTextClip(
  sequenceId: string,
  at: number,
  duration: number,
  clipId: string,
  params: Record<string, ParamValue> = {},
  /** Zusätzliche Effekte (z. B. Animation einer Vorlage). */
  extra: EffectInstance[] = [],
): EditCommand {
  return {
    labelKey: "commands.insertText",
    apply(draft) {
      const seq = draft.sequences[sequenceId];
      if (!seq) return;
      const start = Math.max(0, snapToFrame(at, seq.format.frameRate));
      const end = start + duration;
      const track = overlayTrack(seq, start, end, "sourceless");
      const values = { ...defaultParams(TEXT_GENERATOR) };
      for (const [k, v] of Object.entries(params)) values[k] = { value: v };
      track.clips.push({
        type: "generator",
        id: clipId,
        start,
        duration,
        enabled: true,
        effects: [transformEffect(), opacityEffect(), ...extra],
        markers: [],
        generatorId: TEXT_GENERATOR,
        params: values,
      });
      sortClips(track);
    },
  };
}

/**
 * Motion-Graphics-Clip einfügen (Spurwahl wie bei Text): Skript plus Werte seiner Einstellungen als
 * Generator-Parameter. `extra`: zusätzliche Effekte (z. B. Animation).
 */
export function insertMotionClip(
  sequenceId: string,
  at: number,
  duration: number,
  clipId: string,
  script: string,
  values: Record<string, ParamValue> = {},
): EditCommand {
  return {
    labelKey: "commands.insertMotion",
    apply(draft) {
      const seq = draft.sequences[sequenceId];
      if (!seq) return;
      const start = Math.max(0, snapToFrame(at, seq.format.frameRate));
      const end = start + duration;
      const track = overlayTrack(seq, start, end, "sourceless");
      const params: Record<string, { value: ParamValue }> = { script: { value: script } };
      for (const [k, v] of Object.entries(values)) params[k] = { value: v };
      track.clips.push({
        type: "generator",
        id: clipId,
        start,
        duration,
        enabled: true,
        effects: [transformEffect(), opacityEffect()],
        markers: [],
        generatorId: "core.motion",
        params,
      });
      sortClips(track);
    },
  };
}

/**
 * Anpassungsclip einfügen (wirkt mit seinen Farbeffekten auf alle Spuren darunter): auf der
 * obersten Videospur, wenn sie dort frei ist und nicht die Hauptspur ist, sonst auf einer neuen Spur
 * darüber. Länge `duration` ab `at` (aufs Bildraster gerastet).
 */
export function insertAdjustmentClip(
  sequenceId: string,
  at: number,
  duration: number,
  clipId: string,
): EditCommand {
  return {
    labelKey: "commands.insertAdjustment",
    apply(draft) {
      const seq = draft.sequences[sequenceId];
      if (!seq) return;
      const start = Math.max(0, snapToFrame(at, seq.format.frameRate));
      const end = start + duration;
      const track = overlayTrack(seq, start, end, "sourceless");
      track.clips.push({
        type: "generator",
        id: clipId,
        start,
        duration,
        enabled: true,
        effects: [opacityEffect()],
        markers: [],
        generatorId: ADJUSTMENT_GENERATOR,
        params: {},
      });
      sortClips(track);
    },
  };
}

/**
 * Anpassungsclip direkt UNTER der Spur `aboveTrackId` (z. B. Hintergrund-Unschärfe unter einer
 * Bildschirm-Karte – darüber würde er die Karte mit verändern): auf einer freien Videospur zwischen
 * Hauptspur und dieser Spur, sonst auf einer neuen Spur unmittelbar darunter. `effects` = fertige
 * Effekt-Instanzen (Deckkraft eingeschlossen).
 */
export function insertAdjustmentBelow(
  sequenceId: string,
  aboveTrackId: string,
  at: number,
  duration: number,
  clipId: string,
  effects: EffectInstance[],
): EditCommand {
  return {
    labelKey: "commands.insertAdjustment",
    apply(draft) {
      const seq = draft.sequences[sequenceId];
      if (!seq) return;
      const above = seq.tracks.findIndex((t) => t.id === aboveTrackId);
      const main = mainTrack(seq);
      const mainIndex = main ? seq.tracks.indexOf(main) : -1;
      if (above <= mainIndex) return;
      const start = Math.max(0, snapToFrame(at, seq.format.frameRate));
      const end = start + duration;
      let track = seq.tracks
        .slice(mainIndex + 1, above)
        .reverse()
        .find((t) => t.kind === "video" && !t.locked && isFree(t, start, end));
      track ??= addTrack(seq, "video", above);
      track.clips.push({
        type: "generator",
        id: clipId,
        start,
        duration,
        enabled: true,
        effects,
        markers: [],
        generatorId: ADJUSTMENT_GENERATOR,
        params: {},
      });
      sortClips(track);
    },
  };
}
