import {
  HIST_BINS,
  HUE_BINS,
  HUE_MIN_CHROMA,
  HLS_RED_DEG,
  levelRange,
  matrixCoeffs,
  S_HIST,
  S_HMAX,
  S_HUE,
  S_RANGE,
  S_SAT,
  S_TOTAL,
  S_ZONES,
  SAT_BINS,
  STATS_WORDS,
  VECTOR_RANGE,
  ZONE_FIXED,
} from "./scope-math";
import { useScopes, type ScopeKind, type ScopeSettings } from "./scope-settings";

/**
 * Scopes der Vorschau (Farb-Workspace, Phase 2): Ein Compute-Pass zählt das fertige Bild (codiert,
 * wie es ausgegeben wird) mit atomaren Zählern auf der GPU; die Anzeige liest die Zähler direkt in
 * eigenen Canvas auf demselben Gerät. Zur CPU gehen nur kleine Auswertungen (Messwerte für Claude,
 * Pixel-Sampler), nie das ganze Bild. Gezählt wird nur, wenn ein Scope sichtbar ist oder eine
 * Messung aussteht; beim Abspielen gedrosselt (`scopesDue`).
 */

/** Pegelstufen der Waveform (senkrecht), unabhängig von der Anzeigegröße. */
const LEVELS = 512;
/** Längere Seite des gezählten Rasters – darüber wird jeder n-te Bildpunkt gezählt. */
const MAX_GRID = 1280;
/** Beim Abspielen höchstens so oft zählen (≈ 12 fps). */
const PLAYBACK_INTERVAL_MS = 80;

/**
 * Effekte der Farbkorrektur: entfallen bei „vorher“. Der Eingangsfarbraum (`core.colorspace`)
 * bleibt – er ist Umrechnung, nicht Korrektur. Masken-Rückmischung (`snapshot: "use"`) entfällt mit.
 */
export const GRADING_EFFECTS: ReadonlySet<string> = new Set([
  "core.grade",
  "core.wheels",
  "core.curves",
  "core.hsl",
  "core.lut",
]);

// ---------------------------------------------------------------------------------------------
// Anmeldung der Anzeige-Canvas und Anfragen (ohne GPU, auch ohne laufende Vorschau gültig)

interface ScopeTarget {
  canvas: HTMLCanvasElement;
  kind: ScopeKind;
  context: GPUCanvasContext | null;
  uniform: GPUBuffer | null;
  device: GPUDevice | null;
}

const targets = new Map<string, ScopeTarget>();
const listeners = new Set<() => void>();
/** Erbetene Messwerte: Quelle und (optional) das Bild zu genau dieser Zeit (Flicks). */
interface StatsRequest {
  source: "after" | "before";
  time?: number;
  resolve(stats: Uint32Array | null): void;
}

let statsRequests: StatsRequest[] = [];
let lastRun = 0;

