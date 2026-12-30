import type {
  Clip,
  MediaAsset,
  ProjectFile,
  Sequence,
  SpeedPoint,
  TimeMap,
  Track,
  FrameBlend,
} from "@vx/shared-types";
import { current, isDraft, original } from "immer";
import type { EditCommand } from "../command";
import { newId } from "../new-project";
import { FLICKS_PER_SECOND, floorToFrame, frameToFlicks, snapToFrame } from "../time";
import {
  MAX_CURVE_SPEED,
  MIN_CURVE_SPEED,
  clipSourceAt,
  durationFor,
  durationForSpan,
  sourceAt,
  sourceSpan,
  splitCurve,
  withSourceSpan,
} from "../timemap";
import { addTrack, clipEnd, isSourceless, mainTrack, rippleAll } from "./timeline";

// Bearbeitungsbefehle für vorhandene Clips: verschieben, trimmen, teilen, löschen.
//
// Zentrale Regel der magnetischen Hauptspur: Nach jeder Änderung rücken ihre Clips lückenlos
// ab 0 zusammen (Reihenfolge bleibt). Verknüpfte Clips (gleiche `linkGroup`) wandern um denselben
// Betrag mit. Entstehen dadurch Überlappungen auf anderen Spuren, weicht der verschobene Clip auf
// eine freie bzw. neue Spur derselben Art aus. So bleibt das Modell immer gültig.

type Located = { clip: Clip; track: Track };

function locate(seq: Sequence, clipId: string): Located | undefined {
  for (const track of seq.tracks) {
    const clip = track.clips.find((c) => c.id === clipId);
    if (clip) return { clip, track };
  }
  return undefined;
}

export const isEmbedded = (c: Clip) => c.type === "media" && c.embedded === true;

/**
 * Verknüpfte Partner eines Clips. `linked = false` („Verknüpfen“ aus): nur eingebetteter Ton bzw.
 * sein Videoclip – der eingebettete Ton ist Teil des Clips und bleibt immer deckungsgleich.
 */
function partners(seq: Sequence, clip: Clip, linked = true): Located[] {
  if (!clip.linkGroup) return [];
  const out: Located[] = [];
  for (const track of seq.tracks) {
    for (const c of track.clips) {
      if (c.id === clip.id || c.linkGroup !== clip.linkGroup) continue;
      if (linked || isEmbedded(c) || isEmbedded(clip)) out.push({ clip: c, track });
    }
  }
  return out;
}

/** Clip-IDs inklusive verknüpfter Partner (bei `linked = false` nur eingebetteter Ton). */
export function withLinked(seq: Sequence, ids: string[], linked = true): string[] {
  const all = new Set(ids);
  for (const id of ids) {
    const found = locate(seq, id);
    if (found) for (const p of partners(seq, found.clip, linked)) all.add(p.clip.id);
  }
  return [...all];
}

const sortTrack = (t: Track) => t.clips.sort((a, b) => a.start - b.start);

const fits = (t: Track, start: number, end: number, except?: string) =>
  t.clips.every((c) => c.id === except || clipEnd(c) <= start || c.start >= end);

/** Hauptspur lückenlos machen; Partner wandern mit. */
export function compactMain(seq: Sequence): void {
  const main = mainTrack(seq);
  if (!main) return;
  sortTrack(main);
  let cursor = 0;
  for (const clip of main.clips) {
    const delta = cursor - clip.start;
    if (delta !== 0) {
      for (const p of partners(seq, clip)) p.clip.start += delta;
      clip.start = cursor;
    }
    cursor += clip.duration;
  }
}

/**
 * Beseitigt Überlappungen außerhalb der Hauptspur: Clips aus `moved` (sonst der spätere) weichen auf
 * die nächste freie Spur gleicher Art aus (Video: zuerst darüber), sonst auf eine neue direkt daneben –
 * so bleibt die Ebenen-Reihenfolge so nah wie möglich am Gewollten.
 */
export function resolveOverlaps(seq: Sequence, moved: Set<string>, skip?: Track): void {
  const main = mainTrack(seq);
  for (let ti = 0; ti < seq.tracks.length; ti++) {
    const track = seq.tracks[ti];
    if (track === skip) continue;
    sortTrack(track);
    for (let i = 1; i < track.clips.length; i++) {
      const prev = track.clips[i - 1];
      const cur = track.clips[i];
      if (cur.start >= clipEnd(prev)) continue;
      // Eingebetteter Ton ist auf seiner Spur unsichtbar – er weicht zuerst aus, damit sichtbare
      // Clips nie wegen etwas springen, das man nicht sieht.
      const evict =
        isEmbedded(prev) !== isEmbedded(cur)
          ? isEmbedded(prev)
            ? prev
            : cur
          : moved.has(prev.id) && !moved.has(cur.id)
            ? prev
            : cur;
      track.clips.splice(track.clips.indexOf(evict), 1);
      const target =
        [...seq.tracks.slice(ti + 1), ...seq.tracks.slice(0, ti).reverse()].find(
          (t) =>
            t !== main &&
            t.kind === track.kind &&
            !t.locked &&
            fits(t, evict.start, clipEnd(evict)),
        ) ?? addTrack(seq, track.kind, ti + 1);
      target.clips.push(evict);
      sortTrack(target);
      i = 0; // Spur neu prüfen
    }
  }
}

function normalize(seq: Sequence, magnetic: boolean, moved: Set<string>): void {
  if (magnetic) compactMain(seq);
  // Ohne Magnet ist die Hauptspur eine normale Spur und muss ebenfalls überlappungsfrei werden.
  resolveOverlaps(seq, moved, magnetic ? mainTrack(seq) : undefined);
  for (const t of seq.tracks) sortTrack(t);
  // Durch diese Bearbeitung leer gewordene Spuren verschwinden; die Hauptspur und Spuren, die schon
  // vorher leer waren (bewusst angelegt), bleiben.
  const before = isDraft(seq) ? original(seq) : undefined;
  const keep = new Set(before?.tracks.filter((t) => t.clips.length === 0).map((t) => t.id));
  const main = mainTrack(seq);
  seq.tracks = seq.tracks.filter((t) => t === main || t.clips.length > 0 || keep.has(t.id));
}

// ---------------------------------------------------------------------------
// Verschieben
// ---------------------------------------------------------------------------

