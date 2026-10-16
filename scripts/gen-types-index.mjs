// Erzeugt packages/shared-types/src/index.ts, das alle von ts-rs generierten Typen re-exportiert.
// Wird von `npm run gen:types` und `npm run check` nach `cargo test` aufgerufen.
import { readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..", "packages", "shared-types", "src");
const names = readdirSync(join(root, "generated"))
  .filter((f) => f.endsWith(".ts"))
  .map((f) => f.slice(0, -3))
  .sort();

const lines = [
  "// GENERIERT von scripts/gen-types-index.mjs – nicht von Hand bearbeiten.",
  ...names.map((n) => `export type { ${n} } from "./generated/${n}";`),
  "",
];
writeFileSync(join(root, "index.ts"), lines.join("\n"));
console.log(`shared-types: ${names.length} Typen exportiert`);