/** Vorschau soll neu zeichnen (Scope sichtbar geworden, Einstellung geändert, Messung erbeten). */
export function onScopesInvalidated(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function invalidate(): void {
  for (const l of listeners) l();
}

useScopes.subscribe((s, prev) => {
  if (s.settings !== prev.settings) invalidate();
  else if (s.sample?.u !== prev.sample?.u || s.sample?.v !== prev.sample?.v) invalidate();
});

/** Meldet einen Anzeige-Canvas an (ein Scope-Fach); Rückgabe meldet ab. */
export function registerScopeCanvas(id: string, canvas: HTMLCanvasElement, kind: ScopeKind) {
  targets.set(id, { canvas, kind, context: null, uniform: null, device: null });
  invalidate();
  return () => {
    const t = targets.get(id);
    t?.uniform?.destroy();
    targets.delete(id);
  };
}

/** Größe eines Canvas hat sich geändert → neu zeichnen. */
export function scopeCanvasResized(): void {
  invalidate();
}

/**
 * Zähler eines Bildes (Aufbau `scope-math.ts`, Auswertung `summarizeStats`). Zeichnet die Vorschau
 * neu; mit `time` zählt erst das Bild genau dieser Zeit. `null`, wenn keine Vorschau läuft oder sie
 * nicht rechtzeitig zeichnet.
 */
export function requestScopeStats(
  options: { source?: "after" | "before"; time?: number } = {},
  timeoutMs = 3000,
): Promise<Uint32Array | null> {
  return new Promise((resolve) => {
    const entry: StatsRequest = {
      source: options.source ?? useScopes.getState().settings.source,
      time: options.time,
      resolve,
    };
    statsRequests.push(entry);
    setTimeout(() => {
      if (!statsRequests.includes(entry)) return;
      statsRequests = statsRequests.filter((e) => e !== entry);
      resolve(null);
    }, timeoutMs);
    invalidate();
  });
}

/** Auftrag für die Scopes eines Bildes: Quelle und die Messanfragen, die es bedient. */
export interface ScopeJob {
  source: "after" | "before";
  requests: StatsRequest[];
}

/** Was die Vorschau beim Bild zur Zeit `t` für die Scopes tun soll; `null` = nichts. */
export function scopesDue(playing: boolean, t: number): ScopeJob | null {
  const { settings } = useScopes.getState();
  const waiting = statsRequests.filter((r) => r.time === undefined || r.time === t);
  if (waiting.length > 0) {
    // Eine Quelle je Bild: die der ältesten Anfrage; die übrigen warten auf das nächste.
    const source = waiting[0].source;
    const requests = waiting.filter((r) => r.source === source);
    statsRequests = statsRequests.filter((r) => !requests.includes(r));
    return { source, requests };
  }
  const visible = [...targets.values()].some((t) => t.canvas.width > 2 && t.canvas.height > 2);
  if (!visible) return null;
  if (playing) {
    if (settings.pausedOnly) return null;
    const now = performance.now();
    if (now - lastRun < PLAYBACK_INTERVAL_MS) return null;
    lastRun = now;
  }
  return { source: settings.source, requests: [] };
}

// ---------------------------------------------------------------------------------------------
// Shader

const PARAMS_WGSL = /* wgsl */ `
struct Params {
  gx: u32, gy: u32, cols: u32, levels: u32,
  vbins: u32, planes: u32, clamp01: u32, _p0: u32,
  stepx: f32, stepy: f32, lo: f32, hi: f32,
  kr: f32, kb: f32, _p1: f32, _p2: f32,
}
`;

/** Zählen. Ebenen der Waveform: 0 R, 1 G, 2 B, 3 Y, 4 Cb, 5 Cr; Bit 6 = YUV-, Bit 7 = HLS-Vektorskop. */
const ACCUMULATE_WGSL = /* wgsl */ `
${PARAMS_WGSL}
@group(0) @binding(0) var frame: texture_2d<f32>;
@group(0) @binding(1) var<uniform> P: Params;
@group(0) @binding(2) var<storage, read_write> wave: array<atomic<u32>>;
@group(0) @binding(3) var<storage, read_write> vscope: array<atomic<u32>>;
@group(0) @binding(4) var<storage, read_write> stats: array<atomic<u32>>;

// Messzähler (Histogramm bis Farbwinkel, gleicher Aufbau wie \`stats\`) je Arbeitsgruppe sammeln
// und einmal global addieren – global träfen sonst viele Bildpunkte dieselben Adressen. Gemessen
// (GPU-Zeitstempel, Intel Arc, 1080 × 1920): Zählen 0,85 ms, alle vier Scopes mit Anzeige 1,5 ms.
var<workgroup> wg: array<atomic<u32>, ${S_TOTAL}>;

fn level(v: f32) -> u32 {
  let t = clamp((v - P.lo) / (P.hi - P.lo), 0.0, 1.0);
  return min(u32(t * f32(P.levels)), P.levels - 1u);
}

fn add_wave(plane: u32, col: u32, v: f32) {
  if ((P.planes & (1u << plane)) == 0u) { return; }
  atomicAdd(&wave[(plane * P.cols + col) * P.levels + level(v)], 1u);
}

fn hist(ch: u32, v: f32) {
  atomicAdd(&wg[${S_HIST}u + ch * ${HIST_BINS}u + u32(clamp(v, 0.0, 1.0) * ${HIST_BINS - 1}.0 + 0.5)], 1u);
}

fn bin_of(v: f32, n: u32) -> u32 {
  return min(u32(clamp(v + 0.5, 0.0, 1.0) * f32(n)), n - 1u);
}

fn hsl_hue_sat(c: vec3f) -> vec2f {
  let mx = max(c.r, max(c.g, c.b));
  let mn = min(c.r, min(c.g, c.b));
  let d = mx - mn;
  if (d < 1e-5) { return vec2f(0.0); }
  let l = (mx + mn) * 0.5;
  let s = min(1.0, d / (1.0 - abs(2.0 * l - 1.0)));
  var h: f32;
  if (mx == c.r) { h = (c.g - c.b) / d; if (h < 0.0) { h += 6.0; } }
  else if (mx == c.g) { h = (c.b - c.r) / d + 2.0; }
  else { h = (c.r - c.g) / d + 4.0; }
  return vec2f(h * 60.0, s);
}

// 64 × 4: wenige Zeilen je Arbeitsgruppe → weniger Bildpunkte auf derselben Waveform-Spalte.
@compute @workgroup_size(64, 4)
fn cs_accumulate(
  @builtin(global_invocation_id) id: vec3u,
  @builtin(local_invocation_index) li: u32,
) {
  for (var i = li; i < ${S_TOTAL}u; i += 256u) { atomicStore(&wg[i], 0u); }
  workgroupBarrier();
  if (id.x < P.gx && id.y < P.gy) {
    let dims = textureDimensions(frame);
    let p = min(vec2u((vec2f(id.xy) + 0.5) * vec2f(P.stepx, P.stepy)), dims - 1u);
    let raw = textureLoad(frame, p, 0).rgb;
    let c01 = clamp(raw, vec3f(0.0), vec3f(1.0));
    let c = select(raw, c01, P.clamp01 == 1u);
    let kg = 1.0 - P.kr - P.kb;
    let y = P.kr * c.r + kg * c.g + P.kb * c.b;
    let col = min(id.x * P.cols / P.gx, P.cols - 1u);
    add_wave(0u, col, c.r);
    add_wave(1u, col, c.g);
    add_wave(2u, col, c.b);
    add_wave(3u, col, y);
    add_wave(4u, col, (c.b - y) / (2.0 * (1.0 - P.kb)) + 0.5);
    add_wave(5u, col, (c.r - y) / (2.0 * (1.0 - P.kr)) + 0.5);

    // Vektorskop und Messwerte aus den abgeschnittenen Werten (so wird ausgegeben).
    let y01 = P.kr * c01.r + kg * c01.g + P.kb * c01.b;
    let cb = (c01.b - y01) / (2.0 * (1.0 - P.kb));
    let cr = (c01.r - y01) / (2.0 * (1.0 - P.kr));
    let n = P.vbins;
    if ((P.planes & 64u) != 0u) {
      let q = vec2f(cb, cr) / ${2 * VECTOR_RANGE};
      atomicAdd(&vscope[bin_of(q.y, n) * n + bin_of(q.x, n)], 1u);
    }
    if ((P.planes & 128u) != 0u) {
      let hs = hsl_hue_sat(c01);
      let a = radians(${HLS_RED_DEG}.0 + hs.x);
      let q = 0.5 * hs.y * vec2f(cos(a), sin(a)) / ${2 * VECTOR_RANGE};
      atomicAdd(&vscope[n * n + bin_of(q.y, n) * n + bin_of(q.x, n)], 1u);
    }

    // Messwerte nur aus jedem vierten Bildpunkt (2 × 2): genau genug, und glatte Flächen lassen
    // sonst alle Threads auf dieselbe Klasse zählen.
    if ((id.x & 1u) == 0u && (id.y & 1u) == 0u) {
      let yr = P.kr * raw.r + kg * raw.g + P.kb * raw.b;
      hist(0u, raw.r);
      hist(1u, raw.g);
      hist(2u, raw.b);
      hist(3u, yr);
      // Außerhalb 0..1 (kleine Rundungsreste aus Float16 nicht mitzählen).
      var v4 = vec4f(raw, yr);
      for (var k = 0u; k < 4u; k++) {
        if (v4[k] < -0.002) { atomicAdd(&wg[${S_RANGE}u + k], 1u); }
        if (v4[k] > 1.002) { atomicAdd(&wg[${S_RANGE + 4}u + k], 1u); }
      }
      let z = select(select(2u, 1u, y01 < 2.0 / 3.0), 0u, y01 < 1.0 / 3.0);
      let fxd = vec3u(clamp(raw, vec3f(0.0), vec3f(2.0)) * ${ZONE_FIXED}.0);
      atomicAdd(&wg[${S_ZONES}u + z * 4u], 1u);
      atomicAdd(&wg[${S_ZONES}u + z * 4u + 1u], fxd.r);
      atomicAdd(&wg[${S_ZONES}u + z * 4u + 2u], fxd.g);
      atomicAdd(&wg[${S_ZONES}u + z * 4u + 3u], fxd.b);
      let chroma = length(vec2f(cb, cr)) / 0.5;
      atomicAdd(&wg[${S_SAT}u + min(u32(chroma * ${SAT_BINS}.0), ${SAT_BINS - 1}u)], 1u);
      if (chroma > ${HUE_MIN_CHROMA}) {
        var deg = degrees(atan2(cr, cb));
        if (deg < 0.0) { deg += 360.0; }
        atomicAdd(&wg[${S_HUE}u + min(u32(deg / ${360 / HUE_BINS}.0), ${HUE_BINS - 1}u)], 1u);
      }
    }
  }
  workgroupBarrier();
  for (var i = li; i < ${S_TOTAL}u; i += 256u) {
    let v = atomicLoad(&wg[i]);
    if (v > 0u) { atomicAdd(&stats[i], v); }
  }
}

// Größte Histogramm-Klasse je Kanal ohne die Ränder (0 und 1 sind bei Clipping riesig).
@compute @workgroup_size(256)
fn cs_reduce(@builtin(local_invocation_index) li: u32) {
  for (var ch = 0u; ch < 4u; ch++) {
    var m = 0u;
    for (var b = 1u + li; b < ${HIST_BINS - 1}u; b += 256u) {
      m = max(m, atomicLoad(&stats[${S_HIST}u + ch * ${HIST_BINS}u + b]));
    }
    atomicMax(&stats[${S_HMAX}u + ch], m);
  }
}
`;

/** Anzeige: Vollbild-Dreieck, je Scope-Art ein Fragment-Einstieg. */
const DISPLAY_WGSL = /* wgsl */ `
struct View {
  // Breite, Höhe (Gerätepixel), Helligkeit je Zählung, Lücke der Parade (px)
  a: vec4f,
  // Spalten, Pegelstufen, Vektorskop-Raster, Anzahl Ebenen
  b: vec4u,
  // Ebenen (Waveform/Parade: Waveform-Ebene, Histogramm: Kanal, Vektorskop: 0 YUV / 1 HLS)
  planes: vec4u,
  // Kr, Kb, eingefärbt (Vektorskop), –
  m: vec4f,
  col: array<vec4f, 3>,
  bg: vec4f,
}
@group(0) @binding(0) var<uniform> V: View;
@group(0) @binding(1) var<storage, read> wave: array<u32>;
@group(0) @binding(2) var<storage, read> vscope: array<u32>;
@group(0) @binding(3) var<storage, read> stats: array<u32>;

@vertex fn vs_full(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return vec4f(p * 2.0 - 1.0, 0.0, 1.0);
}

fn glow(count: f32) -> f32 {
  return 1.0 - exp(-count * V.a.z);
}

// Bereich [a, b) in Pixeln auf Klassen 0..n abbilden (höchstens 8 je Achse).
fn span(a: f32, b: f32, n: u32) -> vec2u {
  let lo = u32(clamp(floor(a * f32(n)), 0.0, f32(n - 1u)));
  let hi = u32(clamp(ceil(b * f32(n)) - 1.0, f32(lo), f32(n - 1u)));
  return vec2u(lo, min(hi, lo + 7u));
}

fn wave_peak(plane: u32, x0: f32, x1: f32, py: f32) -> f32 {
  let cols = V.b.x;
  let levels = V.b.y;
  let c = span(x0, x1, cols);
  let l = span(1.0 - (py + 1.0) / V.a.y, 1.0 - py / V.a.y, levels);
  // Dichte wie bei Lumetri: über die Pegel der Bildzeile summieren, über die Spalten mitteln –
  // die Helligkeit hängt so nicht von der Größe des Fachs ab.
  var sum = 0u;
  for (var i = c.x; i <= c.y; i++) {
    for (var k = l.x; k <= l.y; k++) {
      sum += wave[(plane * cols + i) * levels + k];
    }
  }
  return f32(sum) / f32(c.y - c.x + 1u);
}

@fragment fn fs_waveform(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  var c = V.bg.rgb;
  let x0 = floor(pos.x) / V.a.x;
  let x1 = (floor(pos.x) + 1.0) / V.a.x;
  for (var i = 0u; i < V.b.w; i++) {
    c += V.col[i].rgb * glow(wave_peak(V.planes[i], x0, x1, floor(pos.y)));
  }
  return vec4f(min(c, vec3f(1.0)), 1.0);
}

@fragment fn fs_parade(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let n = f32(V.b.w);
  let gap = V.a.w;
  let w = (V.a.x - gap * (n - 1.0)) / n;
  let px = floor(pos.x);
  let idx = u32(min(floor(px / (w + gap)), n - 1.0));
  let lx = px - f32(idx) * (w + gap);
  if (lx >= w) { return vec4f(V.bg.rgb * 0.6, 1.0); }
  let b = glow(wave_peak(V.planes[idx], lx / w, (lx + 1.0) / w, floor(pos.y)));
  return vec4f(min(V.bg.rgb + V.col[idx].rgb * b, vec3f(1.0)), 1.0);
}

@fragment fn fs_histogram(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  var c = V.bg.rgb;
  let x0 = floor(pos.x) / V.a.x;
  let x1 = (floor(pos.x) + 1.0) / V.a.x;
  let s = span(x0, x1, ${HIST_BINS}u);
  let v = 1.0 - (floor(pos.y) + 0.5) / V.a.y;
  for (var i = 0u; i < V.b.w; i++) {
    let ch = V.planes[i];
    var m = 0u;
    for (var k = s.x; k <= s.y; k++) { m = max(m, stats[${S_HIST}u + ch * ${HIST_BINS}u + k]); }
    let h = min(1.0, f32(m) / max(1.0, f32(stats[${S_HMAX}u + ch])) * 0.95);
    if (v <= h) { c += V.col[i].rgb; }
  }
  return vec4f(min(c, vec3f(1.0)), 1.0);
}

@fragment fn fs_vectorscope(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let size = min(V.a.x, V.a.y);
  let center = V.a.xy * 0.5;
  let q0 = (floor(pos.xy) - center) / size;
  let q1 = (floor(pos.xy) + 1.0 - center) / size;
  if (length((q0 + q1) * 0.5) > 0.5) { return vec4f(V.bg.rgb, 1.0); }
  let n = V.b.z;
  // Cb nach rechts, Cr nach oben.
  let bx = span(q0.x + 0.5, q1.x + 0.5, n);
  let by = span(0.5 - q1.y, 0.5 - q0.y, n);
  let base = V.planes.x * n * n;
  var sum = 0u;
  for (var y = by.x; y <= by.y; y++) {
    for (var x = bx.x; x <= bx.y; x++) { sum += vscope[base + y * n + x]; }
  }
  let b = glow(f32(sum));
  var trace = V.col[0].rgb;
  if (V.m.z > 0.5) {
    // Eingefärbt: Farbe des Orts (mittlere Helligkeit, Richtung verstärkt), zur Mitte hin weiß.
    let d = vec2f((q0.x + q1.x) * 0.5, -(q0.y + q1.y) * 0.5);
    let r = length(d);
    let dir = select(vec2f(0.0), d / r * 0.32, r > 1e-4);
    let y = 0.6;
    let rgb = vec3f(
      y + 2.0 * (1.0 - V.m.x) * dir.y,
      y - (2.0 * V.m.y * (1.0 - V.m.y) * dir.x + 2.0 * V.m.x * (1.0 - V.m.x) * dir.y)
        / (1.0 - V.m.x - V.m.y),
      y + 2.0 * (1.0 - V.m.y) * dir.x,
    );
    // Weißlich, nur leicht eingefärbt (Lumetri): Farbe höchstens zur Hälfte.
    trace = mix(vec3f(0.92), clamp(rgb, vec3f(0.0), vec3f(1.0)), min(0.5, r * 3.0));
  }
  return vec4f(min(V.bg.rgb + trace * b, vec3f(1.0)), 1.0);
}
`;

// ---------------------------------------------------------------------------------------------
// Laufzeit (je GPU-Gerät der Vorschau)

/** Farben der Anzeige (aus den Design-Tokens, `scopeColors`). */
export interface ScopePalette {
  bg: [number, number, number];
  mono: [number, number, number];
  r: [number, number, number];
  g: [number, number, number];
  b: [number, number, number];
  luma: [number, number, number];
  cb: [number, number, number];
  cr: [number, number, number];
}

let palette: ScopePalette | null = null;

/** Liest die Farben einmal aus `theme.css` (`--scope-*`). */
function scopePalette(): ScopePalette {
  if (palette) return palette;
  const style = getComputedStyle(document.documentElement);
  const parse = (name: string): [number, number, number] => {
    const probe = document.createElement("canvas").getContext("2d");
    if (!probe) return [1, 1, 1];
    const value = style.getPropertyValue(name).trim();
    if (!value) return [1, 1, 1];
    probe.fillStyle = value;
    const hex = probe.fillStyle; // normalisiert zu #rrggbb
    const n = parseInt(hex.slice(1), 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  };
  palette = {
    bg: parse("--scope-bg"),
    mono: parse("--scope-trace"),
    r: parse("--scope-red"),
    g: parse("--scope-green"),
    b: parse("--scope-blue"),
    luma: parse("--scope-luma"),
    cb: parse("--scope-cb"),
    cr: parse("--scope-cr"),
  };
  return palette;
}

/** Welche Waveform-Ebenen bzw. Kanäle eine Ansicht zeigt (mit Farbe). */
function viewPlanes(
  kind: ScopeKind,
  s: ScopeSettings,
  p: ScopePalette,
): { planes: number[]; colors: [number, number, number][] } {
  const rgb = { planes: [0, 1, 2], colors: [p.r, p.g, p.b] };
  const ycc = { planes: [3, 4, 5], colors: [p.luma, p.cb, p.cr] };
  let out: { planes: number[]; colors: [number, number, number][] };
  if (kind === "waveform") {
    out =
      s.waveform === "luma" ? { planes: [3], colors: [p.mono] } : s.waveform === "rgb" ? rgb : ycc;
  } else if (kind === "parade") {
    out = s.parade === "rgb" ? rgb : ycc;
  } else if (kind === "histogram") {
    out = s.histogram === "luma" ? { planes: [3], colors: [p.mono] } : rgb;
  } else {
    out = { planes: [s.vectorscope === "hls" ? 1 : 0], colors: [p.mono] };
  }
  if (s.mono && out.planes.length > 1) {
    // Einfarbig: Summe der Spuren grau (Überlagerung wird hell, wo Kanäle zusammenfallen).
    const k = 1 / out.planes.length;
    out = {
      planes: out.planes,
      colors: out.planes.map(() => p.mono.map((v) => v * k) as [number, number, number]),
    };
  }
  if (kind === "histogram" && out.planes.length > 1) {
    // Überlagerte Flächen halbtransparent (additiv): wo alle drei liegen, entsteht Grau.
    out = {
      planes: out.planes,
      colors: out.colors.map((c) => c.map((v) => v * 0.55) as [number, number, number]),
    };
  }
  return out;
}

/** Waveform-Ebenen bzw. Vektorskop-Arten, die die sichtbaren Ansichten brauchen (Bitmaske). */
function neededPlanes(kinds: ScopeKind[], s: ScopeSettings): number {
  let mask = 0;
  const p = scopePalette();
  for (const kind of kinds) {
    if (kind === "vectorscope") mask |= s.vectorscope === "hls" ? 128 : 64;
    else if (kind !== "histogram")
      for (const plane of viewPlanes(kind, s, p).planes) mask |= 1 << plane;
  }
  return mask;
}

export class ScopeRenderer {
  private wave: GPUBuffer | null = null;
  private waveCols = 0;
  private vscope: GPUBuffer | null = null;
  private vbins = 0;
  private readonly stats: GPUBuffer;
  private readonly params: GPUBuffer;
  private readonly computeLayout: GPUBindGroupLayout;
  private readonly accumulate: GPUComputePipeline;
  private readonly reduce: GPUComputePipeline;
  private readonly displayLayout: GPUBindGroupLayout;
  private readonly display: Record<ScopeKind, GPURenderPipeline>;
  private readonly format: GPUTextureFormat;
  private statsReadback: {
    buffer: GPUBuffer;
    total: number;
    requests: StatsRequest[];
  } | null = null;

  constructor(private readonly device: GPUDevice) {
    this.format = navigator.gpu.getPreferredCanvasFormat();
    this.stats = device.createBuffer({
      size: STATS_WORDS * 4,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC,
    });
    this.params = device.createBuffer({
      size: 64,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    const storage = (binding: number, type: GPUBufferBindingType, visibility: number) => ({
      binding,
      visibility,
      buffer: { type },
    });
    this.computeLayout = device.createBindGroupLayout({
      entries: [
        {
          binding: 0,
          visibility: GPUShaderStage.COMPUTE,
          texture: { sampleType: "unfilterable-float" },
        },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: "uniform" } },
        storage(2, "storage", GPUShaderStage.COMPUTE),
        storage(3, "storage", GPUShaderStage.COMPUTE),
        storage(4, "storage", GPUShaderStage.COMPUTE),
      ],
    });
    const computeModule = device.createShaderModule({ code: ACCUMULATE_WGSL });
    const computeLayout = device.createPipelineLayout({ bindGroupLayouts: [this.computeLayout] });
    this.accumulate = device.createComputePipeline({
      layout: computeLayout,
      compute: { module: computeModule, entryPoint: "cs_accumulate" },
    });
    this.reduce = device.createComputePipeline({
      layout: computeLayout,
      compute: { module: computeModule, entryPoint: "cs_reduce" },
    });
    this.displayLayout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: { type: "uniform" } },
        storage(1, "read-only-storage", GPUShaderStage.FRAGMENT),
        storage(2, "read-only-storage", GPUShaderStage.FRAGMENT),
        storage(3, "read-only-storage", GPUShaderStage.FRAGMENT),
      ],
    });
    const displayModule = device.createShaderModule({ code: DISPLAY_WGSL });
    const displayPipelineLayout = device.createPipelineLayout({
      bindGroupLayouts: [this.displayLayout],
    });
    const pipeline = (entry: string) =>
      device.createRenderPipeline({
        layout: displayPipelineLayout,
        vertex: { module: displayModule, entryPoint: "vs_full" },
        fragment: { module: displayModule, entryPoint: entry, targets: [{ format: this.format }] },
        primitive: { topology: "triangle-list" },
      });
    this.display = {
      waveform: pipeline("fs_waveform"),
      parade: pipeline("fs_parade"),
      histogram: pipeline("fs_histogram"),
      vectorscope: pipeline("fs_vectorscope"),
    };
  }

  /**
   * Zählt `frame` (codiertes Bild, `rgba16float`), zeichnet alle angemeldeten Scopes und holt
   * die Zähler für die Messanfragen des Auftrags.
   */
  run(encoder: GPUCommandEncoder, frame: GPUTexture, job: ScopeJob): void {
    const { device } = this;
    const { settings } = useScopes.getState();
    const visible = [...targets.values()].filter((t) => t.canvas.width > 2 && t.canvas.height > 2);
    const cols = settings.resolution;
    const vbins = Math.min(512, settings.resolution);
    if (!this.wave || this.waveCols !== cols) {
      this.wave?.destroy();
      this.wave = device.createBuffer({
        size: 6 * cols * LEVELS * 4,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      });
      this.waveCols = cols;
    }
    if (!this.vscope || this.vbins !== vbins) {
      this.vscope?.destroy();
      this.vscope = device.createBuffer({
        size: 2 * vbins * vbins * 4,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      });
      this.vbins = vbins;
    }
    const planes = neededPlanes(
      visible.map((t) => t.kind),
      settings,
    );
    const planeBytes = cols * LEVELS * 4;
    for (let i = 0; i < 6; i++) {
      if (planes & (1 << i)) encoder.clearBuffer(this.wave, i * planeBytes, planeBytes);
    }
    if (planes & 64) encoder.clearBuffer(this.vscope, 0, vbins * vbins * 4);
    if (planes & 128) encoder.clearBuffer(this.vscope, vbins * vbins * 4, vbins * vbins * 4);
    encoder.clearBuffer(this.stats);

    const k = Math.min(1, MAX_GRID / Math.max(frame.width, frame.height));
    const gx = Math.max(1, Math.round(frame.width * k));
    const gy = Math.max(1, Math.round(frame.height * k));
    const [lo, hi] = levelRange(settings.float);
    const { kr, kb } = matrixCoeffs(settings.matrix);
    const raw = new ArrayBuffer(64);
    new Uint32Array(raw, 0, 8).set([
      gx,
      gy,
      cols,
      LEVELS,
      vbins,
      planes,
      settings.float ? 0 : 1,
      0,
    ]);
    new Float32Array(raw, 32, 8).set([frame.width / gx, frame.height / gy, lo, hi, kr, kb, 0, 0]);
    device.queue.writeBuffer(this.params, 0, raw);
    const computeBind = device.createBindGroup({
      layout: this.computeLayout,
      entries: [
        { binding: 0, resource: frame.createView() },
        { binding: 1, resource: { buffer: this.params } },
        { binding: 2, resource: { buffer: this.wave } },
        { binding: 3, resource: { buffer: this.vscope } },
        { binding: 4, resource: { buffer: this.stats } },
      ],
    });
    const pass = encoder.beginComputePass();
    pass.setBindGroup(0, computeBind);
    pass.setPipeline(this.accumulate);
    pass.dispatchWorkgroups(Math.ceil(gx / 64), Math.ceil(gy / 4));
    pass.setPipeline(this.reduce);
    pass.dispatchWorkgroups(1);
    pass.end();

    // Gezählte Bildpunkte der Messwerte (jeder vierte, siehe Shader).
    const total = Math.ceil(gx / 2) * Math.ceil(gy / 2);
    this.drawTargets(encoder, visible, settings, gx * gy);

    const { requests } = job;
    if (requests.length > 0) {
      const buffer = device.createBuffer({
        size: STATS_WORDS * 4,
        usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
      });
      encoder.copyBufferToBuffer(this.stats, 0, buffer, 0, STATS_WORDS * 4);
      this.statsReadback = { buffer, total, requests };
    }
  }

  private drawTargets(
    encoder: GPUCommandEncoder,
    visible: ScopeTarget[],
    settings: ScopeSettings,
    total: number,
  ): void {
    const { device } = this;
    const p = scopePalette();
    const { kr, kb } = matrixCoeffs(settings.matrix);
    for (const t of visible) {
      if (!t.context || t.device !== device) {
        t.context = t.canvas.getContext("webgpu");
        t.uniform?.destroy();
        t.uniform = device.createBuffer({
          size: 128,
          usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
        });
        t.device = device;
      }
      const ctx = t.context;
      if (!ctx || !t.uniform) continue;
      if (ctx.getConfiguration()?.device !== device) {
        ctx.configure({ device, format: this.format, alphaMode: "opaque" });
      }
      const { planes, colors } = viewPlanes(t.kind, settings, p);
      const w = t.canvas.width;
      const h = t.canvas.height;
      // Helligkeit je Zählung: Anteil an der Spalte bzw. am Bild, bezogen auf die Fachgröße –
      // gleichmäßig verteilte Werte ergeben mittleres Grau, Häufungen leuchten.
      const gain =
        t.kind === "vectorscope"
          ? (settings.intensity * 0.05 * Math.min(w, h) ** 2) / total
          : t.kind === "histogram"
            ? 0
            : (settings.intensity * 0.4 * h) / (total / this.waveCols);
      const raw = new ArrayBuffer(128);
      const f = new Float32Array(raw);
      const u = new Uint32Array(raw);
      f.set([w, h, gain, Math.max(2, Math.round(2 * devicePixelRatio))], 0);
      u.set([this.waveCols, LEVELS, this.vbins, planes.length], 4);
      u.set([...planes, 0, 0, 0, 0].slice(0, 4), 8);
      f.set([kr, kb, settings.mono ? 0 : 1, 0], 12);
      colors.slice(0, 3).forEach((c, i) => f.set([...c, 1], 16 + i * 4));
      f.set([...p.bg, 1], 28);
      device.queue.writeBuffer(t.uniform, 0, raw);
      const bind = device.createBindGroup({
        layout: this.displayLayout,
        entries: [
          { binding: 0, resource: { buffer: t.uniform } },
          { binding: 1, resource: { buffer: this.wave as GPUBuffer } },
          { binding: 2, resource: { buffer: this.vscope as GPUBuffer } },
          { binding: 3, resource: { buffer: this.stats } },
        ],
      });
      const pass = encoder.beginRenderPass({
        colorAttachments: [
          { view: ctx.getCurrentTexture().createView(), loadOp: "clear", storeOp: "store" },
        ],
      });
      pass.setPipeline(this.display[t.kind]);
      pass.setBindGroup(0, bind);
      pass.draw(3);
      pass.end();
    }
  }

  /** Nach dem Absenden: Messwerte an die Anfragenden. */
  finish(): void {
    const rb = this.statsReadback;
    this.statsReadback = null;
    if (!rb) return;
    rb.buffer.mapAsync(GPUMapMode.READ).then(
      () => {
        const data = new Uint32Array(rb.buffer.getMappedRange().slice(0));
        rb.buffer.unmap();
        rb.buffer.destroy();
        data[S_TOTAL] = rb.total;
        for (const r of rb.requests) r.resolve(data);
      },
      () => {
        for (const r of rb.requests) r.resolve(null);
      },
    );
  }

  destroy(): void {
    this.wave?.destroy();
    this.vscope?.destroy();
    this.stats.destroy();
    this.params.destroy();
    for (const t of targets.values()) {
      if (t.device === this.device) {
        t.uniform?.destroy();
        t.uniform = null;
        t.device = null;
        t.context = null;
      }
    }
  }
}