export interface MoveParams {
  sequenceId: string;
  /** Alle zu bewegenden Clips (inkl. Partner). */
  clipIds: string[];
  /** Der angefasste Clip – bestimmt Zielspur und Einfügepunkt. */
  primaryId: string;
  /** Zeitversatz in Flicks (bereits eingerastet). */
  delta: number;
  /** Zielspur für den angefassten Clip (gleiche Art); `null` = bleibt. */
  targetTrackId: string | null;
  /** Statt `targetTrackId`: neue Spur an dieser Stelle in `sequence.tracks`. */
  newTrackAt?: number;
  /**
   * Zeit unter dem Mauszeiger: auf der magnetischen Hauptspur wird dort einsortiert (vor bzw. hinter
   * die Mitte des Nachbarn). Fehlt sie, zählt die neue linke Kante.
   */
  insertAt?: number;
  magnetic: boolean;
}

export function moveClips(p: MoveParams): EditCommand {
  return {
    labelKey: "commands.moveClips",
    apply(draft) {
      const seq = draft.sequences[p.sequenceId];
      if (!seq) return;
      const rate = seq.format.frameRate;
      const main = mainTrack(seq);
      const primary = locate(seq, p.primaryId);
      if (!primary || primary.track.locked) return;
      const kind = primary.track.kind;
      // Clips auf gesperrten Spuren bleiben liegen, auch wenn sie mit ausgewählt sind.
      const items = p.clipIds
        .map((id) => locate(seq, id))
        .filter((f): f is Located => f !== undefined && !f.track.locked);
      const moved = new Set(items.map((f) => f.clip.id));

      // Neue Startzeiten (bildgenau, nicht vor 0). Die Gruppe bewegt sich als Ganzes.
      const minStart = Math.min(...items.map((f) => f.clip.start));
      const delta = Math.max(-minStart, snapToFrame(p.delta, rate));

      const lift = (f: Located, to: Track) => {
        if (to === f.track) return;
        f.track.clips.splice(f.track.clips.indexOf(f.clip), 1);
        to.clips.push(f.clip);
      };
      // Clips ohne Quelle (Text, Effekte) wirken auf alles darunter und gehören nie auf die Hauptspur.
      const target = seq.tracks.find(
        (t) =>
          t.id === p.targetTrackId &&
          t.kind === kind &&
          !t.locked &&
          !(t === main && isSourceless(primary.clip)),
      );
      let destination = primary.track;
      if (p.newTrackAt !== undefined) {
        destination = addTrack(seq, kind, p.newTrackAt);
        for (const f of items) if (f.track === primary.track) lift(f, destination);
      } else if (target && target !== primary.track) {
        destination = target;
        // Mehrfachauswahl: alle Clips derselben Art wechseln um gleich viele Spuren.
        const lanes = seq.tracks.filter((t) => t.kind === kind);
        const shift = lanes.indexOf(target) - lanes.indexOf(primary.track);
        for (const f of items) {
          if (f.track.kind !== kind || isEmbedded(f.clip)) continue;
          const lowest = kind === "video" && isSourceless(f.clip) ? 1 : 0;
          const index = Math.min(
            lanes.length - 1,
            Math.max(lowest, lanes.indexOf(f.track) + shift),
          );
          if (!lanes[index].locked) lift(f, lanes[index]);
        }
      }
      const toMain = p.magnetic && main !== undefined && destination === main;

      // Auf der magnetischen Hauptspur zählt nur die Reihenfolge; Positionen ergeben sich beim
      // Zusammenrücken (Partner wandern dort mit). Alle anderen Clips bewegen sich um `delta`.
      const reordered = new Set<string>();
      if (toMain) {
        for (const c of main.clips) {
          reordered.add(c.id);
          for (const pt of partners(seq, c)) reordered.add(pt.clip.id);
        }
      }
      for (const { clip } of items) if (!reordered.has(clip.id)) clip.start += delta;

      if (toMain) {
        sortTrack(main);
        const block = main.clips.filter((c) => moved.has(c.id));
        const others = main.clips.filter((c) => !moved.has(c.id));
        // Ohne Mausposition nach der neuen linken Kante einsortieren.
        const at = p.insertAt ?? block[0].start + delta;
        let index = others.findIndex((c) => c.start + c.duration / 2 > at);
        if (index === -1) index = others.length;
        others.splice(index, 0, ...block);
        // Positionen in der neuen Reihenfolge setzen (Partner wandern mit); späteres Sortieren
        // nach Startzeit bestätigt dann nur noch diese Reihenfolge.
        let cursor = 0;
        for (const c of others) {
          const d = cursor - c.start;
          for (const pt of partners(seq, c)) pt.clip.start += d;
          c.start = cursor;
          cursor += c.duration;
        }
        main.clips = others;
      }
      normalize(seq, p.magnetic, moved);
    },
  };
}

// ---------------------------------------------------------------------------
// Trimmen
// ---------------------------------------------------------------------------

export type Edge = "start" | "end";

function sourceDurationLimit(project: ProjectFile, clip: Clip): number {
  if (clip.type !== "media") return Infinity;
  const asset = project.media[clip.mediaId] as MediaAsset | undefined;
  if (!asset || asset.kind === "image") return Infinity; // Standbilder beliebig lang
  if (clip.timeMap.kind === "freeze") return Infinity; // eingefrorenes Bild ebenso
  return asset.info.duration;
}

/** Zeitabbildung eines Clips (Clips ohne Quelle: Tempo 1 ab 0). */
const mapOf = (c: Clip): { map: TimeMap; sourceIn: number } =>
  c.type === "media"
    ? { map: c.timeMap, sourceIn: c.sourceIn }
    : { map: { kind: "constant", speed: 1 }, sourceIn: 0 };

/**
 * Wie weit ein Clip an einer Kante höchstens wachsen darf: bis zum Quellende bzw. bis Quelle 0. Welche
 * Grenze gilt, hängt an der Richtung – umgekehrt holt die rechte Kante frühere Quelle.
 */
