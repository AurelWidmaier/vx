# Effekt-Module

Jeder Effekt, Filter, Übergang oder Generator ist ein eigener Ordner `effects/<id>/`:

- `manifest.json` – ID, Version, Typ (`video-effect`, `audio-effect`, `transition`, `generator`),
  Parameter-Schema (Typ, Default, Min/Max, keyframefähig, Labels de/en), Render-Passes.
- `*.wgsl` – Shader mit fester Signatur. Läuft identisch in der Vorschau (WebGPU) und im Export (wgpu).

Ein neuer Effekt = ein neuer Ordner. Frontend (`import.meta.glob`) und Rust (`build.rs`) finden ihn
automatisch. Die ersten Module (`core.transform`, `core.opacity`, `core.volume`) entstehen in Phase 1.
