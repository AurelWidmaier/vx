# Render-Laufzeit (WGSL)

Vorschau (`src/engine/compositor.ts`, WebGPU) und Export (`crates/vx-export/src/renderer.rs`, wgpu)
laden **dieselben Dateien** (TS per `?raw`, Rust per `include_str!`). Je Plattform gibt es nur einen
kurzen Vorspann: wie die Quelle gelesen wird (`source_texel`) und in welches Format die Ausgabe geht.

Ablauf je Bild:

1. **Eingang** (`input.wgsl`) je Ebene: Quelle 1:1 → lineares Rec.709, Textur `rgba16float`.
2. **Effekte** (ab M6.3, Shader in `effects/<id>/`): Pässe auf der Ebenen-Textur, gleiche Reihenfolge.
3. **Zusammensetzen** (`compose.wgsl`): Viereck je Ebene, zurück nach Rec.709 codiert, Überblendung
   mit Deckkraft in `rgba16float`.
4. **Ausgabe**: Vorschau → Canvas (8 bit), Export → `rgba16uint` → ffmpeg `rgba64le`.

Effekte mit Radien (Schärfen, Klarheit, Vignette …) rechnen in Anteilen der Bildhöhe, nicht in
Pixeln – sonst sähe die kleine Vorschau anders aus als der Export.