function maxGrowth(project: ProjectFile, clip: Clip, edge: Edge): number {
  if (clip.type !== "media") return Infinity; // Anpassung, Text: kein Quellanfang, der begrenzt
  const { map, sourceIn } = mapOf(clip);
  const limit = sourceDurationLimit(project, clip);
  const growsSourceEnd = (edge === "end") !== (clip.reversed === true);
  if (growsSourceEnd) {
    return Number.isFinite(limit)
      ? durationForSpan(map, clip.duration, limit - sourceIn) - clip.duration
      : Infinity;
  }
  if (map.kind === "freeze") return Infinity;
  // Das andere Quellende bleibt fest (bei Speed Ramp skaliert die Kurve mit).
  const sourceEnd = sourceIn + sourceSpan(map, clip.duration);
  return durationForSpan(map, clip.duration, sourceEnd) - clip.duration;
}

/** Richtung 0 auf ganze Bilder runden: so bleibt jede Grenze eingehalten. */
const towardZero = (d: number, rate: Sequence["format"]["frameRate"]) =>
  d >= 0 ? floorToFrame(d, rate) : -floorToFrame(-d, rate);

/** Kante eines Clips im Entwurf um `d` versetzen (ohne Prüfung, ohne Nachbarn). */
function trimInDraft(clip: Clip, edge: Edge, d: number): void {
  // Speed Ramp: die Kurve skaliert mit (Quellstrecke im Verhältnis der Längen).
  const before = clip.duration;
  const span = clip.type === "media" ? sourceSpan(clip.timeMap, before) : 0;
  if (edge === "end") {
    clip.duration += d;
  } else {
    clip.start += d;
    clip.duration -= d;
  }
  if (clip.type !== "media") return;
  // Umgekehrt: die linke Kante ist das Quellende, die rechte der Quellanfang.
  const sourceStartMoves = (edge === "start") !== (clip.reversed === true);
  if (clip.timeMap.kind === "curve" && before > 0) {
    const next = (span * clip.duration) / before;
    if (sourceStartMoves) clip.sourceIn = Math.max(0, clip.sourceIn + span - Math.round(next));
    clip.timeMap = withSourceSpan(clip.timeMap, next);
  } else if (sourceStartMoves) {
    // Quellende bleibt; neuer Quellanfang = Ende minus Quellstrecke der neuen Länge.
    const sourceEnd = clip.sourceIn + span;
    clip.sourceIn = Math.max(0, sourceEnd - sourceSpan(clip.timeMap, clip.duration));
  }
}

/**
 * Begrenzt einen Trim-Versatz so, dass Clip und Partner gültig bleiben: mindestens ein Frame lang,
 * nicht über Quellanfang/-ende hinaus, auf freien Spuren nicht in den Nachbarn hinein.
 * Wird auch von der Timeline-Vorschau benutzt.
 */
export function clampTrim(
  project: ProjectFile,
  seq: Sequence,
  clipId: string,
  edge: Edge,
  delta: number,
  magnetic: boolean,
  linked = true,
): number {
  const rate = seq.format.frameRate;
  const frame = frameToFlicks(1, rate);
  const main = mainTrack(seq);
  const found = locate(seq, clipId);
  if (!found) return 0;
  let d = snapToFrame(delta, rate);
  // Hängt der Clip (oder sein Partner) an der magnetischen Hauptspur, rückt beim Trimmen alles
  // Spätere nach – dann begrenzen Nachbarn auf anderen Spuren nicht.
  const group = [found, ...partners(seq, found.clip, linked)];
  const groupRipples = magnetic && group.some((g) => g.track === main);
  for (const { clip, track } of group) {
    // Eingebetteter Ton: Nachbarn auf seiner (unsichtbaren) Spur begrenzen nicht, er weicht aus.
    // Anpassungsclips lassen sich frei verlängern; ein überdeckter Nachbar weicht auf eine andere Spur.
    const free = isSourceless(clip);
    const rippling = groupRipples || isEmbedded(clip) || free;
    const index = track.clips.indexOf(clip);
    const maxGrow = maxGrowth(project, clip, edge);
    if (edge === "end") {
      d = Math.max(d, frame - clip.duration); // min. 1 Frame
      d = Math.min(d, maxGrow);
      const next = track.clips[index + 1] as Clip | undefined;
      if (!rippling && next) d = Math.min(d, next.start - clipEnd(clip));
    } else {
      d = Math.min(d, clip.duration - frame);
      d = Math.max(d, -maxGrow);
      const prev = track.clips[index - 1] as Clip | undefined;
      // Auf der magnetischen Hauptspur rückt beim Verlängern nach links alles Spätere nach.
      if (!rippling) d = Math.max(d, -(clip.start - (prev ? clipEnd(prev) : 0)));
      if (free) d = Math.max(d, -clip.start);
    }
  }
  return towardZero(d, rate);
}

export interface TrimParams {
  sequenceId: string;
  clipId: string;
  edge: Edge;
  delta: number;
  magnetic: boolean;
  /** „Verknüpfen“ an: Partner werden mitgetrimmt (eingebetteter Ton immer). */
  linked?: boolean;
}

/** Trimmt eine Kante; verknüpfte Clips werden genauso getrimmt. */
export function trimClip(p: TrimParams): EditCommand {
  return {
    labelKey: "commands.trimClip",
    apply(draft) {
      const seq = draft.sequences[p.sequenceId];
      if (!seq) return;
      const linked = p.linked ?? true;
      const d = clampTrim(draft, seq, p.clipId, p.edge, p.delta, p.magnetic, linked);
      const found = locate(seq, p.clipId);
      if (d === 0 || !found) return;
      for (const { clip } of [found, ...partners(seq, found.clip, linked)]) {
        trimInDraft(clip, p.edge, d);
      }
      // Ein verlängerter Anpassungsclip bleibt liegen; was er überdeckt, weicht aus („bewegt“ =
      // die anderen Clips seiner Spur, die bei Überlappung den Platz räumen).
      const others = isSourceless(found.clip)
        ? new Set(found.track.clips.filter((c) => c !== found.clip).map((c) => c.id))
        : new Set<string>();
      normalize(seq, p.magnetic, others);
    },
  };
}

// ---------------------------------------------------------------------------
// Rollen, Slip, Slide (Profi-Trimmen: die Gesamtlänge bleibt)
// ---------------------------------------------------------------------------

const groupOf = (seq: Sequence, f: Located, linked: boolean) => [
  f,
  ...partners(seq, f.clip, linked),
];

