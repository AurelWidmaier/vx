// Prüft Architekturregel 14: Farben nur als Design-Tokens. Feste Farbwerte (#hex, rgb(), hsl())
// sind nur innerhalb von `:root { … }`-Blöcken in CSS erlaubt (dort werden die Tokens definiert).
// In TS/TSX nur in Zeilen mit dem Kommentar `tokens-ok` (z. B. Rückfallwerte, wenn CSS fehlt).
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const root = join(import.meta.dirname, "..");
const COLOR = /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?)\(/;

function* files(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "core-wasm" && entry.name !== "node_modules") yield* files(path);
    } else if (/\.(css|tsx?)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) yield path;
  }
}

/** Entfernt `:root …{ … }`-Blöcke (auch verschachtelt in @media), Zeilen bleiben erhalten. */
function stripRootBlocks(css) {
  let out = "";
  let i = 0;
  while (i < css.length) {
    const m = /:root[^{]*\{/g;
    m.lastIndex = i;
    const hit = m.exec(css);
    if (!hit) {
      out += css.slice(i);
      break;
    }
    out += css.slice(i, hit.index);
    let depth = 1;
    let j = hit.index + hit[0].length;
    while (j < css.length && depth > 0) {
      if (css[j] === "{") depth++;
      else if (css[j] === "}") depth--;
      j++;
    }
    out += css.slice(hit.index, j).replace(/[^\n]/g, " ");
    i = j;
  }
  return out;
}

const problems = [];
for (const file of files(join(root, "src"))) {
  let text = readFileSync(file, "utf8");
  // Kommentare ignorieren (Zeilen erhalten).
  text = text.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " "));
  if (file.endsWith(".css")) text = stripRootBlocks(text);
  text.split("\n").forEach((line, n) => {
    if (
      file.endsWith(".css")
        ? COLOR.test(line)
        : COLOR.test(line.replace(/\/\/.*$/, "")) && !line.includes("tokens-ok")
    ) {
      if (!file.endsWith(".css") && !/["'`][^"'`]*(#[0-9a-fA-F]{3,8}|rgba?\(|hsla?\()/.test(line))
        return;
      problems.push(`${relative(root, file)}:${n + 1}: ${line.trim()}`);
    }
  });
}

if (problems.length > 0) {
  console.error("Feste Farbwerte außerhalb der Design-Tokens (Regel 14):\n" + problems.join("\n"));
  process.exit(1);
}
console.log("Tokens: ok");
