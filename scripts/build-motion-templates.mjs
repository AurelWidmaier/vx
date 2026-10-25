// Motion-Vorlagen bauen: presets/motion-templates/index.json (Namen, Länge, Beschreibung) + je
// Vorlage <id>.rhai → presets/motion-templates.json (das liest die App). Vorlagen mit
// "prelude": true bekommen _prelude.rhai (gemeinsame Bausteine) vorangestellt – Rhai-Skripte
// können nichts importieren, jedes Skript im Projekt muss für sich stehen.
//
//   node scripts/build-motion-templates.mjs          schreiben
//   node scripts/build-motion-templates.mjs --check  nur prüfen (npm run check)

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import prettier from "prettier";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dir = join(root, "presets/motion-templates");
const target = join(root, "presets/motion-templates.json");

const index = JSON.parse(readFileSync(join(dir, "index.json"), "utf8"));
const prelude = readFileSync(join(dir, "_prelude.rhai"), "utf8").replace(/\r\n/g, "\n");

const templates = index.templates.map(({ prelude: withPrelude, ...meta }) => {
  const own = readFileSync(join(dir, `${meta.id}.rhai`), "utf8").replace(/\r\n/g, "\n");
  return { ...meta, script: withPrelude ? `${prelude}\n${own}` : own };
});

const out = await prettier.format(
  JSON.stringify({
    _comment:
      "ERZEUGT von scripts/build-motion-templates.mjs aus presets/motion-templates/ – dort ändern. Motion-Graphics-Vorlagen (Text → Motion Graphic), eigenes Design; Rhai-Skripte für vx-motion (crates/vx-motion/API.md). Test: crates/vx-motion/tests/templates.rs rendert jede Vorlage.",
    templates,
  }),
  { ...(await prettier.resolveConfig(target)), parser: "json" },
);

if (process.argv.includes("--check")) {
  const current = readFileSync(target, "utf8").replace(/\r\n/g, "\n");
  if (current !== out) {
    console.error(
      "presets/motion-templates.json ist veraltet – node scripts/build-motion-templates.mjs",
    );
    process.exit(1);
  }
} else {
  writeFileSync(target, out);
  console.log(`${templates.length} Vorlagen → presets/motion-templates.json`);
}