/** Kante ± `d`, sodass jeder Clip der Gruppe gültig bleibt (Quelle, mindestens ein Bild). */
function clampEdge(
  project: ProjectFile,
  seq: Sequence,
  group: Located[],
  edge: Edge,
  d: number,
): number {
  const frame = frameToFlicks(1, seq.format.frameRate);
  for (const { clip } of group) {
    const grow = maxGrowth(project, clip, edge);
    d =
      edge === "end"
        ? Math.min(Math.max(d, frame - clip.duration), grow)
        : Math.max(Math.min(d, clip.duration - frame), -grow);
  }
  return d;
}

/** Direkter Nachbar (ohne Lücke) auf derselben Spur. */
export function neighborOf(seq: Sequence, clipId: string, side: Edge): Clip | undefined {
  const f = locate(seq, clipId);
  if (!f) return undefined;
  return f.track.clips.find((c) =>
    side === "end" ? c.start === clipEnd(f.clip) : clipEnd(c) === f.clip.start,
  );
}

/** Erlaubter Versatz beim Rollen des Schnitts zwischen `leftId` und seinem rechten Nachbarn. */
export function clampRoll(
  project: ProjectFile,
  seq: Sequence,
  leftId: string,
  delta: number,
  linked = true,
): number {
  const left = locate(seq, leftId);
  const next = left && neighborOf(seq, leftId, "end");
  const right = next && locate(seq, next.id);
  if (!left || !right || left.track.locked) return 0;
  const rate = seq.format.frameRate;
  let d = snapToFrame(delta, rate);
  d = clampEdge(project, seq, groupOf(seq, left, linked), "end", d);
  d = clampEdge(project, seq, groupOf(seq, right, linked), "start", d);
  return towardZero(d, rate);
}

export interface RollParams {
  sequenceId: string;
  /** Clip links vom Schnitt; der rechte ist sein direkter Nachbar. */
  leftId: string;
  delta: number;
  linked?: boolean;
}

/** Rollen: der Schnitt zwischen zwei Clips wandert, alles andere bleibt liegen. */
export function rollEdit(p: RollParams): EditCommand {
  return {
    labelKey: "commands.rollEdit",
    apply(draft) {
      const seq = draft.sequences[p.sequenceId];
      if (!seq) return;
      const linked = p.linked ?? true;
      const d = clampRoll(draft, seq, p.leftId, p.delta, linked);
      const left = locate(seq, p.leftId);
      const next = neighborOf(seq, p.leftId, "end");
      const right = next && locate(seq, next.id);
      if (d === 0 || !left || !right) return;
      const [a, b] = [groupOf(seq, left, linked), groupOf(seq, right, linked)];
      for (const { clip } of a) trimInDraft(clip, "end", d);
      for (const { clip } of b) trimInDraft(clip, "start", d);
      // Extrahierter Ton kann auf seiner Spur andere Nachbarn haben als das Bild.
      resolveOverlaps(seq, new Set([...a, ...b].map((f) => f.clip.id)), left.track);
    },
  };
}

/**
 * Erlaubter Slip in Quellzeit (Flicks, positiv = späterer Ausschnitt) für Clip und Partner. Standbilder,
 * Fotos und Clips ohne Quelle haben nichts zu verschieben (0).
 */
export function clampSlip(
  project: ProjectFile,
  seq: Sequence,
  clipId: string,
  delta: number,
  linked = true,
): number {
  const found = locate(seq, clipId);
  if (!found || found.track.locked) return 0;
  let d = Math.round(delta);
  for (const { clip } of groupOf(seq, found, linked)) {
    const limit = sourceDurationLimit(project, clip);
    if (clip.type !== "media" || !Number.isFinite(limit)) return 0;
    const room = limit - clip.sourceIn - sourceSpan(clip.timeMap, clip.duration);
    d = Math.max(-clip.sourceIn, Math.min(d, Math.max(0, Math.floor(room))));
  }
  return d === 0 ? 0 : d; // kein −0
}

/** Slip: anderer Ausschnitt der Quelle, Lage und Länge des Clips bleiben. */
export function slipClip(p: {
  sequenceId: string;
  clipId: string;
  /** Versatz in Quellzeit (Flicks), positiv = späterer Ausschnitt. */
  delta: number;
  linked?: boolean;
}): EditCommand {
  return {
    labelKey: "commands.slipClip",
    apply(draft) {
      const seq = draft.sequences[p.sequenceId];
      const found = seq && locate(seq, p.clipId);
      if (!seq || !found) return;
      const linked = p.linked ?? true;
      const d = clampSlip(draft, seq, p.clipId, p.delta, linked);
      if (d === 0) return;
      for (const { clip } of groupOf(seq, found, linked)) {
        if (clip.type === "media") clip.sourceIn += d;
      }
    },
  };
}

/** Erlaubter Slide-Versatz: die Nachbarn müssen die Bewegung ausgleichen können. */
export function clampSlide(
  project: ProjectFile,
  seq: Sequence,
  clipId: string,
  delta: number,
  linked = true,
): number {
  const found = locate(seq, clipId);
  const prev = neighborOf(seq, clipId, "start");
  const next = neighborOf(seq, clipId, "end");
  const left = prev && locate(seq, prev.id);
  const right = next && locate(seq, next.id);
  if (!found || found.track.locked || !left || !right) return 0;
  const rate = seq.format.frameRate;
  let d = snapToFrame(delta, rate);
  d = clampEdge(project, seq, groupOf(seq, left, linked), "end", d);
  d = clampEdge(project, seq, groupOf(seq, right, linked), "start", d);
  return towardZero(d, rate);
}

/**
 * Slide: der Clip wandert zwischen seinen Nachbarn; der linke wird länger bzw. kürzer, der rechte
 * gleicht aus. Braucht auf beiden Seiten einen direkt anliegenden Clip.
 */