/**
 * Pixel-Sampler: liest einen Bildpunkt des fertigen Bildes (codiert, Float16) – ein Texel per
 * Kopie, ohne Shader. Rückgabe nach dem Absenden aufrufen.
 */
export function queueSample(
  device: GPUDevice,
  encoder: GPUCommandEncoder,
  frame: GPUTexture,
  u: number,
  v: number,
): () => void {
  const x = Math.min(frame.width - 1, Math.max(0, Math.floor(u * frame.width)));
  const y = Math.min(frame.height - 1, Math.max(0, Math.floor(v * frame.height)));
  const buffer = device.createBuffer({
    size: 256,
    usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
  });
  encoder.copyTextureToBuffer(
    { texture: frame, origin: [x, y] },
    { buffer, bytesPerRow: 256 },
    [1, 1],
  );
  return () => {
    buffer.mapAsync(GPUMapMode.READ).then(
      () => {
        const h = new Uint16Array(buffer.getMappedRange(0, 8).slice(0));
        buffer.unmap();
        buffer.destroy();
        const s = useScopes.getState();
        // Punkt inzwischen versetzt → alten Wert nicht anzeigen.
        if (s.sample?.u === u && s.sample.v === v) {
          s.setSampleValue([f16ToFloat(h[0]), f16ToFloat(h[1]), f16ToFloat(h[2])]);
        }
      },
      () => buffer.destroy(),
    );
  };
}

/** f16-Bitmuster → Zahl. */
export function f16ToFloat(bits: number): number {
  const sign = bits & 0x8000 ? -1 : 1;
  const exp = (bits >> 10) & 0x1f;
  const mant = bits & 0x3ff;
  if (exp === 0) return sign * 2 ** -14 * (mant / 1024);
  if (exp === 31) return mant ? NaN : sign * Infinity;
  return sign * 2 ** (exp - 15) * (1 + mant / 1024);
}
