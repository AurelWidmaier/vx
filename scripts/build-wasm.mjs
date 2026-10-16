// Baut vx-core als WebAssembly für die Vorschau: cargo (wasm32) → wasm-bindgen → src/engine/core-wasm.
// Läuft automatisch vor `dev`, `build` und `check`. Braucht `wasm-bindgen-cli` in derselben Version
// wie die Crate `wasm-bindgen` (siehe Cargo.lock), installiert über
// `cargo install wasm-bindgen-cli --version <x.y.z> --locked`.
import { execFileSync } from "node:child_process";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const run = (cmd, args) => execFileSync(cmd, args, { cwd: root, stdio: "inherit" });

run("cargo", ["build", "--release", "--target", "wasm32-unknown-unknown", "-p", "vx-core-wasm"]);
run("wasm-bindgen", [
  join(root, "target", "wasm32-unknown-unknown", "release", "vx_core_wasm.wasm"),
  "--out-dir",
  join(root, "src", "engine", "core-wasm"),
  "--target",
  "web",
]);
