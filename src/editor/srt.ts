/**
 * Untertitel-Dateien lesen: SRT, WebVTT, LRC und ASS/SSA (nur Zeiten + Text; Formatierung fällt weg).
 * Zeiten in Sekunden – umgerechnet in Flicks wird erst im Befehl (auf ganze Bilder).
 */

export interface Cue {
  start: number;
  end: number;
  text: string;
}

/** „00:01:02,500“ / „01:02.500“ / „1:02:03.4“ → Sekunden; `null`, wenn ungültig. */
export function parseTimestamp(s: string): number | null {
  const m = /^(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?$/.exec(s.trim());
  if (!m) return null;
  const [, h, min, sec, frac] = m;
  const ms = frac ? Number(frac.padEnd(3, "0")) : 0;
  return Number(h ?? 0) * 3600 + Number(min) * 60 + Number(sec) + ms / 1000;
}

/** Text einer Zeile ohne Auszeichnungen (<i>, <b>, <font …>, {\an8}). */
function clean(line: string): string {
  return line
    .replace(/<[^>]*>/g, "")
    .replace(/\{\\[^}]*\}/g, "")
    .trim();
}

/** SRT oder WebVTT → Untertitel, nach Startzeit sortiert, leere entfallen. */
export function parseSubtitles(content: string): Cue[] {
  const text = content.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const cues: Cue[] = [];
  for (const block of text.split(/\n{2,}/)) {
    const lines = block.split("\n").filter((l) => l.trim() !== "");
    const i = lines.findIndex((l) => l.includes("-->"));
    if (i < 0) continue;
    const [a, b] = lines[i].split("-->");
    const start = parseTimestamp(a);
    // WebVTT: nach der Endzeit können Einstellungen folgen („line:90%“).
    const end = parseTimestamp(b.trim().split(/\s+/)[0] ?? "");
    if (start === null || end === null || end <= start) continue;
    const body = lines
      .slice(i + 1)
      .map(clean)
      .filter((l) => l !== "")
      .join("\n");
    if (body) cues.push({ start, end, text: body });
  }
  return cues.sort((x, y) => x.start - y.start);
}

/** Länge der letzten Zeile einer LRC-Datei (sie hat kein Ende), Sekunden. */
const LRC_LAST_SECONDS = 3;

const lines = (content: string) => content.replace(/\r\n?/g, "\n").split("\n");

/** LRC (Liedtexte): „[mm:ss.xx]Text“, mehrere Zeitmarken je Zeile möglich; Ende = nächste Zeile. */
export function parseLrc(content: string): Cue[] {
  const starts: { start: number; text: string }[] = [];
  for (const line of lines(content)) {
    const stamps = [...line.matchAll(/\[(\d+):(\d{1,2}(?:[.,]\d{1,3})?)\]/g)];
    if (stamps.length === 0) continue;
    const text = clean(line.replace(/\[[^\]]*\]/g, ""));
    for (const m of stamps) {
      starts.push({ start: Number(m[1]) * 60 + Number(m[2].replace(",", ".")), text });
    }
  }
  starts.sort((a, b) => a.start - b.start);
  return starts
    .map((s, i) => ({
      start: s.start,
      end: starts[i + 1]?.start ?? s.start + LRC_LAST_SECONDS,
      text: s.text,
    }))
    .filter((c) => c.text !== "" && c.end > c.start);
}

/** ASS/SSA: Zeilen „Dialogue:“ im Abschnitt [Events], Spalten laut „Format:“. */
export function parseAss(content: string): Cue[] {
  let format: string[] = [];
  let inEvents = false;
  const cues: Cue[] = [];
  for (const raw of lines(content)) {
    const line = raw.trim();
    if (line.startsWith("[")) {
      inEvents = line.toLowerCase() === "[events]";
      continue;
    }
    const colon = line.indexOf(":");
    if (!inEvents || colon < 0) continue;
    const kind = line.slice(0, colon).trim().toLowerCase();
    const rest = line.slice(colon + 1);
    if (kind === "format") {
      format = rest.split(",").map((f) => f.trim().toLowerCase());
      continue;
    }
    if (kind !== "dialogue" || format.length === 0) continue;
    // Der Text ist die letzte Spalte und darf Kommas enthalten.
    const parts = rest.split(",");
    const head = parts.slice(0, format.length - 1);
    const field = (name: string) => head[format.indexOf(name)]?.trim() ?? "";
    const start = parseTimestamp(field("start"));
    const end = parseTimestamp(field("end"));
    const body = parts
      .slice(format.length - 1)
      .join(",")
      .replace(/\{[^}]*\}/g, "")
      .replace(/\\[Nn]/g, "\n")
      .replace(/\\h/g, " ")
      .split("\n")
      .map(clean)
      .filter((l) => l !== "")
      .join("\n");
    if (start !== null && end !== null && end > start && body)
      cues.push({ start, end, text: body });
  }
  return cues.sort((a, b) => a.start - b.start);
}

/** Datei nach Endung lesen (srt, vtt, lrc, ass, ssa). */
export function parseSubtitleFile(name: string, content: string): Cue[] {
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  if (ext === "lrc") return parseLrc(content);
  if (ext === "ass" || ext === "ssa") return parseAss(content);
  return parseSubtitles(content);
}

/** Untertitel als SRT (für den Export). */
export function toSrt(cues: Cue[]): string {
  const ts = (s: number) => {
    const ms = Math.round(s * 1000);
    const h = Math.floor(ms / 3_600_000);
    const m = Math.floor((ms % 3_600_000) / 60_000);
    const sec = Math.floor((ms % 60_000) / 1000);
    const pad = (n: number, w = 2) => String(n).padStart(w, "0");
    return `${pad(h)}:${pad(m)}:${pad(sec)},${pad(ms % 1000, 3)}`;
  };
  return cues.map((c, i) => `${i + 1}\n${ts(c.start)} --> ${ts(c.end)}\n${c.text}\n`).join("\n");
}
