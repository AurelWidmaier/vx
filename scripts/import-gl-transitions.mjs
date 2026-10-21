// Übernimmt Übergänge aus dem npm-Paket gl-transitions (MIT/BSD je Übergang):
//   node scripts/import-gl-transitions.mjs <pfad/zum/gl-transitions-paket>
// Schreibt je Übergang `effects/gl.<name>/manifest.json` + `<name>.wgsl` (die fertige WGSL-Fassung
// des Pakets, unverändert) und `effects/gl-transitions-LICENSE.txt`.
//
// Übernommen wird nur, was in Vorschau und Export gleich aussieht: WGSL-Status „match“ (keine
// Gleitkomma-Zufallsmuster, die zwischen GPUs abweichen) und ohne Zusatz-Texturen.
import { copyFileSync, mkdirSync, readFileSync, rmSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const pkg = process.argv[2];
if (!pkg) throw new Error("Pfad zum gl-transitions-Paket fehlt");
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const effects = join(root, "effects");

const all = JSON.parse(readFileSync(join(pkg, "gl-transitions.json"), "utf8"));
const layouts = JSON.parse(readFileSync(join(pkg, "layouts.json"), "utf8"));
const compat = JSON.parse(readFileSync(join(pkg, "compatibility.json"), "utf8")).transitions;
const version = JSON.parse(readFileSync(join(pkg, "package.json"), "utf8")).version;

/** „BowTieHorizontal“ / „wind_swipe“ → „Bow Tie Horizontal“ / „Wind Swipe“. */
const title = (name) =>
  name
    .replace(/[_-]+/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim();

/** Wörter der Parameternamen → Deutsch (Wort für Wort; Unbekanntes bleibt). */
const DE = {
  Reverse: "Umkehren",
  Color: "Farbe",
  Colour: "Farbe",
  Clr: "Farbe",
  Bgcolor: "Hintergrundfarbe",
  Smoothness: "Weichheit",
  Direction: "Richtung",
  Zoom: "Zoom",
  Center: "Mitte",
  Scale: "Größe",
  Speed: "Tempo",
  Amplitude: "Amplitude",
  Rotation: "Drehung",
  Rotations: "Drehungen",
  Rot: "Drehung",
  Quickness: "Schnelligkeit",
  Shadow: "Schatten",
  In: "Ein",
  Strength: "Stärke",
  Reflection: "Spiegelung",
  Intensity: "Intensität",
  Angle: "Winkel",
  Num: "Anzahl",
  Back: "Zurück",
  Step: "Schritt",
  Steps: "Schritte",
  Power: "Stärke",
  Pow: "Stärke",
  Blur: "Unschärfe",
  Size: "Größe",
  Perspective: "Perspektive",
  Persp: "Perspektive",
  Depth: "Tiefe",
  Amount: "Menge",
  Edge: "Kante",
  Thickness: "Dicke",
  Separation: "Abstand",
  Squares: "Quadrate",
  Switch: "Wechsel",
  Type: "Art",
  Fade: "Blende",
  Border: "Rand",
  Star: "Stern",
  Count: "Anzahl",
  Flip: "Spiegeln",
  Starting: "Start",
  Start: "Start",
  End: "Ende",
  Height: "Höhe",
  Width: "Breite",
  Bounces: "Sprünge",
  Adjust: "Anpassung",
  Location: "Position",
  Grid: "Raster",
  Opening: "Öffnung",
  From: "Von",
  To: "Nach",
  Unzoom: "Herauszoomen",
  Floating: "Schweben",
  Line: "Linie",
  Spread: "Streuung",
  Hot: "Heiß",
  Bars: "Balken",
  Noise: "Rauschen",
  Frequency: "Frequenz",
  Drip: "Tropfen",
  Frame: "Bild",
  Rate: "Rate",
  Offset: "Versatz",
  Block: "Block",
  Ghost: "Geist",
  Red: "Rot",
  Cyan: "Cyan",
  Scanline: "Zeilen",
  Brightness: "Helligkeit",
  Phase: "Phase",
  Horizontal: "Waagerecht",
  Hexagons: "Sechsecke",
  Mosaic: "Mosaik",
  Min: "Min",
  Max: "Max",
  Segments: "Segmente",
  Dots: "Punkte",
  Peak: "Spitze",
  Swirl: "Wirbel",
  Barrel: "Tonne",
  Motion: "Bewegung",
  Down: "Runter",
  Second: "Zweite",
  Effect: "Effekt",
  Corner: "Ecke",
  Radius: "Radius",
  Tile: "Kachel",
};
const germanTitle = (name) =>
  title(name)
    .split(" ")
    .map((w) => DE[w] ?? w)
    .join(" ");

const param = (name, type, def) => {
  const label = { de: germanTitle(name), en: title(name) };
  switch (type) {
    case "float":
      return {
        name,
        label,
        type: "number",
        default: def,
        step: 0.01,
        control: "field",
        keyframable: true,
      };
    case "int":
      return {
        name,
        label,
        type: "number",
        default: def,
        step: 1,
        control: "field",
        keyframable: false,
      };
    case "bool":
      return { name, label, type: "bool", default: Boolean(def), keyframable: false };
    case "vec2":
    case "ivec2":
      return {
        name,
        label,
        type: "vec2",
        default: def,
        step: type === "ivec2" ? 1 : 0.01,
        control: "vec2",
        keyframable: false,
      };
    case "vec3":
      return { name, label, type: "color", default: [...def, 1], keyframable: false };
    case "vec4":
      return { name, label, type: "color", default: def, keyframable: false };
    default:
      throw new Error(`Typ ${type}`);
  }
};

// Alte Importe entfernen (Namen können sich zwischen Versionen ändern)
for (const d of readdirSync(effects))
  if (d.startsWith("gl.")) rmSync(join(effects, d), { recursive: true });

/**
 * Rendern in WebGPU (Vorschau) und wgpu (Export) sichtbar verschieden – Zufallsmuster über einen
 * Gleitkomma-Hash (`fract(sin(…))`), dessen Ergebnis von der GPU-Implementierung abhängt. Gefunden mit
 * `npm run golden` (Szene „transitions“). Später ggf. auf einen Ganzzahl-Hash umschreiben.
 */
const DIFFERS = new Set([
  "BlockDissolve",
  "ButterflyWaveScrawler",
  "FilmBurn",
  "GridFlip",
  "StripDatamoshGlitch",
  "burn0",
  "luminance_melt",
  "old_tv_lost_signal",
  "perlin",
  "randomsquares",
  "tangentMotionBlur",
  "undulatingBurnOut",
]);

const taken = [];
const skipped = [];
for (const t of all) {
  const status = compat[t.name]?.wgsl?.status;
  const layout = layouts[t.name];
  if (status !== "match" || t.textures?.length || !layout || DIFFERS.has(t.name)) {
    const why = DIFFERS.has(t.name)
      ? "Vorschau ≠ Export"
      : t.textures?.length
        ? "Texturen"
        : status;
    skipped.push(`${t.name} (${why})`);
    continue;
  }
  const id = `gl.${t.name}`;
  const dir = join(effects, id);
  mkdirSync(dir, { recursive: true });
  copyFileSync(join(pkg, "wgsl", `${t.name}.wgsl`), join(dir, `${t.name}.wgsl`));
  const params = Object.entries(t.paramsTypes).map(([n, type]) =>
    param(n, type, t.defaultParams[n]),
  );
  const manifest = {
    id,
    version: 1,
    kind: "transition",
    label: { de: title(t.name), en: title(t.name) },
    shader: `${t.name}.wgsl`,
    passes: ["main"],
    params,
    uniformLayout: { fields: layout.uniforms, size: layout.size },
    source: {
      name: t.name,
      author: t.author ?? "",
      license: t.license ?? "MIT",
      url: `https://github.com/gl-transitions/gl-transitions/blob/master/transitions/${t.name}.glsl`,
    },
  };
  writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  taken.push(t.name);
}
copyFileSync(join(pkg, "LICENSE"), join(effects, "gl-transitions-LICENSE.txt"));
console.log(
  `gl-transitions ${version}: ${taken.length} übernommen, ${skipped.length} ausgelassen: ${skipped.join(", ")}`,
);