export function slideClip(p: {
  sequenceId: string;
  clipId: string;
  delta: number;
  linked?: boolean;
}): EditCommand {
  return {
    labelKey: "commands.slideClip",
    apply(draft) {
      const seq = draft.sequences[p.sequenceId];
      const found = seq && locate(seq, p.clipId);
      if (!seq || !found) return;
      const linked = p.linked ?? true;
      const d = clampSlide(draft, seq, p.clipId, p.delta, linked);
      const prev = neighborOf(seq, p.clipId, "start");
      const next = neighborOf(seq, p.clipId, "end");
      const left = prev && locate(seq, prev.id);
      const right = next && locate(seq, next.id);
      if (d === 0 || !left || !right) return;
      const groups = {
        left: groupOf(seq, left, linked),
        clip: groupOf(seq, found, linked),
        right: groupOf(seq, right, linked),
      };
      for (const { clip } of groups.left) trimInDraft(clip, "end", d);
      for (const { clip } of groups.clip) clip.start += d;
      for (const { clip } of groups.right) trimInDraft(clip, "start", d);
      const moved = [...groups.left, ...groups.clip, ...groups.right].map((f) => f.clip.id);
      resolveOverlaps(seq, new Set(moved), found.track);
    },
  };
}

// ---------------------------------------------------------------------------
// Teilen
// ---------------------------------------------------------------------------

/**
 * Welche Clips ein Schnitt bei `t` trifft: die Auswahl (soweit sie `t` überdeckt), ohne Auswahl der
 * Clip der Hauptspur unter `t` – jeweils mit Partnern, ohne gesperrte Spuren.
 */
export function cutTargets(seq: Sequence, clipIds: string[], t: number, linked = true): string[] {
  const inside = (c: Clip) => c.start < t && clipEnd(c) > t;
  let ids = clipIds.filter((id) => {
    const f = locate(seq, id);
    return f !== undefined && inside(f.clip);
  });
  if (ids.length === 0) {
    const underHead = mainTrack(seq)?.clips.find(inside);
    ids = underHead ? [underHead.id] : [];
  }
  return withLinked(seq, ids, linked).filter((id) => {
    const f = locate(seq, id);
    return f !== undefined && inside(f.clip) && !f.track.locked;
  });
}

/** Teilt die Clips im Entwurf bei `t` (auf das Bildraster gerastet); liefert die Hälften. */
function splitInDraft(seq: Sequence, ids: string[], t: number): { left: Clip; right: Clip }[] {
  const newGroups = new Map<string, string>();
  const pieces: { left: Clip; right: Clip }[] = [];
  for (const id of ids) {
    const found = locate(seq, id);
    if (!found) continue;
    const { clip, track } = found;
    if (!(clip.start < t && clipEnd(clip) > t)) continue;
    // Immer-Drafts lassen sich nicht direkt klonen; erst den aktuellen Stand holen.
    const right = structuredClone(isDraft(clip) ? current(clip) : clip);
    const leftDuration = t - clip.start;
    right.id = newId("c");
    right.start = t;
    right.duration = clip.duration - leftDuration;
    right.effects = right.effects.map((e) => ({ ...e, id: newId("e") }));
    // Quellstelle der Schnittstelle (für Clip-Marker): Marker davor/danach in Abspielrichtung.
    let cut = leftDuration;
    let rightAbove = true; // rechte Hälfte = höhere Quellzeiten (vorwärts)
    if (right.type === "media" && clip.type === "media") {
      const span = sourceSpan(clip.timeMap, clip.duration);
      // Weg in Abspielrichtung bis zur Schnittstelle (vorwärts gerechnet)
      const offset =
        sourceAt(clip.timeMap, clip.sourceIn, clip.duration, leftDuration) - clip.sourceIn;
      if (clip.reversed) {
        // Umgekehrt: links liegt das Quellende, rechts der Quellanfang.
        right.sourceIn = clip.sourceIn;
        clip.sourceIn = clip.sourceIn + span - offset;
        cut = clip.sourceIn;
        rightAbove = false;
      } else {
        right.sourceIn = clip.sourceIn + offset;
        cut = right.sourceIn;
      }
      // Speed Ramp: jede Hälfte bekommt ihren Teil der Kurve (neu auf 0…1 normalisiert, in
      // Abspielrichtung – auch bei umgekehrten Clips).
      if (clip.timeMap.kind === "curve") {
        const xc = span > 0 ? offset / span : 0;
        if (xc > 1e-6 && xc < 1 - 1e-6) {
          const [l, r] = splitCurve(clip.timeMap.points, xc, () => newId("sp"));
          const frameBlend = clip.timeMap.frameBlend;
          clip.timeMap = { kind: "curve", points: l, frameBlend, sourceSpan: offset };
          right.timeMap = { kind: "curve", points: r, frameBlend, sourceSpan: span - offset };
        }
      }
    }
    // Clip-Marker ab der Schnittstelle wandern in die rechte Hälfte – keine doppelten IDs.
    // Mediaclips: Zeit = Quellzeit (bleibt). Ohne Quelle: Zeit ab Clipanfang (rechts verschieben).
    const toRight = (t: number) => (rightAbove ? t >= cut : t < cut);
    right.markers = right.markers
      .filter((m) => toRight(m.t))
      .map((m) => (right.type === "media" ? m : { ...m, t: m.t - leftDuration }));
    clip.markers = clip.markers.filter((m) => !toRight(m.t));
    if (clip.linkGroup) {
      const group = newGroups.get(clip.linkGroup) ?? newId("l");
      newGroups.set(clip.linkGroup, group);
      right.linkGroup = group;
    }
    clip.duration = leftDuration;
    track.clips.splice(track.clips.indexOf(clip) + 1, 0, right);
    pieces.push({ left: clip, right });
  }
  return pieces;
}

/**
 * Teilt Clips am Zeitpunkt `at`. Ohne Auswahl: den Clip der Hauptspur unter dem Abspielkopf.
 * Verknüpfte Clips werden mitgeteilt; die rechten Hälften bilden eine neue Verknüpfung.
 * `exact`: genau bei `at` schneiden statt auf die nächste Bildgrenze (Teilen-Werkzeug, stufenlos).
 */
export function splitClips(
  sequenceId: string,
  clipIds: string[],
  at: number,
  linked = true,
  exact = false,
): EditCommand {
  return {
    labelKey: "commands.splitClip",
    apply(draft) {
      const seq = draft.sequences[sequenceId];
      if (!seq) return;
      const t = exact ? Math.round(at) : snapToFrame(at, seq.format.frameRate);
      splitInDraft(seq, cutTargets(seq, clipIds, t, linked), t);
    },
  };
}

