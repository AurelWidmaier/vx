// Legt ffmpeg/ffprobe für den Release-Build bereit (Tauri `externalBin` erwartet
// src-tauri/binaries/<name>-<target-triple>.exe). Quelle: VX_FFMPEG_DIR, sonst PATH.
// Bevorzugt Hardlinks (gleiches Laufwerk): ~450 MB werden nicht kopiert. Nicht im Git (.gitignore).
import { execSync } from "node:child_process";
import { copyFileSync, existsSync, linkSync, mkdirSync, statSync } from "node:fs";
import { delimiter, join } from "node:path";

const triple = execSync("rustc -vV")
  .toString()
  .match(/host: (\S+)/)?.[1];
if (!triple) throw new Error("Rust-Zielplattform nicht ermittelbar (rustc -vV)");
const exe = process.platform === "win32" ? ".exe" : "";
const outDir = join(import.meta.dirname, "..", "src-tauri", "binaries");
mkdirSync(outDir, { recursive: true });

const searchDirs = [process.env.VX_FFMPEG_DIR, ...(process.env.PATH ?? "").split(delimiter)].filter(
  Boolean,
);

for (const tool of ["ffmpeg", "ffprobe"]) {
  const source = searchDirs.map((d) => join(d, tool + exe)).find((p) => existsSync(p));
  if (!source) throw new Error(`${tool} nicht gefunden (VX_FFMPEG_DIR oder PATH)`);
  const target = join(outDir, `${tool}-${triple}${exe}`);
  if (existsSync(target) && statSync(target).size === statSync(source).size) {
    console.log(`${tool}: vorhanden`);
    continue;
  }
  try {
    linkSync(source, target);
    console.log(`${tool}: verlinkt ← ${source}`);
  } catch {
    copyFileSync(source, target);
    console.log(`${tool}: kopiert ← ${source}`);
  }
}
