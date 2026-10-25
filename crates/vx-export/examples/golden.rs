//! Golden-Referenz: rendert die Szenen aus `tests/golden/scenes.json` mit dem Export-Renderer und
//! schreibt sie als rohes RGBA nach `tests/golden/out/rust/<name>.rgba`. Die Vorschau
//! (`src/dev/golden.ts`) rendert dieselben Szenen und vergleicht. Aufruf über `npm run golden`.

use serde::Deserialize;
use std::path::PathBuf;
use vx_core::model::{MediaKind, ParamValue};
use vx_core::resolve::{
    AdjustmentLayer, BlendNext, LayerEffect, Transform, TransitionLayer, VideoLayer,
};
use vx_core::time::Flicks;
use vx_export::renderer::{Backdrop, LayerImage, OutputDepth, Renderer};

#[derive(Deserialize)]
struct File {
    scenes: Vec<Scene>,
}

#[derive(Deserialize)]
struct Scene {
    name: String,
    width: u32,
    height: u32,
    background: [f64; 4],
    layers: Vec<SceneLayer>,
    #[serde(default)]
    adjustments: Vec<SceneAdjustment>,
    /// Übergang zwischen Ebene 0 (von) und 1 (nach).
    #[serde(default)]
    transition: Option<SceneTransition>,
    /// Diese Szene für JEDEN Übergang rendern (Name `tr-<id>`), Fortschritt aus `transition`.
    #[serde(default, rename = "transitionAll")]
    transition_all: bool,
}

#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct SceneTransition {
    #[serde(default)]
    effect_id: String,
    progress: f64,
    #[serde(default)]
    params: std::collections::BTreeMap<String, ParamValue>,
}

/// Übergang der Szene → Shader-Werte wie `resolve()` (Clips c0 → c1).
fn transition_layer(scene: &Scene, tr: &SceneTransition) -> TransitionLayer {
    let m = vx_core::effects::manifest(&tr.effect_id).expect("Übergang");
    let layout = m.uniform_layout.as_ref().expect("Layout");
    TransitionLayer {
        from: 0,
        to: 1,
        from_clip: "c0".into(),
        to_clip: "c1".into(),
        effect_id: tr.effect_id.clone(),
        uniforms: vx_core::effects::pack_transition(
            m,
            layout,
            tr.progress,
            f64::from(scene.width) / f64::from(scene.height),
            |n| tr.params.get(n).cloned(),
        ),
        progress: tr.progress,
    }
}