/** „Alle trennen“: jeden Clip unter `at` auf allen nicht gesperrten Spuren teilen. */
export function splitAll(sequenceId: string, at: number): EditCommand {
  return {
    labelKey: "commands.splitAll",
    apply(draft) {
      const seq = draft.sequences[sequenceId];
      if (!seq) return;
      const t = snapToFrame(at, seq.format.frameRate);
      const ids = seq.tracks
        .filter((tr) => !tr.locked)
        .flatMap((tr) => tr.clips.filter((c) => c.start < t && clipEnd(c) > t).map((c) => c.id));
      splitInDraft(seq, ids, t);
    },
  };
}

// ---------------------------------------------------------------------------
// Löschen
// ---------------------------------------------------------------------------

/**
 * Entfernt genau diese Clips (ohne Partner hinzuzunehmen). `ripple`: spätere Clips derselben Spur
 * rücken nach – auf der Hauptspur nur ohne Magnet nötig, mit Magnet schließt `compactMain` die Lücke.
 */
function removeInDraft(seq: Sequence, ids: Set<string>, ripple: boolean, magnetic: boolean) {
  const main = mainTrack(seq);
  // Mit Magnet wandern Partner von Hauptspur-Clips über `compactMain` mit – nicht doppelt verschieben.
  const mainGroups = new Set(
    magnetic ? (main?.clips.flatMap((c) => (c.linkGroup ? [c.linkGroup] : [])) ?? []) : [],
  );
  const followsMain = (c: Clip) => c.linkGroup !== undefined && mainGroups.has(c.linkGroup);
  for (const track of seq.tracks) {
    if (track.locked) continue;
    const removed = track.clips.filter((c) => ids.has(c.id));
    if (removed.length === 0) continue;
    track.clips = track.clips.filter((c) => !ids.has(c.id));
    if (ripple && (track !== main || !magnetic)) {
      // Von hinten nach vorn, damit frühere Lücken spätere Positionen nicht verfälschen.
      for (const gone of removed.sort((a, b) => b.start - a.start)) {
        for (const c of track.clips) {
          if (c.start >= clipEnd(gone) && (track === main || !followsMain(c)))
            c.start -= gone.duration;
        }
      }
    }
  }
  // Transitions, die auf gelöschte Clips zeigen, mit entfernen.
  for (const track of seq.tracks) {
    track.transitions = track.transitions.filter(
      (tr) => !ids.has(tr.fromClipId) && !ids.has(tr.toClipId),
    );
  }
  normalize(seq, magnetic, new Set());
}

/**
 * Löscht Clips samt Partnern. Auf der magnetischen Hauptspur schließt sich die Lücke immer;
 * mit `ripple` auch auf anderen Spuren (spätere Clips derselben Spur rücken nach).
 */
export function deleteClips(
  sequenceId: string,
  clipIds: string[],
  ripple: boolean,
  magnetic: boolean,
  linked = true,
): EditCommand {
  return {
    labelKey: ripple ? "commands.rippleDelete" : "commands.deleteClips",
    apply(draft) {
      const seq = draft.sequences[sequenceId];
      if (!seq) return;
      removeInDraft(seq, new Set(withLinked(seq, clipIds, linked)), ripple, magnetic);
    },
  };
}

/**
 * „Links/Rechts löschen“ (Q/W): die Ziel-Clips bei `at` teilen und die Hälfte links bzw. rechts
 * davon rippelnd entfernen – der Rest rückt nach, die Timeline bleibt lückenlos.
 */
export function deleteSide(
  sequenceId: string,
  clipIds: string[],
  at: number,
  side: "left" | "right",
  magnetic: boolean,
  linked = true,
): EditCommand {
  return {
    labelKey: side === "left" ? "commands.deleteLeft" : "commands.deleteRight",
    apply(draft) {
      const seq = draft.sequences[sequenceId];
      if (!seq) return;
      const t = snapToFrame(at, seq.format.frameRate);
      const pieces = splitInDraft(seq, cutTargets(seq, clipIds, t, linked), t);
      if (pieces.length === 0) return;
      const gone = pieces.map((p) => (side === "left" ? p.left : p.right).id);
      removeInDraft(seq, new Set(gone), true, magnetic);
    },
  };
}

// ---------------------------------------------------------------------------
// Geschwindigkeit
// ---------------------------------------------------------------------------

export const MIN_SPEED = 0.1;
export const MAX_SPEED = 100;

/**
 * Konstante Geschwindigkeit setzen (Reiter „Geschw.“). Der Quellbereich bleibt gleich, die Länge
 * folgt (auf ganze Bilder abgerundet, mindestens ein Bild); Keyframes und Clip-Marker liegen in
 * Quellzeit und bleiben am Bild. Partner (verknüpfter/eingebetteter Ton) bekommen dasselbe Tempo.
 * Magnetische Hauptspur: der Rest rückt nach; sonst weicht ein überlappender Clip aus.
 * `gesture`: Ziehen am Regler = ein Undo-Schritt.
 */
export function setClipSpeed(
  sequenceId: string,
  clipIds: string[],
  speed: number,
  magnetic: boolean,
  gesture?: string,
): EditCommand {
  return {
    labelKey: "commands.speed",
    mergeKey: gesture === undefined ? undefined : `speed:${clipIds.join(",")}:${gesture}`,
    apply(draft) {
      const seq = draft.sequences[sequenceId];
      if (!seq) return;
      const rate = seq.format.frameRate;
      const frame = frameToFlicks(1, rate);
      const target = Math.min(MAX_SPEED, Math.max(MIN_SPEED, speed));
      const ids = new Set(withLinked(seq, clipIds));
      const moved = new Set<string>();
      for (const track of seq.tracks) {
        if (track.locked) continue;
        for (const clip of track.clips) {
          if (!ids.has(clip.id) || clip.type !== "media") continue;
          if (clip.timeMap.kind === "constant" && clip.timeMap.speed === target) continue;
          if (clip.timeMap.kind === "freeze") continue; // Standbild hat kein Tempo
          // Quellbereich bleibt – auch beim Wechsel von einer Kurve zurück auf festes Tempo.
          const span = sourceSpan(clip.timeMap, clip.duration);
          clip.duration = Math.max(frame, floorToFrame(span / target, rate));
          clip.timeMap = { kind: "constant", speed: target };
          moved.add(clip.id);
        }
      }
      if (moved.size > 0) normalize(seq, magnetic, moved);
    },
  };
}

