// Wandelt Animate.css (MIT, https://animate.style) in VX-Animationsvorlagen um:
//   node scripts/convert-animate-css.mjs <pfad/zu/animate.css/package>
// Schreibt presets/animations/animate.json. Je Keyframe werden die Transform-Funktionen in ihrer
// Reihenfolge zu einer 2D-Matrix verrechnet und zerlegt (Verschiebung in Anteilen der Ebene bzw. in
// Referenz-Pixeln, Größe X/Y, Drehung) – so interpoliert auch der Browser bei ungleichen Listen.
// 3D (rotateX/Y, perspective) und Scherung (skew) kann der Clip-Transform nicht: solche
// Animationen entfallen.
import { readFileSync, readdirSync, writeFileSync, mkdirSync, copyFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const pkg = process.argv[2];
if (!pkg) throw new Error("Pfad zum animate.css-Paket fehlt");
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "presets", "animations");

const EASE = {
  ease: [0.25, 0.1, 0.25, 1],
  linear: [0, 0, 1, 1],
  "ease-in": [0.42, 0, 1, 1],
  "ease-out": [0, 0, 0.58, 1],
  "ease-in-out": [0.42, 0, 0.58, 1],
};
const parseEase = (v) => {
  v = v.trim();
  if (EASE[v]) return EASE[v];
  const m = v.match(/cubic-bezier\(([^)]+)\)/);
  if (!m) throw new Error(`Easing ${v}`);
  return m[1].split(",").map(Number);
};

// Gruppen → Art (Ein/Aus/Kombi). Nicht unterstützt: flippers, lightspeed (3D/Skew).
const GROUPS = {
  fading_entrances: "in",
  fading_exits: "out",
  back_entrances: "in",
  back_exits: "out",
  bouncing_entrances: "in",
  bouncing_exits: "out",
  rotating_entrances: "in",
  rotating_exits: "out",
  sliding_entrances: "in",
  sliding_exits: "out",
  zooming_entrances: "in",
  zooming_exits: "out",
  specials: null, // je Datei
  attention_seekers: "combo",
};
const SPECIAL = { rollIn: "in", jackInTheBox: "in", rollOut: "out", hinge: "out" };
/** Veraltete Doppelgänger in Animate.css 4 (`shake` = `shakeX`). */
const DEPRECATED = new Set(["shake"]);

/** Affine 2D: [a, b, c, d] (Spalten) + Verschiebung in Ebenen-Anteilen (f) und Pixeln (p). */
const identity = () => ({ m: [1, 0, 0, 1], f: [0, 0], p: [0, 0] });
const mulM = (x, y) => [
  x[0] * y[0] + x[2] * y[1],
  x[1] * y[0] + x[3] * y[1],
  x[0] * y[2] + x[2] * y[3],
  x[1] * y[2] + x[3] * y[3],
];
const apply = (m, v) => [m[0] * v[0] + m[2] * v[1], m[1] * v[0] + m[3] * v[1]];
/** current ∘ fn: erst fn, dann das Bisherige (CSS wendet die Liste von rechts an). */
function compose(cur, fn) {
  return {
    m: mulM(cur.m, fn.m),
    f: [cur.f[0] + apply(cur.m, fn.f)[0], cur.f[1] + apply(cur.m, fn.f)[1]],
    p: [cur.p[0] + apply(cur.m, fn.p)[0], cur.p[1] + apply(cur.m, fn.p)[1]],
  };
}
const len = (v) => {
  v = v.trim();
  if (v.endsWith("%")) return { f: parseFloat(v) / 100, p: 0 };
  return { f: 0, p: parseFloat(v) || 0 };
};
const deg = (v) => {
  v = v.trim();
  if (v.endsWith("turn")) return parseFloat(v) * 360;
  if (v.endsWith("rad")) return (parseFloat(v) * 180) / Math.PI;
  return parseFloat(v);
};

function parseTransform(value) {
  let cur = identity();
  const re = /([a-zA-Z0-9]+)\(([^)]*)\)/g;
  let m;
  while ((m = re.exec(value))) {
    const [, name, raw] = m;
    const a = raw.split(",").map((s) => s.trim());
    const fn = identity();
    if (name === "translate3d" || name === "translate") {
      const x = len(a[0] ?? "0");
      const y = len(a[1] ?? "0");
      fn.f = [x.f, y.f];
      fn.p = [x.p, y.p];
    } else if (name === "translateX") {
      const x = len(a[0]);
      fn.f = [x.f, 0];
      fn.p = [x.p, 0];
    } else if (name === "translateY") {
      const y = len(a[0]);
      fn.f = [0, y.f];
      fn.p = [0, y.p];
    } else if (name === "translateZ") {
      continue;
    } else if (name === "scale3d" || name === "scale") {
      const sx = parseFloat(a[0]);
      const sy = a[1] !== undefined ? parseFloat(a[1]) : sx;
      fn.m = [sx, 0, 0, sy];
    } else if (name === "scaleX") {
      fn.m = [parseFloat(a[0]), 0, 0, 1];
    } else if (name === "scaleY") {
      fn.m = [1, 0, 0, parseFloat(a[0])];
    } else if (name === "rotate" || name === "rotateZ") {
      const r = (deg(a[0]) * Math.PI) / 180;
      fn.m = [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r)];
    } else if (name === "rotate3d") {
      const [x, y, z] = a.slice(0, 3).map(Number);
      if (x !== 0 || y !== 0) return null; // 3D
      const r = ((z >= 0 ? 1 : -1) * deg(a[3]) * Math.PI) / 180;
      fn.m = [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r)];
    } else {
      return null; // skew, rotateX/Y, perspective …
    }
    cur = compose(cur, fn);
  }
  // Zerlegen: M = R(θ) · diag(sx, sy)
  const [a, b, c, d] = cur.m;
  const sx = Math.hypot(a, b);
  const det = a * d - b * c;
  const sy = sx > 1e-9 ? det / sx : 0;
  const rot = (Math.atan2(b, a) * 180) / Math.PI;
  const r4 = (n) => Math.round(n * 1e4) / 1e4;
  return {
    move: [r4(cur.f[0]), r4(cur.f[1])],
    movePx: [r4(cur.p[0]), r4(cur.p[1])],
    scale: [r4(sx), r4(sy)],
    rotate: r4(rot),
  };
}

