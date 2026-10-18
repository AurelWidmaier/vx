# Effekt-Module

Jeder Effekt, Filter, Übergang oder Generator ist ein eigener Ordner `effects/<id>/`:

- `manifest.json` – ID, Version, Typ (`video-effect`, `audio-effect`, `transition`, `generator`),
  Parameter-Schema (Typ, Default, Min/Max, keyframefähig, Labels de/en), Render-Passes.
- `*.wgsl` – Shader mit fester Signatur. Läuft identisch in der Vorschau (WebGPU) und im Export (wgpu).

Ein neuer Effekt = ein neuer Ordner. Frontend (`import.meta.glob`) und Rust (`build.rs`) finden ihn
automatisch. Vorhanden: die Basis-Effekte jedes Clips `core.transform`, `core.opacity`, `core.volume` (Typ `base`,
nur Manifest – gerendert werden sie fest in Compositor/Export).

Parameter im Manifest (Typen: `vx_core::effects::ParamSpec`): `name`, `label {de,en}`, `type`
(`number` | `vec2` | `bool` | `color` | `text`), `default`, optional `min`/`max`/`step` (Modell-Einheiten),
`displayScale` (Anzeige = Wert × Faktor, z. B. 1 → 100 %), `unit`, `origin`/`detents` (Slider), `control`
(`slider` | `field` | `dial` | `vec2`), `keyframable`. `cargo test -p vx-core` prüft jedes Manifest.