/** Neue Kurve eines Clips: Punkte (x = Anteil der Quellstrecke) und Herkunfts-Vorlage. */
export interface CurveInput {
  points: readonly SpeedPoint[];
  basePresetId?: string;
}

/**
 * Speed Ramp setzen (Vorlage wählen und jede Bearbeitung im Kurven-Editor). Der Quellbereich
 * bleibt, die Länge folgt der Kurve (auf ganze Bilder abgerundet, nie über das Quellende).
 * Partner bekommen dieselbe Kurve; Tonhöhe bleibt bei Kurven immer erhalten. `gesture` fasst eine
 * Zieh-Geste zu einem Undo-Schritt zusammen.
 */
export function setClipCurve(
  sequenceId: string,
  clipIds: string[],
  input: CurveInput,
  magnetic: boolean,
  gesture?: string,
): EditCommand {
  const points = [...input.points]
    .sort((a, b) => a.x - b.x)
    .map((p) => ({ ...p, speed: Math.min(MAX_CURVE_SPEED, Math.max(MIN_CURVE_SPEED, p.speed)) }));
  return {
    labelKey: "commands.speedCurve",
    mergeKey: gesture === undefined ? undefined : `curve:${clipIds.join(",")}:${gesture}`,
    apply(draft) {
      const seq = draft.sequences[sequenceId];
      if (!seq || points.length < 2) return;
      const rate = seq.format.frameRate;
      const frame = frameToFlicks(1, rate);
      const ids = new Set(withLinked(seq, clipIds));
      const moved = new Set<string>();
      for (const track of seq.tracks) {
        if (track.locked) continue;
        for (const clip of track.clips) {
          if (!ids.has(clip.id) || clip.type !== "media") continue;
          if (clip.timeMap.kind === "freeze") continue;
          const span = sourceSpan(clip.timeMap, clip.duration);
          const frameBlend = clip.timeMap.kind === "curve" ? clip.timeMap.frameBlend : "none";
          // Die Quellstrecke bleibt exakt (gespeichert); die Länge wird auf ganze Bilder gerundet
          // und die Kurve darauf gestaucht – sonst schrumpfte der Quellbereich mit jeder Bearbeitung.
          const map: TimeMap = {
            kind: "curve",
            points: points.map((p) => ({ ...p })),
            frameBlend,
            sourceSpan: span,
            ...(input.basePresetId !== undefined && { basePresetId: input.basePresetId }),
          };
          clip.timeMap = map;
          clip.duration = Math.max(frame, snapToFrame(durationFor(map, span), rate));
          moved.add(clip.id);
        }
      }
      if (moved.size > 0) normalize(seq, magnetic, moved);
    },
  };
}

/**
 * Zwischenbilder einer Speed Ramp: „Keine“ (nächstes Quellbild) oder „Mischen“ (Nachbarbilder
 * überblendet, wirkt nur bei Zeitlupe). Länge und Kurve bleiben; gilt auch für die Partner.
 */
export function setFrameBlend(
  sequenceId: string,
  clipIds: string[],
  frameBlend: FrameBlend,
): EditCommand {
  return {
    labelKey: "commands.frameBlend",
    apply(draft) {
      const seq = draft.sequences[sequenceId];
      if (!seq) return;
      const ids = new Set(withLinked(seq, clipIds));
      for (const track of seq.tracks) {
        if (track.locked) continue;
        for (const clip of track.clips) {
          if (!ids.has(clip.id) || clip.type !== "media" || clip.timeMap.kind !== "curve") continue;
          clip.timeMap.frameBlend = frameBlend;
        }
      }
    },
  };
}

// ---------------------------------------------------------------------------
// Einfrieren (Standbild)
// ---------------------------------------------------------------------------

/** Länge eines neuen Standbilds (wie in gängigen Editoren). */
export const FREEZE_DURATION_SECONDS = 3;

/** Videoclip, der bei `t` eingefroren werden kann (gewählt bzw. Hauptspur unter dem Kopf). */
export function freezeTarget(seq: Sequence, clipIds: string[], t: number): string | null {
  const inside = (c: Clip) => c.start <= t && clipEnd(c) > t;
  const ok = (f: Located | undefined) =>
    f !== undefined &&
    !f.track.locked &&
    f.clip.type === "media" &&
    f.clip.stream === "video" &&
    f.clip.timeMap.kind !== "freeze" &&
    inside(f.clip);
  const chosen = clipIds.map((id) => locate(seq, id)).find(ok);
  if (chosen) return chosen.clip.id;
  const main = mainTrack(seq);
  const under = main?.clips.find(inside);
  return under && ok({ clip: under, track: main as Track }) ? under.id : null;
}

/**
 * Einfrieren: der Videoclip wird am Zeitpunkt geteilt, dazwischen kommt ein Standbild des Bilds
 * dort (3 s, ohne Ton, gleiche Effekte), alles Spätere rückt auf allen Spuren nach. Steht der Kopf
 * am Clipanfang, wird nur davor eingefügt. Ein Undo-Schritt; liefert die ID des Standbilds.
 */
export function freezeFrame(
  sequenceId: string,
  clipId: string,
  at: number,
  magnetic: boolean,
): { command: EditCommand; freezeId: string } {
  const freezeId = newId("c");
  const command: EditCommand = {
    labelKey: "commands.freezeFrame",
    apply(draft) {
      const seq = draft.sequences[sequenceId];
      if (!seq) return;
      const rate = seq.format.frameRate;
      const t = snapToFrame(at, rate);
      const found = locate(seq, clipId);
      if (!found || found.clip.type !== "media") return;
      const clip = found.clip;
      if (!(clip.start <= t && clipEnd(clip) > t)) return;
      const source = clipSourceAt(clip, t - clip.start);
      // Kopie des Videoclips vor dem Teilen (Effekte bleiben, neue IDs; keine Marker/Verknüpfung).
      const base = structuredClone(isDraft(clip) ? current(clip) : clip);
      if (clip.start < t) splitInDraft(seq, withLinked(seq, [clip.id]), t);
      const duration = snapToFrame(FREEZE_DURATION_SECONDS * FLICKS_PER_SECOND, rate);
      rippleAll(seq, t, duration);
      // Kein Ton, keine Verknüpfung: ein Standbild steht für sich.
      const rest = { ...base };
      delete rest.linkGroup;
      if (rest.type === "media") delete rest.embedded;
      const still: Clip = {
        ...rest,
        id: freezeId,
        start: t,
        duration,
        enabled: true,
        effects: base.effects.map((e) => ({ ...e, id: newId("e") })),
        markers: [],
        sourceIn: source,
        timeMap: { kind: "freeze" },
        reversed: false,
      };
      found.track.clips.push(still);
      normalize(seq, magnetic, new Set([freezeId]));
    },
  };
  return { command, freezeId };
}

