# Effekt-Module

Jeder Effekt, Filter, Übergang oder Generator ist ein eigener Ordner `effects/<id>/`:

- `manifest.json` – ID, Version, Typ (`video-effect`, `audio-effect`, `transition`, `generator`),
  Parameter-Schema (Typ, Default, Min/Max, keyframefähig, Labels de/en), Render-Passes.
- `*.wgsl` – Shader mit fester Signatur. Läuft identisch in der Vorschau (WebGPU) und im Export (wgpu).

Ein neuer Effekt = ein neuer Ordner. Frontend (`import.meta.glob`) und Rust (`build.rs`) finden ihn
automatisch – Manifest **und** Shader.

Video-Effekte (`kind: video-effect`): Manifest `shader` (Datei im Ordner) und `passes` (Fragment-Einstiege in
Reihenfolge). Vertrag siehe `shaders/effect.wgsl`: `src` (voriger Pass), `orig` (Eingang), `param(i)` in
Manifest-Reihenfolge (Zahl/Schalter 1 Wert, vec2 2, Farbe 4), `info` (Breite, Höhe, Quellzeit). Gepackt und
ausgewertet wird EINMAL in Rust (`resolve()` → `VideoLayer.effects`); neutrale Effekte entfallen. Radien und
Rauschen in Anteilen der Bildhöhe, Zufall nur über den Ganzzahl-Hash `hash_cell` (bitgenau auf jeder GPU).
`info.w` = Drehung des Inhalts bis zur Anzeigerichtung (Grad im Uhrzeigersinn). Masken (`core.mask`): jede Maske
eine Instanz, alle aktiven Masken eines Clips laufen als EIN Pass (`vx_core::effects::pack_masks`).
Parameter können `group` (Abschnitt im Inspector) und `track` (Schieber-Verlauf, Token `--track-<name>`) haben. Vorhanden: die Basis-Effekte jedes Clips `core.transform`, `core.opacity`, `core.volume` (Typ `base`,
nur Manifest – gerendert werden sie fest in Compositor/Export).

Parameter im Manifest (Typen: `vx_core::effects::ParamSpec`): `name`, `label {de,en}`, `type`
(`number` | `vec2` | `bool` | `color` | `text`), `default`, optional `min`/`max`/`step` (Modell-Einheiten),
`displayScale` (Anzeige = Wert × Faktor, z. B. 1 → 100 %), `unit`, `origin`/`detents` (Slider), `control`
(`slider` | `field` | `dial` | `vec2`), `keyframable`. `cargo test -p vx-core` prüft jedes Manifest.
