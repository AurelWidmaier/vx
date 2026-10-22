/**
 * Untertitel-Dateien lesen: SRT und WebVTT (nur Zeiten + Text; Formatierung wie <i> fällt weg).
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
