import type {
  Clip,
  MediaAsset,
  ProjectFile,
  Sequence,
  SpeedPoint,
  TimeMap,
  Track,
  TrackKind,
  FrameBlend,
} from "@vx/shared-types";
import { current, isDraft } from "immer";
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
import { clipEnd, isAdjustmentClip, mainTrack, rippleAll } from "./timeline";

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

const isEmbedded = (c: Clip) => c.type === "media" && c.embedded === true;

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

function newTrack(seq: Sequence, kind: TrackKind): Track {
  const count = seq.tracks.filter((t) => t.kind === kind).length;
  const track: Track = {
    id: newId("t"),
    kind,
    name: `${kind === "video" ? "Video" : "Audio"} ${count + 1}`,
    muted: false,
    locked: false,
    hidden: false,
    clips: [],
    transitions: [],
    effects: [],
  };
  const last = seq.tracks.map((t) => t.kind).lastIndexOf(kind);
  seq.tracks.splice(last === -1 ? seq.tracks.length : last + 1, 0, track);
  return track;
}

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
 * Beseitigt Überlappungen außerhalb der Hauptspur: Clips aus `moved` (sonst der spätere) weichen
 * auf eine freie oder neue Spur gleicher Art aus.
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
        seq.tracks.find(
          (t) =>
            t !== main &&
            t.kind === track.kind &&
            !t.locked &&
            fits(t, evict.start, clipEnd(evict)),
        ) ?? newTrack(seq, track.kind);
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
  // Leer gewordene Spuren verschwinden (wie in CapCut); die Hauptspur bleibt immer.
  const main = mainTrack(seq);
  seq.tracks = seq.tracks.filter((t) => t === main || t.clips.length > 0);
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
      if (!primary) return;
      const target = seq.tracks.find(
        (t) => t.id === p.targetTrackId && t.kind === primary.track.kind,
      );
      const moved = new Set(p.clipIds);

      // Neue Startzeiten (bildgenau, nicht vor 0). Die Gruppe bewegt sich als Ganzes.
      const minStart = Math.min(...p.clipIds.map((id) => locate(seq, id)?.clip.start ?? Infinity));
      const delta = Math.max(-minStart, snapToFrame(p.delta, rate));

      // Angefassten Clip ggf. auf eine andere Spur legen.
      // Anpassungsclips wirken auf alles darunter und gehören nie auf die Hauptspur.
      const allowed = target && !(target === main && isAdjustmentClip(primary.clip));
      const destination = allowed && !target.locked ? target : primary.track;
      if (destination !== primary.track) {
        primary.track.clips.splice(primary.track.clips.indexOf(primary.clip), 1);
        destination.clips.push(primary.clip);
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
      for (const id of p.clipIds) {
        const found = locate(seq, id);
        if (found && !reordered.has(id)) found.clip.start += delta;
      }

      if (toMain) {
        const moving = primary.clip;
        // Einsortieren nach der neuen linken Kante: Sie muss die Mitte eines Nachbarn überqueren.
        const newStart = moving.start + delta;
        const others = main.clips.filter((c) => c !== moving);
        let index = others.findIndex((c) => c.start + c.duration / 2 > newStart);
        if (index === -1) index = others.length;
        others.splice(index, 0, moving);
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
    const { map, sourceIn } = mapOf(clip);
    const limit = sourceDurationLimit(project, clip);
    // Eingebetteter Ton: Nachbarn auf seiner (unsichtbaren) Spur begrenzen nicht, er weicht aus.
    // Anpassungsclips lassen sich frei verlängern; ein überdeckter Nachbar weicht auf eine andere Spur.
    const free = isAdjustmentClip(clip);
    const rippling = groupRipples || isEmbedded(clip) || free;
    const index = track.clips.indexOf(clip);
    // Wie weit der Clip höchstens wachsen darf: bis zum Quellende bzw. bis Quelle 0. Welche
    // Grenze gilt, hängt an der Richtung – umgekehrt holt die rechte Kante frühere Quelle.
    const reversed = clip.type === "media" && clip.reversed === true;
    const growsSourceEnd = (edge === "end") !== reversed;
    let maxGrow = Infinity;
    if (growsSourceEnd && Number.isFinite(limit)) {
      maxGrow = durationForSpan(map, clip.duration, limit - sourceIn) - clip.duration;
    } else if (!growsSourceEnd && map.kind !== "freeze" && clip.type === "media") {
      // (Clips ohne Quelle – Anpassung, Text – haben keinen Quellanfang, der begrenzt.)
      // Das andere Quellende bleibt fest (bei Speed Ramp skaliert die Kurve mit).
      const sourceEnd = sourceIn + sourceSpan(map, clip.duration);
      maxGrow = durationForSpan(map, clip.duration, sourceEnd) - clip.duration;
    }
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
  // Richtung 0 auf ganze Frames runden: so bleibt jede Grenze eingehalten.
  return d >= 0 ? floorToFrame(d, rate) : -floorToFrame(-d, rate);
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
        // Speed Ramp: die Kurve skaliert mit (Quellstrecke im Verhältnis der Längen).
        const before = clip.duration;
        const span = clip.type === "media" ? sourceSpan(clip.timeMap, before) : 0;
        if (p.edge === "end") {
          clip.duration += d;
        } else {
          clip.start += d;
          clip.duration -= d;
        }
        // Umgekehrt: die linke Kante ist das Quellende, die rechte der Quellanfang.
        const sourceStartMoves =
          clip.type === "media" && (p.edge === "start") !== (clip.reversed === true);
        if (clip.type === "media" && clip.timeMap.kind === "curve" && before > 0) {
          const next = (span * clip.duration) / before;
          if (sourceStartMoves)
            clip.sourceIn = Math.max(0, clip.sourceIn + span - Math.round(next));
          clip.timeMap = withSourceSpan(clip.timeMap, next);
        } else if (clip.type === "media" && sourceStartMoves) {
          // Quellende bleibt; neuer Quellanfang = Ende minus Quellstrecke der neuen Länge.
          const sourceEnd = clip.sourceIn + span;
          clip.sourceIn = Math.max(0, sourceEnd - sourceSpan(clip.timeMap, clip.duration));
        }
      }
      // Ein verlängerter Anpassungsclip bleibt liegen; was er überdeckt, weicht aus („bewegt“ =
      // die anderen Clips seiner Spur, die bei Überlappung den Platz räumen).
      const others = isAdjustmentClip(found.clip)
        ? new Set(found.track.clips.filter((c) => c !== found.clip).map((c) => c.id))
        : new Set<string>();
      normalize(seq, p.magnetic, others);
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