/// Anpassungsclip in der Szene: wirkt nach `below` Ebenen auf das ganze Bild.
#[derive(Deserialize)]
struct SceneAdjustment {
    below: usize,
    opacity: f64,
    effects: Vec<SceneEffect>,
    /// Zeit ab Clipanfang in Sekunden (zeitabhängige Effekte).
    #[serde(default)]
    time: f64,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct SceneTransform {
    position: Option<[f64; 2]>,
    scale: Option<[f64; 2]>,
    rotation: Option<f64>,
    flip: Option<[bool; 2]>,
    crop: Option<[f64; 4]>,
}

#[derive(Deserialize)]
struct SceneLayer {
    pattern: String,
    width: u32,
    height: u32,
    transform: SceneTransform,
    opacity: f64,
    #[serde(default)]
    effects: Vec<SceneEffect>,
    /// „Mischen“: zweites Muster und sein Anteil.
    #[serde(default)]
    blend: Option<SceneBlend>,
    /// Effekte wie am Clip: Kette über `resolve::layer_effects` (Reihenfolge, Masken, Zwischenbild).
    #[serde(default)]
    chain: bool,
    /// Drehung der Quelle (Grad im Uhrzeigersinn, wie Handyvideos).
    #[serde(default)]
    #[serde(rename = "sourceRotation")]
    source_rotation: u16,
    /// Text-Ebene: statt des Musters gerasterter Text (vx-text).
    #[serde(default)]
    text: Option<vx_core::text::TextSpec>,
    /// Sticker-Ebene: SVG aus `tests/golden/stickers/<id>.svg` (vx-text/resvg).
    #[serde(default)]
    sticker: Option<vx_core::sticker::StickerSpec>,
    /// Motion-Ebene: Skript (vx-motion), volle Fläche in Szenengröße wie der Export.
    #[serde(default)]
    motion: Option<vx_core::motion::MotionSpec>,
    /// Bilddatei aus `tests/golden/images/` statt des Musters (z. B. PNG mit Alpha), decodiert mit
    /// ffmpeg wie im Export.
    #[serde(default)]
    image: Option<String>,
    /// Clip-Stil in Szenen-Pixeln (wie `VideoLayer.style`).
    #[serde(default)]
    style: Option<vx_core::resolve::LayerStyle>,
}

#[derive(Deserialize)]
struct SceneBlend {
    pattern: String,
    weight: f32,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SceneEffect {
    effect_id: String,
    params: std::collections::BTreeMap<String, ParamValue>,
}

/// Muster als 8-bit-RGBA – dieselben Ganzzahl-Formeln wie `src/dev/golden-patterns.ts`.
fn pattern(name: &str, w: u32, h: u32) -> Vec<u8> {
    let scale = |v: u32, max: u32| ((v * 255 + (max - 1) / 2) / (max - 1)) as u8;
    let mut out = Vec::with_capacity((w * h * 4) as usize);
    for y in 0..h {
        for x in 0..w {
            let px: [u8; 3] = match name {
                "ramp" => [scale(x, w); 3],
                "bars" => {
                    const BARS: [[u8; 3]; 8] = [
                        [235, 235, 235],
                        [235, 235, 16],
                        [16, 235, 235],
                        [16, 235, 16],
                        [235, 16, 235],
                        [235, 16, 16],
                        [16, 16, 235],
                        [16, 16, 16],
                    ];
                    BARS[(x * 8 / w) as usize]
                }
                "checker" => {
                    if (x / 8 + y / 8) % 2 == 1 {
                        [230, 40, 40]
                    } else {
                        [20, 90, 200]
                    }
                }
                _ => [scale(x, w), scale(y, h), 128], // "gradient"
            };
            out.extend_from_slice(&[px[0], px[1], px[2], 255]);
        }
    }
    out
}

/// Szenen-Effekt → Shader-Werte, wie `resolve()` (inkl. LUT-Kennung aus `lut`).
fn layer_effect(e: &SceneEffect) -> LayerEffect {
    let m = vx_core::effects::manifest(&e.effect_id).expect("Effekt");
    LayerEffect {
        instance: None,
        snapshot: Default::default(),
        effect_id: e.effect_id.clone(),
        resource: match e.params.get("lut") {
            Some(ParamValue::Text(id)) => Some(id.clone()),
            _ => None,
        },
        uniforms: vx_core::effects::pack_effect(m, |n| e.params.get(n).cloned()),
    }
}

/// Szenen-Effekte als Effekt-Instanzen eines Clips → Kette wie `resolve()`.
fn chain(effects: &[SceneEffect]) -> Vec<LayerEffect> {
    let instances: Vec<vx_core::model::EffectInstance> = effects
        .iter()
        .enumerate()
        .map(|(i, e)| vx_core::model::EffectInstance {
            id: format!("e{i}"),
            effect_id: e.effect_id.clone(),
            effect_version: vx_core::effects::manifest(&e.effect_id).map_or(1, |m| m.version),
            enabled: true,
            params: e
                .params
                .iter()
                .map(|(k, v)| {
                    (
                        k.clone(),
                        vx_core::model::Param {
                            value: v.clone(),
                            keyframes: None,
                        },
                    )
                })
                .collect(),
        })
        .collect();
    vx_core::resolve::layer_effects(&instances, Flicks::ZERO, false)
}

/// RGBA-Bild um `degrees` (Vielfaches von 90) im Uhrzeigersinn drehen.
/// Bilddatei → RGBA 8 bit (gerades Alpha) über ffmpeg, wie der Export-Decoder.
fn decode_image(path: &std::path::Path, w: u32, h: u32) -> Vec<u8> {
    let ffmpeg = vx_media::tools::locate(vx_media::tools::Tool::Ffmpeg).expect("ffmpeg");
    let out = std::process::Command::new(ffmpeg)
        .args(["-hide_banner", "-loglevel", "error", "-i"])
        .arg(path)
        .args(["-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgba", "-"])
        .output()
        .expect("ffmpeg starten");
    assert_eq!(
        out.stdout.len(),
        (w * h * 4) as usize,
        "Größe von {}",
        path.display()
    );
    out.stdout
}

fn rotate_cw(rgba: Vec<u8>, w: u32, h: u32, degrees: u16) -> (Vec<u8>, u32, u32) {
    let mut img = (rgba, w, h);
    for _ in 0..(degrees / 90) % 4 {
        let (src, w, h) = img;
        let mut dst = vec![0u8; src.len()];
        for y in 0..h {
            for x in 0..w {
                // (x, y) → (h - 1 - y, x) in einem Bild der Breite h
                let s = ((y * w + x) * 4) as usize;
                let d = ((x * h + (h - 1 - y)) * 4) as usize;
                dst[d..d + 4].copy_from_slice(&src[s..s + 4]);
            }
        }
        img = (dst, h, w);
    }
    img
}

/// Ebene, Quellbild, ggf. nächstes Bild (Mischen), Szenenangaben, Bildgröße.
type PreparedLayer<'a> = (
    VideoLayer,
    Vec<u8>,
    Option<Vec<u8>>,
    &'a SceneLayer,
    (u32, u32),
);

fn main() {
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../tests/golden");
    let text = std::fs::read_to_string(root.join("scenes.json")).expect("scenes.json");
    let file: File = serde_json::from_str(&text).expect("scenes.json lesbar");
    let out = root.join("out/rust");
    std::fs::create_dir_all(&out).expect("Ausgabeordner");
    // „transitionAll“: je Übergang eine eigene Szene `tr-<id>`.
    let mut scenes: Vec<(String, &Scene, Option<SceneTransition>)> = Vec::new();
    for scene in &file.scenes {
        if scene.transition_all {
            let base = scene.transition.clone().expect("transition");
            for m in vx_core::effects::manifests()
                .iter()
                .filter(|m| m.kind == vx_core::effects::EffectKind::Transition)
            {
                let mut tr = base.clone();
                tr.effect_id = m.id.clone();
                scenes.push((format!("tr-{}", m.id), scene, Some(tr)));
            }
        } else {
            scenes.push((scene.name.clone(), scene, scene.transition.clone()));
        }
    }
    let mut texts = vx_text::TextRenderer::new();
    for (name, scene, transition) in &scenes {
        // Glas-Masken der Motion-Ebenen (Index der Ebene, Maske, Radius).
        let backdrops = std::cell::RefCell::new(Vec::<(usize, Vec<u8>, f32)>::new());
        let layers: Vec<PreparedLayer> = scene
            .layers
            .iter()
            .enumerate()
            .map(|(i, l)| {
                let t = &l.transform;
                let layer = VideoLayer {
                    clip_id: format!("c{i}"),
                    media_id: "m".into(),
                    kind: MediaKind::Video,
                    source_time: Flicks::ZERO,
                    source_rotation: l.source_rotation,
                    transform: Transform {
                        position: t.position.unwrap_or([0.0, 0.0]),
                        scale: t.scale.unwrap_or([1.0, 1.0]),
                        rotation: t.rotation.unwrap_or(0.0),
                        flip: t.flip.unwrap_or([false, false]),
                        crop: t.crop.unwrap_or([0.0; 4]),
                    },
                    opacity: l.opacity,
                    effects: if l.chain {
                        chain(&l.effects)
                    } else {
                        l.effects.iter().map(layer_effect).collect()
                    },
                    blend: l.blend.as_ref().map(|b| BlendNext {
                        next_time: Flicks::ZERO,
                        weight: b.weight,
                    }),
                    text: None,
                    sticker: None,
                    motion: None,
                    style: l.style.clone(),
                };
                let next = l
                    .blend
                    .as_ref()
                    .map(|b| pattern(&b.pattern, l.width, l.height));
                if let Some(spec) = &l.sticker {
                    let svg = std::fs::read(root.join("stickers").join(format!("{}.svg", spec.id)))
                        .expect("Sticker der Szene");
                    let img = vx_text::svg::rasterize_svg(&svg, spec.size).expect("SVG");
                    let mut layer = layer;
                    layer.kind = MediaKind::Sticker;
                    layer.sticker = Some(spec.clone());
                    return (layer, img.rgba, None, l, (img.width, img.height));
                }
                if let Some(spec) = &l.motion {
                    let script =
                        vx_motion::MotionScript::compile(&spec.script).expect("Skript der Szene");
                    let values = spec
                        .values
                        .iter()
                        .map(|(k, v)| (k.clone(), v.clone()))
                        .collect();
                    let mut motion = vx_motion::Renderer::new();
                    let built = script
                        .build_with(
                            spec.time,
                            spec.duration,
                            scene.width,
                            scene.height,
                            &values,
                            &mut motion,
                        )
                        .expect("Szene bauen");
                    let img = motion.render(&built);
                    if let Some(mask) = img.backdrop_canvas() {
                        backdrops.borrow_mut().push((i, mask, img.backdrop_radius));
                    }
                    let mut layer = layer;
                    layer.kind = MediaKind::Motion;
                    layer.motion = Some(spec.clone());
                    return (layer, img.to_canvas(), None, l, (scene.width, scene.height));
                }
                if let Some(spec) = &l.text {
                    let img = texts.rasterize(spec);
                    let mut layer = layer;
                    layer.kind = MediaKind::Text;
                    layer.text = Some(spec.clone());
                    return (layer, img.rgba, None, l, (img.width, img.height));
                }
                // Gedrehte Quelle: wie der Export-Decoder (autorotate) vorab drehen.
                let source = match &l.image {
                    Some(name) => decode_image(&root.join("images").join(name), l.width, l.height),
                    None => pattern(&l.pattern, l.width, l.height),
                };
                let (rgba, w, h) = rotate_cw(source, l.width, l.height, l.source_rotation);
                (layer, rgba, next, l, (w, h))
            })
            .collect();
        let images: Vec<LayerImage> = layers
            .iter()
            .map(|(layer, rgba, next, _, (w, h))| LayerImage {
                layer,
                rgba,
                width: *w,
                height: *h,
                deep: false,
                next: next.as_deref(),
            })
            .collect();
        let adjustments: Vec<AdjustmentLayer> = scene
            .adjustments
            .iter()
            .map(|a| AdjustmentLayer {
                below: a.below,
                opacity: a.opacity,
                effects: a.effects.iter().map(layer_effect).collect(),
                time: Flicks((a.time * 705_600_000.0).round() as i64),
            })
            .collect();
        let mut renderer =
            Renderer::new(scene.width, scene.height, OutputDepth::Eight).expect("GPU für Golden");
        renderer.set_lut_dir(Some(root.join("luts")));
        let transitions: Vec<TransitionLayer> = transition
            .iter()
            .map(|tr| transition_layer(scene, tr))
            .collect();
        let backdrops = backdrops.into_inner();
        let glass: Vec<Backdrop> = backdrops
            .iter()
            .map(|(i, mask, radius)| Backdrop {
                layer: *i,
                rgba: mask,
                radius: *radius,
            })
            .collect();
        let rgba = renderer
            .render_full(
                scene.background,
                &images,
                &adjustments,
                &transitions,
                &glass,
            )
            .expect("rendern");
        std::fs::write(out.join(format!("{name}.rgba")), rgba).expect("schreiben");
        println!("{name}: {}×{}", scene.width, scene.height);
    }
}