const ORIGIN_WORDS = { left: 0, center: 0.5, right: 1, top: 0, bottom: 1 };
function parseOrigin(v) {
  if (!v) return [0.5, 0.5];
  const words = v.trim().split(/\s+/);
  let x = 0.5;
  let y = 0.5;
  for (const w of words) {
    if (w === "left" || w === "right") x = ORIGIN_WORDS[w];
    else if (w === "top" || w === "bottom") y = ORIGIN_WORDS[w];
    else if (w.endsWith("%")) {
      // erste Prozentangabe = x, zweite = y
      if (words.indexOf(w) === 0) x = parseFloat(w) / 100;
      else y = parseFloat(w) / 100;
    }
  }
  return [x, y];
}

function parseFile(path, kind) {
  const css = readFileSync(path, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const name = css.match(/@keyframes\s+([A-Za-z]+)/)[1];
  const kfBody = css.slice(css.indexOf("{", css.indexOf("@keyframes")) + 1);
  // Klassenregel (Ursprung, Easing, Dauer-Faktor) nach dem Keyframes-Block
  const cls = css.match(/\.[A-Za-z]+\s*\{([^}]*)\}/g)?.at(-1) ?? "";
  const origin = parseOrigin(cls.match(/transform-origin:\s*([^;]+);/)?.[1]);
  const defaultEase = cls.match(/animation-timing-function:\s*([^;]+);/)?.[1];
  const factor = Number(cls.match(/--animate-duration\)\s*\*\s*([\d.]+)/)?.[1] ?? 1);
  const blocks = [...kfBody.matchAll(/([^{}]+)\{([^{}]*)\}/g)];
  /** offset → { ease?, opacity?, transform? } */
  const frames = new Map();
  for (const [, sel, body] of blocks) {
    if (sel.includes("animation-name") || sel.trim().startsWith(".")) continue;
    const props = Object.fromEntries(
      body
        .split(";")
        .map((s) => s.split(":"))
        .filter((p) => p.length >= 2)
        .map(([k, ...v]) => [k.trim(), v.join(":").trim()]),
    );
    for (let s of sel.split(",")) {
      s = s.trim();
      if (!s) continue;
      const t = s === "from" ? 0 : s === "to" ? 1 : parseFloat(s) / 100;
      if (Number.isNaN(t)) continue;
      const f = frames.get(t) ?? {};
      if (props["animation-timing-function"])
        f.ease = parseEase(props["animation-timing-function"]);
      if (props.opacity !== undefined) f.opacity = Number(props.opacity);
      if (props.transform !== undefined) {
        const tr = parseTransform(props.transform);
        if (tr === null) return { name, unsupported: true };
        f.transform = tr;
      }
      frames.set(t, f);
    }
  }
  const keyframes = [...frames.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([t, f]) => ({ t: Math.round(t * 1e4) / 1e4, ...f }));
  return {
    id: name,
    kind,
    duration: factor,
    origin,
    ...(defaultEase ? { ease: parseEase(defaultEase) } : {}),
    keyframes,
  };
}

const presets = [];
const skipped = [];
const src = join(pkg, "source");
for (const [group, kind] of Object.entries(GROUPS)) {
  for (const file of readdirSync(join(src, group)).sort()) {
    const id = file.replace(".css", "");
    const k = kind ?? SPECIAL[id];
    if (!k || DEPRECATED.has(id)) continue;
    const p = parseFile(join(src, group, file), k);
    if (p.unsupported) skipped.push(id);
    else presets.push({ ...p, group: group.replace(/_(entrances|exits|seekers)$/, "") });
  }
}

mkdirSync(out, { recursive: true });
writeFileSync(
  join(out, "animate.json"),
  JSON.stringify(
    {
      source:
        "Animate.css 4.1.1 (https://animate.style), MIT – umgerechnet mit scripts/convert-animate-css.mjs",
      pixelReference: 1080,
      presets,
    },
    null,
    2,
  ) + "\n",
);
copyFileSync(join(pkg, "LICENSE"), join(out, "LICENSE-animate.css.txt"));
console.log(`${presets.length} Vorlagen, übersprungen (3D/Skew): ${skipped.join(", ")}`);
