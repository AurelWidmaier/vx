// Golden-Test Vorschau ↔ Export (npm run golden).
//
// 1. Export-Referenz rendern: `cargo run -p vx-export --example golden` → tests/golden/out/rust/
// 2. Vite: vorhandenen Dev-Server auf :1420 nutzen, sonst eigenen auf :1431 starten.
// 3. Eigenes Headless-Edge (eigenes Profil, Port 9334) öffnet tests/golden/golden.html, die Seite
//    rendert dieselben Szenen mit dem WebGPU-Compositor und vergleicht Bildpunkt für Bildpunkt.
// Braucht GPU und Browser – deshalb nicht Teil von `npm run check`.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Grenzen: Rundung/Filterung der GPUs unterscheidet sich minimal, Dithering ±1. */
const MAX_DIFF = 3;
const MAX_OVER2 = 0.001;

const root = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function up(url) {
  try {
    return (await fetch(url)).ok;
  } catch {
    return false;
  }
}

function edgePath() {
  const candidates = [
    process.env["ProgramFiles(x86)"] &&
      join(process.env["ProgramFiles(x86)"], "Microsoft/Edge/Application/msedge.exe"),
    process.env.ProgramFiles &&
      join(process.env.ProgramFiles, "Microsoft/Edge/Application/msedge.exe"),
    process.env.VX_GOLDEN_BROWSER,
  ].filter(Boolean);
  const found = candidates.find((p) => existsSync(p));
  if (!found) throw new Error("Edge nicht gefunden (VX_GOLDEN_BROWSER setzen)");
  return found;
}

async function cdpEval(port, expression) {
  const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const page = targets.find((t) => t.type === "page" && t.url.includes("golden.html"));
  if (!page) return undefined;
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r, { once: true }));
  const reply = new Promise((resolve) =>
    ws.addEventListener("message", (e) => {
      const m = JSON.parse(e.data);
      if (m.id === 1) resolve(m.result?.result?.value);
    }),
  );
  ws.send(
    JSON.stringify({
      id: 1,
      method: "Runtime.evaluate",
      params: { expression, returnByValue: true },
    }),
  );
  const value = await reply;
  ws.close();
  return value;
}

console.log("1/3 Export-Referenz rendern …");
const cargo = spawnSync("cargo run -q -p vx-export --release --example golden", {
  cwd: root,
  stdio: "inherit",
  shell: true,
});
if (cargo.status !== 0) process.exit(cargo.status ?? 1);

let base = "http://localhost:1420";
let vite = null;
if (!(await up(base))) {
  console.log("2/3 Vite starten (:1431) …");
  base = "http://localhost:1431";
  vite = spawn("npx vite --port 1431 --strictPort", {
    cwd: root,
    stdio: "ignore",
    shell: true,
  });
  for (let i = 0; i < 120 && !(await up(base)); i++) await wait(500);
} else {
  console.log("2/3 vorhandenen Vite-Server (:1420) nutzen");
}

console.log("3/3 Vorschau im Headless-Browser rendern und vergleichen …");
const profile = mkdtempSync(join(tmpdir(), "vx-golden-"));
const port = 9334;
const edge = spawn(
  edgePath(),
  [
    "--headless=new",
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`,
    "--disable-sync",
    "--disable-extensions",
    "--no-first-run",
    "--enable-unsafe-webgpu",
    `${base}/tests/golden/golden.html`,
  ],
  { stdio: "ignore" },
);

let result;
try {
  for (let i = 0; i < 120 && result === undefined; i++) {
    await wait(500);
    result = await cdpEval(port, "window.__golden").catch(() => undefined);
  }
} finally {
  edge.kill();
  vite?.kill();
  await wait(500);
  rmSync(profile, { recursive: true, force: true });
}

if (!result) {
  console.error("Kein Ergebnis von der Golden-Seite (Zeitüberschreitung).");
  process.exit(1);
}
if (result.error) {
  console.error("Fehler:", result.error);
  process.exit(1);
}
let failed = 0;
for (const r of result.results) {
  const ok = r.maxDiff <= MAX_DIFF && r.over2 <= MAX_OVER2;
  if (!ok) failed++;
  if (!ok)
    for (const w of r.worst ?? [])
      console.log(`       bei ${w[0]},${w[1]}: Vorschau ${w.slice(2, 5)} Export ${w.slice(5, 8)}`);
  console.log(
    `${ok ? "ok  " : "FEHL"} ${r.name.padEnd(16)} max ${String(r.maxDiff).padStart(3)}  >2: ${(r.over2 * 100).toFixed(3)} %`,
  );
}
process.exit(failed ? 1 : 0);