// ---------------------------------------------------------------------------
// Umkehren
// ---------------------------------------------------------------------------

/** Clips, die sich umkehren lassen: Medienclips mit Quelle (keine Standbilder, keine Bilder). */
function reversible(project: ProjectFile, clip: Clip): clip is MediaClipOf {
  if (clip.type !== "media" || clip.timeMap.kind === "freeze") return false;
  const asset = project.media[clip.mediaId] as MediaAsset | undefined;
  return asset !== undefined && asset.kind !== "image";
}

/** Sind alle umkehrbaren Clips der Auswahl schon umgekehrt? (Haken am Befehl) */
export function allReversed(project: ProjectFile, seq: Sequence, clipIds: string[]): boolean {
  const ids = new Set(clipIds);
  const clips = seq.tracks.flatMap((t) => t.clips).filter((c) => ids.has(c.id));
  const media = clips.filter((c) => reversible(project, c));
  return media.length > 0 && media.every((c) => c.type === "media" && c.reversed === true);
}

/**
 * Umkehren an/aus: derselbe Quellbereich läuft rückwärts, Lage und Länge bleiben. Verknüpfter und
 * eingebetteter Ton kehrt mit um. Ist schon alles umgekehrt, wird es wieder vorwärts.
 */
export function toggleReverse(sequenceId: string, clipIds: string[]): EditCommand {
  return {
    labelKey: "commands.reverse",
    apply(draft) {
      const seq = draft.sequences[sequenceId];
      if (!seq) return;
      const ids = new Set(withLinked(seq, clipIds));
      const on = !allReversed(draft, seq, [...ids]);
      for (const track of seq.tracks) {
        if (track.locked) continue;
        for (const clip of track.clips) {
          if (!ids.has(clip.id) || !reversible(draft, clip)) continue;
          if (on) clip.reversed = true;
          else delete clip.reversed;
        }
      }
    },
  };
}

// ---------------------------------------------------------------------------
// Aktivieren / Deaktivieren
// ---------------------------------------------------------------------------

/**
 * Clips aktivieren/deaktivieren (V). Deaktivierte Clips bleiben liegen, werden aber in Vorschau und
 * Export weder gezeigt noch gehört (`resolve()` überspringt sie). Ist einer aktiv, werden alle
 * deaktiviert, sonst alle aktiviert. Eingebetteter Ton folgt seinem Videoclip.
 */
export function toggleClipsEnabled(sequenceId: string, clipIds: string[]): EditCommand {
  return {
    labelKey: "commands.toggleClips",
    apply(draft) {
      const seq = draft.sequences[sequenceId];
      if (!seq) return;
      const clips = withLinked(seq, clipIds, false)
        .map((id) => locate(seq, id))
        .filter((f): f is Located => f !== undefined && !f.track.locked)
        .map((f) => f.clip);
      const enable = !clips.some((c) => c.enabled);
      for (const c of clips) c.enabled = enable;
    },
  };
}

// ---------------------------------------------------------------------------
// Ton im Videoclip (kombiniert) ↔ eigene Spur
// ---------------------------------------------------------------------------

type MediaClipOf = Extract<Clip, { type: "media" }>;

/** Verknüpfte Audioclips der Auswahl (Auswahl darf Video- oder Audioclips enthalten). */
function linkedAudio(seq: Sequence, clipIds: string[]): MediaClipOf[] {
  const ids = new Set(withLinked(seq, clipIds));
  return seq.tracks
    .filter((t) => t.kind === "audio")
    .flatMap((t) => t.clips)
    .filter((c): c is MediaClipOf => c.type === "media" && ids.has(c.id));
}

/**
 * „Audio extrahieren“: Ton aus dem Videoclip auf eine eigene, sichtbare Spur holen. Die Verknüpfung
 * bleibt (beide wandern beim Verschieben gemeinsam, wie verknüpfte Clips in Profi-Programmen);
 * unabhängig wird der Ton mit „Verknüpfen“ lösen (M3).
 */
export function extractAudio(sequenceId: string, clipIds: string[]): EditCommand {
  return {
    labelKey: "commands.extractAudio",
    apply(draft) {
      const seq = draft.sequences[sequenceId];
      if (!seq) return;
      for (const a of linkedAudio(seq, clipIds)) if (a.embedded) delete a.embedded;
    },
  };
}

/** „Audio wiederherstellen“: Ton wieder deckungsgleich an den Videopartner legen und einbetten. */
export function restoreAudio(sequenceId: string, clipIds: string[]): EditCommand {
  return {
    labelKey: "commands.restoreAudio",
    apply(draft) {
      const seq = draft.sequences[sequenceId];
      if (!seq) return;
      const moved = new Set<string>();
      for (const a of linkedAudio(seq, clipIds)) {
        if (a.embedded) continue;
        const video = seq.tracks
          .filter((t) => t.kind === "video")
          .flatMap((t) => t.clips)
          .find((c) => c.type === "media" && c.linkGroup === a.linkGroup);
        if (!video || video.type !== "media" || video.mediaId !== a.mediaId) continue;
        a.start = video.start;
        a.duration = video.duration;
        a.sourceIn = video.sourceIn;
        const timeMap = isDraft(video.timeMap) ? current(video.timeMap) : video.timeMap;
        a.timeMap = structuredClone(timeMap);
        a.embedded = true;
        moved.add(a.id);
      }
      // Der wiederhergestellte Ton kann auf seiner Spur andere Clips überlappen → er weicht aus.
      if (moved.size > 0) resolveOverlaps(seq, moved);
    },
  };
}

/** Enthält die Auswahl eingebetteten Ton? (Umschalter Extrahieren/Wiederherstellen) */
export function hasEmbeddedAudio(seq: Sequence, clipIds: string[]): boolean {
  return linkedAudio(seq, clipIds).some((a) => a.embedded === true);
}
