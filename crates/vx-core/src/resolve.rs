//! `resolve()`: Projekt + Zeitpunkt → was ist zu sehen und zu hören.
//!
//! Dieselbe Funktion läuft in der Vorschau (WASM) und im Export (nativ). Damit können beide
//! nicht auseinanderlaufen: Welche Clips aktiv sind, welche Quellzeit gezeigt wird und welche
//! Effektwerte (inkl. Keyframes) gelten, entscheidet ausschließlich dieser Code.

use crate::model::{
    Clip, EffectInstance, FrameBlend, Interpolation, Keyframe, MediaAsset, MediaClip, MediaKind,
    Param, ParamValue, ProjectFile, Sequence, StreamKind, TimeMap, Track, TrackKind,
    TransitionAlignment,
};
use crate::time::Flicks;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// Alles, was für einen Zeitpunkt gerendert werden muss.
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct RenderGraph {
    pub width: u32,
    pub height: u32,
    pub background: [f64; 4],
    /// Von unten nach oben.
    pub layers: Vec<VideoLayer>,
    /// Anpassungsclips: wirken auf das bis dahin zusammengesetzte Bild (nach `below` Ebenen).
    #[serde(default)]
    pub adjustments: Vec<AdjustmentLayer>,
    /// Übergänge: je zwei Ebenen in `layers`, die statt einzeln über den Übergangs-Shader
    /// zusammengesetzt werden.
    #[serde(default)]
    pub transitions: Vec<TransitionLayer>,
    pub audio: Vec<AudioSource>,
}

/// Generator-Kennung des Anpassungsclips.
pub const ADJUSTMENT_GENERATOR: &str = "core.adjustment";
/// Effekt-Clip: ein Bildeffekt (`effects/fx.*`) auf alles darunter – gerechnet wie ein Anpassungsclip.
pub const FX_GENERATOR: &str = "core.fx";

/// Ein aktiver Anpassungsclip: seine Farbeffekte auf alles darunter, mit Deckkraft gemischt.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct AdjustmentLayer {
    /// Anzahl der Ebenen (von unten), die vorher zusammengesetzt sind.
    pub below: usize,
    pub effects: Vec<LayerEffect>,
    pub opacity: f64,
    /// Zeit ab Clipanfang (für zeitabhängige Effekte wie Körnung).
    pub time: Flicks,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct VideoLayer {
    pub clip_id: String,
    pub media_id: String,
    pub kind: MediaKind,
    /// Zeitpunkt in der Quelldatei.
    pub source_time: Flicks,
    /// Drehung der Quelle laut Metadaten (im Uhrzeigersinn), vor dem Clip-Transform.
    pub source_rotation: u16,
    pub transform: Transform,
    pub opacity: f64,
    /// Video-Effekte in Clip-Reihenfolge (neutrale entfallen), Werte zur Quellzeit ausgewertet.
    #[serde(default)]
    pub effects: Vec<LayerEffect>,
    /// „Mischen“ (Zeitlupe): nächstes Quellbild und sein Anteil – sonst ohne.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub blend: Option<BlendNext>,
    /// Text-Clip: was zu setzen ist (gerastert von `vx-text`, in Vorschau und Export gleich).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub text: Option<crate::text::TextSpec>,
    /// Sticker-Clip: welche SVG-Datei in welcher Größe (gerastert von `vx-text`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub sticker: Option<crate::sticker::StickerSpec>,
    /// Motion-Graphics-Clip: Skript, Zeit und Werte (ausgeführt und gerastert von `vx-motion`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub motion: Option<crate::motion::MotionSpec>,
    /// Clip-Stil (`core.style`): Ecken, Rand, Schatten – nur Video/Bild, fehlt = keiner.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub style: Option<LayerStyle>,
}

/// Ecken, Rand und Schlagschatten einer Ebene, in Sequenz-Pixeln (aus Pixeln einer 1080 px hohen
/// Fläche umgerechnet wie bei Text). Gezeichnet beim Zusammensetzen (`shaders/compose.wgsl`),
/// Geometrie in `geometry::compose_geometry`. Farben codiert (wie Text), Rand liegt innen.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct LayerStyle {
    pub radius: f64,
    pub border_width: f64,
    pub border_color: [f64; 4],
    /// Schattenfarbe mit der Deckkraft des Schattens im Alpha.
    pub shadow_color: [f64; 4],
    pub shadow_blur: f64,
    pub shadow_offset: [f64; 2],
}

/// Stil zur Zeit `t`; `None`, wenn er nichts bewirkt.
fn layer_style(effects: &[EffectInstance], t: Flicks, scale: f64) -> Option<LayerStyle> {
    let e = find(effects, "core.style")?;
    let col = |name: &str, default: [f64; 4]| match e.params.get(name).map(|p| evaluate(p, t)) {
        Some(ParamValue::Color(c)) => c.map(|v| v.clamp(0.0, 1.0)),
        _ => default,
    };
    let border_color = col("borderColor", [1.0, 1.0, 1.0, 1.0]);
    let mut shadow_color = col("shadowColor", [0.0, 0.0, 0.0, 1.0]);
    shadow_color[3] *= number(Some(e), "shadowOpacity", t, 0.0).clamp(0.0, 1.0);
    let style = LayerStyle {
        radius: number(Some(e), "radius", t, 0.0).max(0.0) * scale,
        border_width: number(Some(e), "borderWidth", t, 0.0).max(0.0) * scale,
        border_color,
        shadow_color,
        shadow_blur: number(Some(e), "shadowBlur", t, 40.0).max(0.0) * scale,
        shadow_offset: vec2(Some(e), "shadowOffset", t, [0.0, 20.0]).map(|v| v * scale),
    };
    let visible = style.radius > 0.0
        || (style.border_width > 0.0 && style.border_color[3] > 0.0)
        || style.shadow_color[3] > 0.0;
    visible.then_some(style)
}

/// Zwischenbild: `source_time` zeigt Quellbild i, `next_time` Quellbild i + 1, gemischt mit `weight`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct BlendNext {
    pub next_time: Flicks,
    pub weight: f32,
}

/// Zwischenbild bei „Mischen“: nur bei Zeitlupe (Tempo < 1), vorwärts, mit bekannter Quellrate.
/// `source_time` wird auf den Anfang von Bild i gesetzt (exakt dieses Bild), das Gewicht ist der
/// Bruchteil bis Bild i + 1.
fn blend_for(
    mc: &MediaClip,
    asset: &MediaAsset,
    source_time: &mut Flicks,
    speed: f64,
) -> Option<BlendNext> {
    let TimeMap::Curve { frame_blend, .. } = &mc.time_map else {
        return None;
    };
    if *frame_blend != FrameBlend::Blend
        || mc.reversed
        || speed >= 1.0
        || mc.stream != StreamKind::Video
    {
        return None;
    }
    let rate = asset.info.video.as_ref()?.frame_rate;
    // Raster ab `source_in`: so zählt auch der Export-Decoder (Bild k = source_in + k / Rate).
    let rel = *source_time - mc.source_in;
    let exact = rel.0 as f64 * rate.as_rational().num() as f64
        / (rate.as_rational().den() as f64 * crate::time::FLICKS_PER_SECOND as f64);
    let i = exact.floor();
    let weight = (exact - i) as f32;
    if weight < 1e-3 {
        return None;
    }
    *source_time = mc.source_in + rate.frame_to_flicks(i as i64);
    Some(BlendNext {
        next_time: mc.source_in + rate.frame_to_flicks(i as i64 + 1),
        weight,
    })
}

/// Ein Video-Effekt einer Ebene: Shader-Werte in Manifest-Reihenfolge (`effects::pack_uniforms`).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct LayerEffect {
    pub effect_id: String,
    pub uniforms: Vec<f32>,
    /// Datei aus der App-Bibliothek (z. B. LUT-Kennung), siehe Manifest `resource`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub resource: Option<String>,
    /// Zwischenbild der Kette: vor diesem Effekt merken bzw. statt `orig` binden (Masken der
    /// Farbkorrektur mischen zwischen dem Bild vor und nach der Korrektur).
    #[serde(default, skip_serializing_if = "Snapshot::is_none")]
    #[ts(as = "Option<Snapshot>", optional)]
    pub snapshot: Snapshot,
    /// Effekt-Instanz am Clip (für Pipetten/Messungen „vor dieser Ebene“); fehlt bei
    /// zusammengefassten Masken.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub instance: Option<String>,
}

/// Rolle eines Effekts beim gemerkten Zwischenbild (`LayerEffect::snapshot`).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum Snapshot {
    #[default]
    None,
    /// Eingang dieses Effekts merken (bevor er läuft).
    Save,
    /// Gemerktes Bild als `orig` binden.
    Use,
}

impl Snapshot {
    fn is_none(&self) -> bool {
        *self == Snapshot::None
    }
}

/// Erste Stelle der Farbkorrektur in der Kette: davor liegen nur Umrechnungen (Eingangsfarbraum,
/// LUT als Umrechnung). Eine Maske der Farbkorrektur begrenzt alles ab hier.
const CORRECTION_ORDER: u32 = 10;

/// Aktive Video-Effekte eines Clips in fester Reihenfolge (Manifest `order`, sonst wie im Clip),
/// zur Quellzeit `t`.
/// Effekt des Farbmanagements (Eingangsfarbraum).
pub const COLORSPACE_EFFECT: &str = "core.colorspace";

/// Werte, die nur mit eingeschaltetem Farbmanagement wirken: ohne gilt der Standard (kein
/// Eingangsfarbraum, Farbräder primär, LUT als Look). So bleibt ein Projekt beim Ausschalten
/// unverändert bearbeitbar, die Einstellungen gehen nicht verloren.
fn managed_only(effect_id: &str, param: &str) -> bool {
    matches!(
        (effect_id, param),
        ("core.wheels", "mode") | ("core.lut", "stage")
    )
}

/// Reihenfolge in der Kette: Manifest `order`; eine LUT als Umrechnung läuft direkt nach dem
/// Eingangsfarbraum, vor allen Korrekturen.
fn effect_order(e: &EffectInstance, managed: bool, t: Flicks) -> u32 {
    if managed
        && e.effect_id == "core.lut"
        && e.params.get("stage").map(|p| evaluate(p, t))
            == Some(crate::model::ParamValue::Text("input".into()))
    {
        return 5;
    }
    crate::effects::manifest(&e.effect_id)
        .and_then(|m| m.order)
        .unwrap_or(u32::MAX)
}

pub fn layer_effects(effects: &[EffectInstance], t: Flicks, managed: bool) -> Vec<LayerEffect> {
    use crate::effects::{MASK_EFFECT, MaskKind};
    let mut sorted: Vec<&EffectInstance> = effects.iter().collect();
    // Stabil: Masken (gleiche Stelle) bleiben in der Reihenfolge, in der sie angelegt wurden.
    sorted.sort_by_key(|e| effect_order(e, managed, t));
    let active = sorted
        .into_iter()
        .filter(|e| e.enabled && (managed || e.effect_id != COLORSPACE_EFFECT));
    let (masks, others): (Vec<&EffectInstance>, Vec<&EffectInstance>) =
        active.partition(|e| e.effect_id == MASK_EFFECT);
    // (Stelle in der Kette, Effekt)
    let mut out: Vec<(u32, LayerEffect)> = others
        .into_iter()
        .filter_map(|e| {
            let m = crate::effects::manifest(&e.effect_id)?;
            if m.kind != crate::effects::EffectKind::VideoEffect || m.shader.is_none() {
                return None;
            }
            let value = |name: &str| {
                if !managed && managed_only(&e.effect_id, name) {
                    return None; // Standard
                }
                e.params.get(name).map(|p| evaluate(p, t))
            };
            if crate::effects::is_neutral(m, value) {
                return None;
            }
            // Effekt mit Datei (LUT): ohne gewählte Datei wirkt er nicht.
            let resource = match m.resource.as_deref() {
                Some(name) => match value(name) {
                    Some(crate::model::ParamValue::Text(id)) if !id.is_empty() => Some(id),
                    _ => return None,
                },
                None => None,
            };
            Some((
                effect_order(e, managed, t),
                LayerEffect {
                    effect_id: e.effect_id.clone(),
                    uniforms: crate::effects::pack_uniforms(m, value),
                    resource,
                    snapshot: Snapshot::None,
                    instance: Some(e.id.clone()),
                },
            ))
        })
        .collect();
    let Some(m) = crate::effects::manifest(MASK_EFFECT) else {
        return out.into_iter().map(|(_, e)| e).collect();
    };
    let mask_order = m.order.unwrap_or(u32::MAX);
    // Alle Masken eines Ziels werden zu EINEM Effekt (siehe `effects::pack_masks`).
    let pack = |kind: MaskKind| -> Vec<crate::effects::PackedMask> {
        masks
            .iter()
            .filter(|e| crate::effects::mask_kind(e) == kind)
            .map(|e| {
                crate::effects::pack_mask(m, |name| e.params.get(name).map(|p| evaluate(p, t)))
            })
            .collect()
    };
    let color = pack(MaskKind::Color);
    let first = out.iter().position(|(o, _)| *o >= CORRECTION_ORDER);
    let last = out.iter().rposition(|(o, _)| *o < mask_order);
    // Ohne Korrektur gibt es nichts zu begrenzen.
    if let (false, Some(first), Some(last)) = (color.is_empty(), first, last)
        && first <= last
    {
        // Bild vor der Korrektur merken, danach mit der Maske zurückmischen.
        out[first].1.snapshot = Snapshot::Save;
        out.insert(
            last + 1,
            (
                mask_order,
                LayerEffect {
                    instance: None,
                    effect_id: m.id.clone(),
                    uniforms: crate::effects::pack_masks(&color, MaskKind::Color),
                    resource: None,
                    snapshot: Snapshot::Use,
                },
            ),
        );
    }
    let clip = pack(MaskKind::Clip);
    if !clip.is_empty() {
        let at = out
            .iter()
            .rposition(|(o, _)| *o <= mask_order)
            .map_or(0, |i| i + 1);
        out.insert(
            at,
            (
                mask_order,
                LayerEffect {
                    instance: None,
                    effect_id: m.id.clone(),
                    uniforms: crate::effects::pack_masks(&clip, MaskKind::Clip),
                    resource: None,
                    snapshot: Snapshot::None,
                },
            ),
        );
    }
    out.into_iter().map(|(_, e)| e).collect()
}

/// Clip-Transform. Position in Pixeln relativ zur Bildmitte, Rotation in Grad im Uhrzeigersinn,
/// Skalierung 1 = Quelle passend eingepasst („contain“).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Transform {
    pub position: [f64; 2],
    /// Skalierung X/Y (bei „einheitlich“ beide gleich).
    pub scale: [f64; 2],
    pub rotation: f64,
    /// Spiegeln horizontal/vertikal (in Anzeigerichtung).
    pub flip: [bool; 2],
    /// Zuschneiden: Anteil links, oben, rechts, unten (0–1) des angezeigten Bildes.
    pub crop: [f64; 4],
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct AudioSource {
    pub clip_id: String,
    pub media_id: String,
    pub source_time: Flicks,
    /// Wiedergabegeschwindigkeit (1 = normal).
    pub speed: f64,
    pub gain_db: f64,
}

/// Standardabweichung des `fx.blur`-Kernels je Radius 1, als Anteil der Bildhöhe (13 Abtastungen
/// über ±4 % der Höhe, Gewichte aus `effects/fx.blur/blur.wgsl`).
const FX_BLUR_SIGMA: f64 = 0.018_369;
/// Höchstens so viele Durchgänge für große Radien.
const BACKDROP_PASSES: usize = 4;

/// Hintergrund-Unschärfe einer Motion-Ebene (`.backdrop(r)` im Skript): Effekt-Kette für das Bild
/// UNTER der Ebene, Standardabweichung `sigma_px` in Pixeln einer Fläche der Höhe `height`. Über den
/// Höchstwert eines `fx.blur` hinaus mehrere Durchgänge (Varianzen addieren sich), statt die
/// Abtastung auszudünnen. EINE Rechnung für Vorschau und Export.
pub fn backdrop_effects(sigma_px: f64, height: f64) -> Vec<LayerEffect> {
    let Some(m) = crate::effects::manifest("fx.blur") else {
        return Vec::new();
    };
    let one = FX_BLUR_SIGMA * height;
    if sigma_px.is_nan() || sigma_px <= 0.0 || one <= 0.0 {
        return Vec::new();
    }
    let passes = ((sigma_px / one).powi(2).ceil() as usize).clamp(1, BACKDROP_PASSES);
    let radius = (sigma_px / (passes as f64).sqrt() / one).min(1.0);
    let effect = LayerEffect {
        instance: None,
        effect_id: "fx.blur".into(),
        uniforms: crate::effects::pack_uniforms(m, |name| {
            (name == "radius").then_some(crate::model::ParamValue::Number(radius))
        }),
        resource: None,
        snapshot: Snapshot::None,
    };
    vec![effect; passes]
}

/// Ist ein Tonclip stumm? Ja, wenn seine Spur stumm ist – oder wenn er im Videoclip eingebettet ist
/// und dessen Videospur stumm geschaltet wurde (der Nutzer sieht nur den Videoclip und schaltet
/// dort). Gilt gleich für Vorschau, Wiedergabe und Export.
pub fn audio_muted(seq: &Sequence, track: &Track, clip: &MediaClip) -> bool {
    if track.muted {
        return true;
    }
    let (true, Some(group)) = (clip.embedded, clip.base.link_group.as_deref()) else {
        return false;
    };
    seq.tracks
        .iter()
        .filter(|t| t.kind == TrackKind::Video)
        .any(|t| {
            t.muted
                && t.clips
                    .iter()
                    .any(|c| c.base().link_group.as_deref() == Some(group))
        })
}

pub fn resolve(project: &ProjectFile, sequence_id: &str, t: Flicks) -> Option<RenderGraph> {
    let seq = project.sequences.get(sequence_id)?;
    Some(resolve_sequence(project, seq, t))
}

fn resolve_sequence(project: &ProjectFile, seq: &Sequence, t: Flicks) -> RenderGraph {
    let managed = project.color_management;
    let mut layers = Vec::new();
    let mut adjustments = Vec::new();
    let mut transitions = Vec::new();
    let mut audio = Vec::new();
    // Spuren in Modellreihenfolge: Index 0 = unterste Ebene.
    for track in &seq.tracks {
        // Stumm wird je Clip geprüft (eingebetteter Ton folgt der Videospur), siehe `audio_muted`.
        let skip = track.kind == TrackKind::Video && track.hidden;
        if skip {
            continue;
        }
        // Übergang aktiv: beide Clips (mit Vor-/Nachlauf über die Schnittkante) + Übergang.
        if track.kind == TrackKind::Video
            && let Some(tr) = active_transition(project, seq, track, t, managed, layers.len())
        {
            layers.extend(tr.0);
            transitions.push(tr.1);
            continue;
        }
        let Some(clip) = active_clip(&track.clips, t) else {
            continue;
        };
        let mc = match clip {
            Clip::Media(mc) => mc,
            Clip::Generator(g) => {
                // Text: Ebene mit Text statt Quelle, Zeit = ab Clipanfang.
                if g.generator_id == crate::text::TEXT_GENERATOR
                    && g.base.enabled
                    && track.kind == TrackKind::Video
                {
                    layers.push(text_layer(seq, g, t - g.base.start, managed));
                    continue;
                }
                // Sticker: wie Text, Bild aus einer SVG-Datei.
                if g.generator_id == crate::sticker::STICKER_GENERATOR
                    && g.base.enabled
                    && track.kind == TrackKind::Video
                {
                    layers.push(sticker_layer(seq, g, t - g.base.start, managed));
                    continue;
                }
                // Motion Graphic: Skript zeichnet auf eine Fläche in Sequenzgröße.
                if g.generator_id == crate::motion::MOTION_GENERATOR
                    && g.base.enabled
                    && track.kind == TrackKind::Video
                {
                    layers.push(motion_layer(seq, g, t - g.base.start, managed));
                    continue;
                }
                // Anpassungsclip: Zeit der Effekte = ab Clipanfang (keine Quelle).
                if (g.generator_id == ADJUSTMENT_GENERATOR || g.generator_id == FX_GENERATOR)
                    && g.base.enabled
                    && track.kind == TrackKind::Video
                {
                    let local = t - g.base.start;
                    let effects = layer_effects(&g.base.effects, local, managed);
                    let opacity =
                        number(find(&g.base.effects, "core.opacity"), "opacity", local, 1.0);
                    if !effects.is_empty() && opacity > 0.0 {
                        adjustments.push(AdjustmentLayer {
                            below: layers.len(),
                            effects,
                            opacity: opacity.clamp(0.0, 1.0),
                            time: local,
                        });
                    }
                }
                continue;
            }
        };
        if !mc.base.enabled || (track.kind == TrackKind::Audio && audio_muted(seq, track, mc)) {
            continue;
        }
        let Some(asset) = project.media.get(&mc.media_id) else {
            continue;
        };
        let local = t - mc.base.start;
        let source_time = if asset.kind == MediaKind::Image {
            Flicks::ZERO
        } else {
            crate::timemap::clip_source_at(mc, local)
        };
        let speed = crate::timemap::clip_speed_at(mc, source_time);
        let effects = &mc.base.effects;
        let mut source_time = source_time;
        let blend = if asset.kind == MediaKind::Image {
            None
        } else {
            blend_for(mc, asset, &mut source_time, speed)
        };
        match mc.stream {
            StreamKind::Video => layers.push(video_layer(
                seq,
                mc,
                asset,
                local,
                source_time,
                blend,
                managed,
            )),
            StreamKind::Audio => audio.push(AudioSource {
                clip_id: mc.base.id.clone(),
                media_id: mc.media_id.clone(),
                source_time,
                speed,
                gain_db: number(find(effects, "core.volume"), "gainDb", source_time, 0.0),
            }),
        }
    }
    RenderGraph {
        width: seq.format.width,
        height: seq.format.height,
        background: seq.format.background,
        layers,
        adjustments,
        transitions,
        audio,
    }
}

/// Videoebene eines Medienclips zur Clip-Zeit `local` (Quellzeit schon berechnet).
fn video_layer(
    seq: &Sequence,
    mc: &MediaClip,
    asset: &MediaAsset,
    local: Flicks,
    source_time: Flicks,
    blend: Option<BlendNext>,
    managed: bool,
) -> VideoLayer {
    let (w, h) = asset
        .info
        .video
        .as_ref()
        .map_or((0.0, 0.0), |v| (f64::from(v.width), f64::from(v.height)));
    let rotation = asset.info.video.as_ref().map_or(0, |v| v.rotation);
    let fit = crate::geometry::fit_size(
        w,
        h,
        rotation,
        f64::from(seq.format.width),
        f64::from(seq.format.height),
    );
    build_layer(
        seq,
        &mc.base,
        LayerSource {
            media_id: &mc.media_id,
            kind: asset.kind,
            rotation,
            fit,
        },
        local,
        source_time,
        blend,
        managed,
    )
}

/// Ebene eines Text-Clips: Werte zur Clip-Zeit; die Größe der Ebene ergibt erst das Rastern –
/// für Animationen (Verschiebung in Ebenen-Anteilen) wird sie aus Zeichen und Zeilen geschätzt.
fn text_layer(
    seq: &Sequence,
    g: &crate::model::GeneratorClip,
    local: Flicks,
    managed: bool,
) -> VideoLayer {
    let spec = crate::text::text_spec(g, local, f64::from(seq.format.height));
    let lines = spec.text.lines().count().max(1) as f64;
    let longest = spec
        .text
        .lines()
        .map(|l| l.chars().count())
        .max()
        .unwrap_or(1) as f64;
    let fit = [
        (longest * spec.size * 0.55).max(1.0),
        (lines * spec.size * spec.line_height).max(1.0),
    ];
    let mut layer = build_layer(
        seq,
        &g.base,
        LayerSource {
            media_id: "",
            kind: MediaKind::Text,
            rotation: 0,
            fit,
        },
        local,
        local,
        None,
        managed,
    );
    layer.text = Some(spec);
    layer
}

fn sticker_layer(
    seq: &Sequence,
    g: &crate::model::GeneratorClip,
    local: Flicks,
    managed: bool,
) -> VideoLayer {
    let spec = crate::sticker::sticker_spec(g, local, f64::from(seq.format.height));
    let mut layer = build_layer(
        seq,
        &g.base,
        LayerSource {
            media_id: "",
            kind: MediaKind::Sticker,
            rotation: 0,
            fit: [spec.size.max(1.0), spec.size.max(1.0)],
        },
        local,
        local,
        None,
        managed,
    );
    layer.sticker = Some(spec);
    layer
}

/// Ebene eines Motion-Clips: Fläche in Sequenzgröße (das Skript zeichnet in Sequenz-Pixeln), darauf
/// wirken Transform, Deckkraft, Effekte und Animationen des Clips wie bei jeder Ebene.
fn motion_layer(
    seq: &Sequence,
    g: &crate::model::GeneratorClip,
    local: Flicks,
    managed: bool,
) -> VideoLayer {
    let mut layer = build_layer(
        seq,
        &g.base,
        LayerSource {
            media_id: "",
            kind: MediaKind::Motion,
            rotation: 0,
            fit: [f64::from(seq.format.width), f64::from(seq.format.height)],
        },
        local,
        local,
        None,
        managed,
    );
    layer.motion = Some(crate::motion::motion_spec(g, local));
    layer
}

/// Was eine Ebene über ihre Quelle wissen muss.
struct LayerSource<'a> {
    media_id: &'a str,
    kind: MediaKind,
    rotation: u16,
    /// Größe bei Skalierung 1 (Sequenz-Pixel), für Animationen.
    fit: [f64; 2],
}

/// Ebene aus Transform, Deckkraft, Effekten und Animationen eines Clips.
#[allow(clippy::too_many_arguments)]
fn build_layer(
    seq: &Sequence,
    base: &crate::model::ClipBase,
    source: LayerSource,
    local: Flicks,
    source_time: Flicks,
    blend: Option<BlendNext>,
    managed: bool,
) -> VideoLayer {
    let effects = &base.effects;
    let tf = find(effects, "core.transform");
    let opacity = number(find(effects, "core.opacity"), "opacity", source_time, 1.0);
    let mut layer = VideoLayer {
        clip_id: base.id.clone(),
        media_id: source.media_id.to_owned(),
        kind: source.kind,
        source_time,
        source_rotation: source.rotation,
        text: None,
        sticker: None,
        motion: None,
        transform: {
            let scale = number(tf, "scale", source_time, 1.0);
            let uniform = flag(tf, "uniformScale", source_time, true);
            Transform {
                position: vec2(tf, "position", source_time, [0.0, 0.0]),
                scale: [
                    scale,
                    if uniform {
                        scale
                    } else {
                        number(tf, "scaleY", source_time, 1.0)
                    },
                ],
                rotation: number(tf, "rotation", source_time, 0.0),
                flip: [
                    flag(tf, "flipX", source_time, false),
                    flag(tf, "flipY", source_time, false),
                ],
                crop: [
                    number(tf, "cropLeft", source_time, 0.0),
                    number(tf, "cropTop", source_time, 0.0),
                    number(tf, "cropRight", source_time, 0.0),
                    number(tf, "cropBottom", source_time, 0.0),
                ],
            }
        },
        opacity: opacity.clamp(0.0, 1.0),
        effects: layer_effects(effects, source_time, managed),
        blend,
        // Stil nur für Bildmaterial: Text, Sticker und Grafiken haben eigene Formen.
        style: matches!(source.kind, MediaKind::Video | MediaKind::Image)
            .then(|| {
                layer_style(
                    effects,
                    source_time,
                    f64::from(seq.format.height) / crate::text::REFERENCE_HEIGHT,
                )
            })
            .flatten(),
    };
    // Animationen (Ein/Aus/Kombi) in Clip-Zeit, obendrauf auf den Transform.
    let secs = |f: Flicks| f.0 as f64 / crate::time::FLICKS_PER_SECOND as f64;
    let poses = crate::animation::clip_poses(effects, secs(local), secs(base.duration));
    if !poses.is_empty() {
        let fit = source.fit;
        let t = &mut layer.transform;
        for pose in &poses {
            let size = [fit[0] * t.scale[0], fit[1] * t.scale[1]];
            crate::animation::apply(
                pose,
                &mut t.position,
                &mut t.scale,
                &mut t.rotation,
                &mut layer.opacity,
                size,
                f64::from(seq.format.height),
            );
        }
    }
    layer
}

/// Übergang zwischen zwei Clips einer Videospur, als Shader mit zwei Eingängen (gl-transitions).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct TransitionLayer {
    /// Index der abgehenden bzw. kommenden Ebene in `layers` (direkt hintereinander).
    pub from: usize,
    pub to: usize,
    /// Clips der beiden Ebenen (Renderer ordnen darüber zu, falls einer Ebene ein Bild fehlt).
    pub from_clip: String,
    pub to_clip: String,
    pub effect_id: String,
    /// Uniform-Puffer des Shaders als 32-bit-Wörter (Fortschritt, Seitenverhältnis, Parameter –
    /// Lage laut Manifest `uniformLayout`; Ganzzahlen als i32, Kommazahlen als f32-Bits).
    pub uniforms: Vec<u32>,
    pub progress: f64,
}

/// Zeitfenster eines Übergangs auf der Sequenz (Start inklusive, Ende exklusive).
pub fn transition_window(
    cut: Flicks,
    duration: Flicks,
    alignment: TransitionAlignment,
) -> (Flicks, Flicks) {
    match alignment {
        TransitionAlignment::Center => {
            let half = Flicks(duration.0 / 2);
            (cut - half, cut - half + duration)
        }
        TransitionAlignment::Start => (cut, cut + duration),
        TransitionAlignment::End => (cut - duration, cut),
    }
}

/// Quellzeit eines Clips auch außerhalb seiner Länge (Vor-/Nachlauf eines Übergangs): bei festem
/// Tempo weitergerechnet, sonst das erste bzw. letzte Bild gehalten; nie außerhalb der Datei.
pub fn extended_source(mc: &MediaClip, asset: &MediaAsset, local: Flicks) -> Flicks {
    if asset.kind == MediaKind::Image {
        return Flicks::ZERO;
    }
    let d = mc.base.duration;
    let source = if local.0 >= 0 && local < d {
        crate::timemap::clip_source_at(mc, local)
    } else {
        match &mc.time_map {
            TimeMap::Constant { speed } if !mc.reversed => {
                mc.source_in + Flicks((local.0 as f64 * speed).round() as i64)
            }
            _ => {
                let edge = if local.0 < 0 {
                    Flicks::ZERO
                } else {
                    d - Flicks(1)
                };
                crate::timemap::clip_source_at(mc, edge)
            }
        }
    };
    let last = asset.info.duration - Flicks(1);
    Flicks(source.0.clamp(0, last.0.max(0)))
}

/// Aktiver Übergang einer Spur zur Zeit `t`: beide Ebenen + Übergangsebene. `base` = Anzahl der
/// Ebenen darunter (Indizes in `layers`).
fn active_transition(
    project: &ProjectFile,
    seq: &Sequence,
    track: &Track,
    t: Flicks,
    managed: bool,
    base: usize,
) -> Option<(Vec<VideoLayer>, TransitionLayer)> {
    let media = |id: &str| -> Option<&MediaClip> {
        track.clips.iter().find_map(|c| match c {
            Clip::Media(m) if m.base.id == id && m.base.enabled => Some(m),
            _ => None,
        })
    };
    for tr in &track.transitions {
        let (Some(a), Some(b)) = (media(&tr.from_clip_id), media(&tr.to_clip_id)) else {
            continue;
        };
        let cut = a.base.start + a.base.duration;
        if cut != b.base.start || tr.duration.0 <= 0 || !tr.effect.enabled {
            continue;
        }
        let (w0, w1) = transition_window(cut, tr.duration, tr.alignment);
        if t < w0 || t >= w1 {
            continue;
        }
        let m = crate::effects::manifest(&tr.effect.effect_id)?;
        let layout = m.uniform_layout.as_ref()?;
        let (asset_a, asset_b) = (
            project.media.get(&a.media_id)?,
            project.media.get(&b.media_id)?,
        );
        let layer = |mc: &MediaClip, asset: &MediaAsset| {
            let local = t - mc.base.start;
            video_layer(
                seq,
                mc,
                asset,
                local,
                extended_source(mc, asset, local),
                None,
                managed,
            )
        };
        let progress = (t - w0).0 as f64 / tr.duration.0 as f64;
        let local = t - w0;
        let ratio = f64::from(seq.format.width) / f64::from(seq.format.height.max(1));
        let uniforms = crate::effects::pack_transition(m, layout, progress, ratio, |name| {
            tr.effect.params.get(name).map(|p| evaluate(p, local))
        });
        return Some((
            vec![layer(a, asset_a), layer(b, asset_b)],
            TransitionLayer {
                from: base,
                to: base + 1,
                from_clip: a.base.id.clone(),
                to_clip: b.base.id.clone(),
                effect_id: tr.effect.effect_id.clone(),
                uniforms,
                progress,
            },
        ));
    }
    None
}

/// Clip, der `t` enthält (Start inklusive, Ende exklusive). Clips sind sortiert und überlappungsfrei.
fn active_clip(clips: &[Clip], t: Flicks) -> Option<&Clip> {
    let idx = clips.partition_point(|c| c.base().start <= t);
    let clip = clips.get(idx.checked_sub(1)?)?;
    (t < clip.base().start + clip.base().duration).then_some(clip)
}

fn find<'a>(effects: &'a [EffectInstance], id: &str) -> Option<&'a EffectInstance> {
    effects.iter().find(|e| e.effect_id == id && e.enabled)
}

fn number(effect: Option<&EffectInstance>, name: &str, t: Flicks, default: f64) -> f64 {
    match effect
        .and_then(|e| e.params.get(name))
        .map(|p| evaluate(p, t))
    {
        Some(ParamValue::Number(n)) => n,
        _ => default,
    }
}

fn flag(effect: Option<&EffectInstance>, name: &str, t: Flicks, default: bool) -> bool {
    match effect
        .and_then(|e| e.params.get(name))
        .map(|p| evaluate(p, t))
    {
        Some(ParamValue::Bool(b)) => b,
        _ => default,
    }
}

fn vec2(effect: Option<&EffectInstance>, name: &str, t: Flicks, default: [f64; 2]) -> [f64; 2] {
    match effect
        .and_then(|e| e.params.get(name))
        .map(|p| evaluate(p, t))
    {
        Some(ParamValue::Vec2(v)) => v,
        _ => default,
    }
}

/// Wert eines Parameters zum Zeitpunkt `t` (Quellzeit): statisch oder aus Keyframes interpoliert.
pub fn evaluate(param: &Param, t: Flicks) -> ParamValue {
    match param.keyframes.as_deref() {
        Some(kfs) if !kfs.is_empty() => evaluate_keyframes(kfs, t),
        _ => param.value.clone(),
    }
}

fn evaluate_keyframes(kfs: &[Keyframe<ParamValue>], t: Flicks) -> ParamValue {
    let next = kfs.partition_point(|k| k.t <= t);
    if next == 0 {
        return kfs[0].v.clone();
    }
    let a = &kfs[next - 1];
    let Some(b) = kfs.get(next) else {
        return a.v.clone();
    };
    let span = (b.t - a.t).0 as f64;
    let x = if span > 0.0 {
        (t - a.t).0 as f64 / span
    } else {
        1.0
    };
    let p = match a.interp {
        Interpolation::Hold => return a.v.clone(),
        Interpolation::Linear => x,
        Interpolation::Bezier => {
            let [x1, y1, x2, y2] = a.ease.unwrap_or([0.42, 0.0, 0.58, 1.0]);
            cubic_bezier(x1, y1, x2, y2, x)
        }
    };
    lerp(&a.v, &b.v, p)
}

fn lerp(a: &ParamValue, b: &ParamValue, p: f64) -> ParamValue {
    let mix = |x: f64, y: f64| x + (y - x) * p;
    match (a, b) {
        (ParamValue::Number(x), ParamValue::Number(y)) => ParamValue::Number(mix(*x, *y)),
        (ParamValue::Vec2(x), ParamValue::Vec2(y)) => {
            ParamValue::Vec2([mix(x[0], y[0]), mix(x[1], y[1])])
        }
        (ParamValue::Color(x), ParamValue::Color(y)) => ParamValue::Color([
            mix(x[0], y[0]),
            mix(x[1], y[1]),
            mix(x[2], y[2]),
            mix(x[3], y[3]),
        ]),
        // Bool/Text und gemischte Typen lassen sich nicht interpolieren → halten.
        _ => a.clone(),
    }
}

/// CSS-artige `cubic-bezier(x1, y1, x2, y2)`: zu `x` (Zeitanteil) den Fortschritt `y` bestimmen.
pub fn cubic_bezier(x1: f64, y1: f64, x2: f64, y2: f64, x: f64) -> f64 {
    let x = x.clamp(0.0, 1.0);
    let bez = |a: f64, b: f64, s: f64| {
        let u = 1.0 - s;
        3.0 * u * u * s * a + 3.0 * u * s * s * b + s * s * s
    };
    let d_bez = |a: f64, b: f64, s: f64| {
        let u = 1.0 - s;
        3.0 * u * u * a + 6.0 * u * s * (b - a) + 3.0 * s * s * (1.0 - b)
    };
    // Newton-Iteration auf s mit x(s) = x, Bisektion als Rückfall (x(s) ist monoton für x1,x2 ∈ [0,1]).
    let mut s = x;
    for _ in 0..8 {
        let err = bez(x1, x2, s) - x;
        let d = d_bez(x1, x2, s);
        if err.abs() < 1e-7 || d.abs() < 1e-6 {
            break;
        }
        s = (s - err / d).clamp(0.0, 1.0);
    }
    if (bez(x1, x2, s) - x).abs() > 1e-5 {
        let (mut lo, mut hi) = (0.0, 1.0);
        for _ in 0..40 {
            s = (lo + hi) / 2.0;
            if bez(x1, x2, s) < x { lo = s } else { hi = s }
        }
    }
    bez(y1, y2, s)
}

#[cfg(test)]
mod tests {
    #[test]
    fn backdrop_blur_chains_passes_for_large_radii() {
        assert!(backdrop_effects(0.0, 1080.0).is_empty());
        let small = backdrop_effects(10.0, 1080.0);
        assert_eq!(small.len(), 1);
        assert!((f64::from(small[0].uniforms[0]) - 10.0 / (FX_BLUR_SIGMA * 1080.0)).abs() < 1e-4);
        // 30 px > Höchstwert (≈ 19,8 px) → 3 Durchgänge, zusammen wieder 30 px
        let big = backdrop_effects(30.0, 1080.0);
        assert_eq!(big.len(), 3);
        let per = f64::from(big[0].uniforms[0]) * FX_BLUR_SIGMA * 1080.0;
        assert!((per * 3f64.sqrt() - 30.0).abs() < 0.01, "{per}");
        // Grenze: höchstens 4 Durchgänge mit Radius 1
        let huge = backdrop_effects(500.0, 1080.0);
        assert_eq!(huge.len(), 4);
        assert_eq!(huge[0].uniforms[0], 1.0);
    }

    use super::*;
    use crate::model::ProjectFile;
    use crate::model::TimeMap;
    use crate::time::FrameRate;

    const EXAMPLE: &str = include_str!("../fixtures/example-project.json");

    fn project() -> ProjectFile {
        serde_json::from_str(EXAMPLE).unwrap()
    }

    #[test]
    fn clip_style_is_scaled_and_dropped_when_it_does_nothing() {
        let effects = |params: serde_json::Value| -> Vec<EffectInstance> {
            serde_json::from_value(serde_json::json!([
                { "id": "s", "effectId": "core.style", "effectVersion": 1, "enabled": true,
                  "params": params }
            ]))
            .unwrap()
        };
        // Standard (Schatten 0 %, Radius 0) → kein Stil
        assert_eq!(
            layer_style(&effects(serde_json::json!({})), Flicks::ZERO, 1.0),
            None
        );
        let s = layer_style(
            &effects(serde_json::json!({
                "radius": { "value": 30 },
                "shadowOpacity": { "value": 0.5 },
                "shadowColor": { "value": [0.2, 0.0, 0.0, 0.8] }
            })),
            Flicks::ZERO,
            2.0,
        )
        .unwrap();
        // Größen ×2 (Sequenz doppelt so hoch wie 1080), Schatten-Alpha = Farbe × Deckkraft
        assert_eq!(s.radius, 60.0);
        assert_eq!(s.shadow_blur, 80.0);
        assert_eq!(s.shadow_offset, [0.0, 40.0]);
        assert!((s.shadow_color[3] - 0.4).abs() < 1e-12);
        // Ausgeschaltet → kein Stil
        let mut off = effects(serde_json::json!({ "radius": { "value": 30 } }));
        off[0].enabled = false;
        assert_eq!(layer_style(&off, Flicks::ZERO, 1.0), None);
    }

    #[test]
    fn color_management_switch_controls_the_chain() {
        let effects: Vec<EffectInstance> = serde_json::from_value(serde_json::json!([
            { "id": "a", "effectId": "core.grade", "effectVersion": 1, "enabled": true,
              "params": { "exposure": { "value": 0.5 } } },
            { "id": "w", "effectId": "core.wheels", "effectVersion": 2, "enabled": true,
              "params": { "mode": { "value": "log" }, "intensity": { "value": 0.5 } } },
            { "id": "l", "effectId": "core.lut", "effectVersion": 2, "enabled": true,
              "params": { "lut": { "value": "abc" }, "stage": { "value": "input" } } },
            { "id": "c", "effectId": "core.colorspace", "effectVersion": 1, "enabled": true,
              "params": { "profile": { "value": "slog3-sgamut3cine" } } }
        ]))
        .unwrap();
        let ids = |v: &[LayerEffect]| v.iter().map(|e| e.effect_id.clone()).collect::<Vec<_>>();
        // aus: kein Eingangsfarbraum, LUT als Look am Ende, Farbräder primär (Modus-Wert 0)
        let off = layer_effects(&effects, Flicks::ZERO, false);
        assert_eq!(ids(&off), ["core.grade", "core.wheels", "core.lut"]);
        assert_eq!(off[1].uniforms[17], 0.0);
        // an: Eingangsfarbraum zuerst, LUT als Umrechnung direkt danach, Farbräder im Log-Modus
        let on = layer_effects(&effects, Flicks::ZERO, true);
        assert_eq!(
            ids(&on),
            ["core.colorspace", "core.lut", "core.grade", "core.wheels"]
        );
        assert_eq!(on[0].uniforms[0], 1.0); // Index von S-Log3 / S-Gamut3.Cine
        assert_eq!(on[3].uniforms[17], 1.0);
    }

    #[test]
    fn masks_become_one_effect_after_the_colour_chain() {
        let effects: Vec<EffectInstance> = serde_json::from_value(serde_json::json!([
            { "id": "m1", "effectId": "core.mask", "effectVersion": 1, "enabled": true,
              "params": { "shape": { "value": "circle" } } },
            { "id": "a", "effectId": "core.grade", "effectVersion": 1, "enabled": true,
              "params": { "exposure": { "value": 0.5 } } },
            { "id": "off", "effectId": "core.mask", "effectVersion": 1, "enabled": false,
              "params": {} },
            { "id": "m2", "effectId": "core.mask", "effectVersion": 1, "enabled": true,
              "params": { "shape": { "value": "split" }, "mode": { "value": "intersect" },
                "rotation": { "value": 0,
                  "keyframes": [{ "t": 0, "v": 0, "interp": "linear" },
                                { "t": 705600000, "v": 90, "interp": "linear" }] } } }
        ]))
        .unwrap();
        let half = Flicks(352_800_000);
        let out = layer_effects(&effects, half, false);
        let ids: Vec<&str> = out.iter().map(|e| e.effect_id.as_str()).collect();
        assert_eq!(ids, ["core.grade", "core.mask"]);
        let u = &out[1].uniforms;
        // zwei aktive Masken in Anlege-Reihenfolge, Werte zur Zeit t ausgewertet
        assert_eq!(u[0], 2.0);
        let second = 4 + crate::effects::MASK_STRIDE;
        assert_eq!((u[4], u[second], u[second + 1]), (2.0, 0.0, 2.0));
        assert_eq!(u[second + 5], 45.0);
        // Standardwerte sind KEINE neutrale Maske: eine angelegte Maske wirkt immer
        let plain = layer_effects(&effects[..1], Flicks::ZERO, false);
        assert_eq!(plain.len(), 1);
    }

    #[test]
    fn color_masks_limit_the_correction_but_not_the_conversion() {
        let effects: Vec<EffectInstance> = serde_json::from_value(serde_json::json!([
            { "id": "k", "effectId": "core.mask", "effectVersion": 2, "enabled": true,
              "params": { "shape": { "value": "circle" }, "target": { "value": "color" } } },
            { "id": "a", "effectId": "core.grade", "effectVersion": 1, "enabled": true,
              "params": { "exposure": { "value": 0.5 } } },
            { "id": "h", "effectId": "core.hsl", "effectVersion": 1, "enabled": true,
              "params": { "redSat": { "value": -1.0 } } },
            { "id": "c", "effectId": "core.colorspace", "effectVersion": 1, "enabled": true,
              "params": { "profile": { "value": "slog3-sgamut3cine" } } },
            { "id": "m", "effectId": "core.mask", "effectVersion": 2, "enabled": true,
              "params": { "shape": { "value": "rect" } } }
        ]))
        .unwrap();
        let out = layer_effects(&effects, Flicks::ZERO, true);
        let ids: Vec<(&str, Snapshot)> = out
            .iter()
            .map(|e| (e.effect_id.as_str(), e.snapshot))
            .collect();
        // Eingangsfarbraum bleibt außerhalb; gemerkt wird vor der ersten Korrektur, zurückgemischt
        // nach der letzten; die Clip-Maske schneidet ganz am Ende aus.
        assert_eq!(
            ids,
            [
                ("core.colorspace", Snapshot::None),
                ("core.grade", Snapshot::Save),
                ("core.hsl", Snapshot::None),
                ("core.mask", Snapshot::Use),
                ("core.mask", Snapshot::None),
            ]
        );
        assert_eq!((out[3].uniforms[0], out[3].uniforms[1]), (1.0, 1.0));
        assert_eq!((out[4].uniforms[0], out[4].uniforms[1]), (1.0, 0.0));
        // ohne Korrektur: die Farbmaske hat nichts zu begrenzen
        let only = layer_effects(&effects[..1], Flicks::ZERO, true);
        assert!(only.is_empty());
    }

    /// Zwei Videoclips hintereinander auf der Hauptspur (A: Quelle 0–2 s, B: Quelle 5–7 s) mit
    /// einer Überblendung von 1 s mittig auf dem Schnitt.
    fn transition_project() -> (ProjectFile, String) {
        let mut p = project();
        let sid = p.root_sequence_id.clone();
        let seq = p.sequences.get_mut(&sid).unwrap();
        let track = &mut seq.tracks[0];
        let Clip::Media(first) = track.clips[0].clone() else {
            panic!("Medienclip erwartet")
        };
        let mut a = first.clone();
        a.base.id = "A".into();
        a.base.start = Flicks::ZERO;
        a.base.duration = Flicks::from_seconds(2);
        a.source_in = Flicks::ZERO;
        a.base.link_group = None;
        a.time_map = TimeMap::Constant { speed: 1.0 };
        let mut b = a.clone();
        b.base.id = "B".into();
        b.base.start = Flicks::from_seconds(2);
        b.source_in = Flicks::from_seconds(5);
        for (i, e) in b.base.effects.iter_mut().enumerate() {
            e.id = format!("b{i}");
        }
        track.clips = vec![Clip::Media(a), Clip::Media(b)];
        track.transitions = vec![serde_json::from_value(serde_json::json!({
            "id": "tr", "fromClipId": "A", "toClipId": "B", "duration": 705600000,
            "alignment": "center",
            "effect": { "id": "trfx", "effectId": "gl.fade", "effectVersion": 1, "enabled": true, "params": {} }
        }))
        .unwrap()];
        // nur die Hauptspur (Audiospuren des Beispiels stören hier nicht, aber leeren)
        seq.tracks.truncate(1);
        (p, sid)
    }

    #[test]
    fn transitions_show_both_clips_with_handles_around_the_cut() {
        let (p, sid) = transition_project();
        let sec = Flicks::from_seconds(1);
        let half = Flicks(sec.0 / 2);
        // vor dem Fenster: nur A
        let g = resolve(&p, &sid, sec).unwrap();
        assert_eq!((g.layers.len(), g.transitions.len()), (1, 0));
        // Fenster 1,5 … 2,5 s: A läuft über sein Ende weiter, B beginnt vor seinem Anfang
        let g = resolve(&p, &sid, Flicks::from_seconds(2) - Flicks(half.0 / 2)).unwrap();
        assert_eq!(g.transitions.len(), 1);
        let tr = &g.transitions[0];
        assert_eq!((tr.from, tr.to), (0, 1));
        assert!((tr.progress - 0.25).abs() < 1e-9);
        assert_eq!(f32::from_bits(tr.uniforms[0]), 0.25);
        let (a, b) = (&g.layers[0], &g.layers[1]);
        assert_eq!((a.clip_id.as_str(), b.clip_id.as_str()), ("A", "B"));
        assert_eq!(a.source_time, Flicks::from_seconds(2) - Flicks(half.0 / 2));
        assert_eq!(b.source_time, Flicks::from_seconds(5) - Flicks(half.0 / 2));
        // nach dem Schnitt im Fenster: A im Nachlauf (über sein Ende hinaus)
        let g = resolve(&p, &sid, Flicks::from_seconds(2) + Flicks(half.0 / 2)).unwrap();
        assert_eq!(
            g.layers[0].source_time,
            Flicks::from_seconds(2) + Flicks(half.0 / 2)
        );
        // nach dem Fenster: nur B
        let g = resolve(&p, &sid, Flicks::from_seconds(2) + half).unwrap();
        assert_eq!((g.layers.len(), g.transitions.len()), (1, 0));
        assert_eq!(g.layers[0].clip_id, "B");
    }

    #[test]
    fn handles_never_leave_the_source_file() {
        let (mut p, sid) = transition_project();
        // A beginnt schon bei Quelle 0 → B-Vorlauf ok, aber A als „B“ gedacht: Quelle < 0 wird 0
        let seq = p.sequences.get_mut(&sid).unwrap();
        if let Clip::Media(b) = &mut seq.tracks[0].clips[1] {
            b.source_in = Flicks::ZERO;
        }
        let sec = Flicks::from_seconds(1);
        let g = resolve(&p, &sid, Flicks::from_seconds(2) - Flicks(sec.0 / 4)).unwrap();
        assert_eq!(g.layers[1].source_time, Flicks::ZERO);
    }

    #[test]
    fn animations_move_and_fade_the_layer_in_clip_time() {
        let mut p = project();
        let sid = p.root_sequence_id.clone();
        let seq = p.sequences.values_mut().next().unwrap();
        let clip = seq.tracks[0]
            .clips
            .iter_mut()
            .find_map(|c| match c {
                Clip::Media(m) if m.stream == StreamKind::Video => Some(m),
                _ => None,
            })
            .unwrap();
        clip.base.effects.push(
            serde_json::from_value(serde_json::json!({
                "id": "anim", "effectId": "core.animation", "effectVersion": 1, "enabled": true,
                "params": { "in": { "value": "fadeInLeft" }, "inDuration": { "value": 1.0 } }
            }))
            .unwrap(),
        );
        let (start, id) = (clip.base.start, clip.base.id.clone());
        let at = |t: Flicks| {
            let g = resolve(&p, &sid, t).unwrap();
            g.layers.into_iter().find(|l| l.clip_id == id).unwrap()
        };
        let first = at(start);
        assert_eq!(first.opacity, 0.0);
        // eine Ebenenbreite nach links: bei „contain“ in 9:16 ist die Ebene so breit wie das Bild
        assert!(
            first.transform.position[0] < -100.0,
            "{:?}",
            first.transform
        );
        let later = at(start + Flicks::from_seconds(2));
        assert_eq!((later.opacity, later.transform.position), (1.0, [0.0, 0.0]));
    }

    #[test]
    fn frame_blend_picks_neighbouring_frames_in_slow_motion() {
        let mut p = project();
        let seq = p.sequences.values_mut().next().unwrap();
        let (clip_id, start, source_in, media_id) = seq.tracks[0]
            .clips
            .iter()
            .find_map(|c| match c {
                Clip::Media(m) if m.stream == StreamKind::Video => Some((
                    m.base.id.clone(),
                    m.base.start,
                    m.source_in,
                    m.media_id.clone(),
                )),
                _ => None,
            })
            .unwrap();
        for t in &mut seq.tracks {
            for c in &mut t.clips {
                if let Clip::Media(m) = c
                    && m.base.id == clip_id
                {
                    m.time_map = serde_json::from_value(serde_json::json!({
                        "kind": "curve", "frameBlend": "blend",
                        "points": [
                            { "id": "a", "x": 0.0, "speed": 0.25, "mode": "linear" },
                            { "id": "b", "x": 1.0, "speed": 0.25, "mode": "linear" }
                        ]
                    }))
                    .unwrap();
                }
            }
        }
        let rate = p.media[&media_id].info.video.as_ref().unwrap().frame_rate;
        let sid = p.root_sequence_id.clone();
        // 0,25×: Ausgabezeit 1,5 Quellbilder · 4 → Quelle 1,5 Bilder nach source_in
        let t = start + rate.frame_to_flicks(6);
        let g = resolve(&p, &sid, t).unwrap();
        let l = g.layers.iter().find(|l| l.clip_id == clip_id).unwrap();
        let blend = l.blend.as_ref().expect("Mischen bei Zeitlupe");
        assert_eq!(l.source_time, source_in + rate.frame_to_flicks(1));
        assert_eq!(blend.next_time, source_in + rate.frame_to_flicks(2));
        assert!((blend.weight - 0.5).abs() < 0.01, "{}", blend.weight);
        // genau auf einem Bild: kein Mischen
        let g = resolve(&p, &sid, start + rate.frame_to_flicks(8)).unwrap();
        let l = g.layers.iter().find(|l| l.clip_id == clip_id).unwrap();
        assert!(l.blend.is_none());
    }

    #[test]
    fn effect_clips_work_with_default_values() {
        let mut p = project();
        let seq = p.sequences.values_mut().next().unwrap();
        let start = seq.tracks[0].clips[0].base().start;
        let clip: crate::model::Clip = serde_json::from_value(serde_json::json!({
            "type": "generator", "id": "fx", "start": start.0, "duration": 705_600_000,
            "enabled": true, "markers": [], "generatorId": FX_GENERATOR, "params": {},
            "effects": [{ "id": "e_fx", "effectId": "fx.glitch", "effectVersion": 1, "enabled": true,
                "params": {} }]
        }))
        .unwrap();
        let mut track = seq.tracks[0].clone();
        track.id = "v_fx".into();
        track.clips = vec![clip];
        seq.tracks.push(track);
        let sid = seq.id.clone();
        let g = resolve(&p, &sid, start + Flicks(352_800_000)).unwrap();
        assert_eq!(g.adjustments.len(), 1);
        assert_eq!(g.adjustments[0].effects[0].effect_id, "fx.glitch");
        assert_eq!(g.adjustments[0].time, Flicks(352_800_000));
    }

    #[test]
    fn adjustment_clips_apply_to_the_layers_below() {
        let mut p = project();
        let seq = p.sequences.values_mut().next().unwrap();
        let start = seq.tracks[0].clips[0].base().start;
        let duration = seq.tracks[0].clips[0].base().duration;
        let clip: crate::model::Clip = serde_json::from_value(serde_json::json!({
            "type": "generator", "id": "adj", "start": start.0, "duration": duration.0,
            "enabled": true, "markers": [], "generatorId": ADJUSTMENT_GENERATOR, "params": {},
            "effects": [{ "id": "e_adj", "effectId": "core.grade", "effectVersion": 1, "enabled": true,
                "params": { "exposure": { "value": 0.5 } } }]
        }))
        .unwrap();
        let mut track = seq.tracks[0].clone();
        track.id = "v_adj".into();
        track.clips = vec![clip];
        seq.tracks.push(track);
        let sid = seq.id.clone();
        let g = resolve(&p, &sid, start + Flicks(1)).unwrap();
        assert_eq!(g.adjustments.len(), 1);
        assert_eq!(g.adjustments[0].below, g.layers.len());
        assert_eq!(g.adjustments[0].effects[0].effect_id, "core.grade");
        assert_eq!(g.adjustments[0].opacity, 1.0);
    }

    #[test]
    fn picks_active_clips_and_source_time() {
        let p = project();
        // Clip c_01: Start 0, 5 s lang, sourceIn 2 s → bei t=1 s Quelle 3 s
        let g = resolve(&p, "s_main", Flicks::from_seconds(1)).unwrap();
        assert_eq!((g.width, g.height), (1080, 1920));
        assert_eq!(g.layers.len(), 1);
        assert_eq!(g.layers[0].clip_id, "c_01");
        assert_eq!(g.layers[0].source_time, Flicks::from_seconds(3));
        assert_eq!(g.layers[0].source_rotation, 90);
        assert_eq!(g.layers[0].opacity, 1.0);
        assert_eq!(g.audio.len(), 1);
        assert_eq!(g.audio[0].source_time, Flicks::from_seconds(3));
    }

    #[test]
    fn clip_end_is_exclusive_and_gaps_are_empty() {
        let p = project();
        let last_frame = Flicks::from_seconds(5) - FrameRate::FPS_30.frame_duration();
        assert_eq!(resolve(&p, "s_main", last_frame).unwrap().layers.len(), 1);
        let end = resolve(&p, "s_main", Flicks::from_seconds(5)).unwrap();
        assert!(end.layers.is_empty() && end.audio.is_empty());
    }

    #[test]
    fn hidden_and_muted_tracks_and_disabled_clips_are_skipped() {
        let mut p = project();
        let seq = p.sequences.get_mut("s_main").unwrap();
        seq.tracks[0].hidden = true;
        seq.tracks[1].muted = true;
        let g = resolve(&p, "s_main", Flicks::from_seconds(1)).unwrap();
        assert!(g.layers.is_empty() && g.audio.is_empty());
    }

    #[test]
    fn muting_the_video_track_mutes_its_embedded_audio_only() {
        let mut p = project();
        let seq = p.sequences.get_mut("s_main").unwrap();
        seq.tracks[0].muted = true; // Videospur
        let g = resolve(&p, "s_main", Flicks::from_seconds(1)).unwrap();
        assert_eq!(g.layers.len(), 1, "Bild bleibt sichtbar");
        assert!(g.audio.is_empty(), "eingebetteter Ton ist stumm");
        // Extrahierter (nicht eingebetteter) Ton hängt nicht an der Videospur.
        let seq = p.sequences.get_mut("s_main").unwrap();
        if let Clip::Media(m) = &mut seq.tracks[1].clips[0] {
            m.embedded = false;
        }
        let g = resolve(&p, "s_main", Flicks::from_seconds(1)).unwrap();
        assert_eq!(g.audio.len(), 1);
    }

    #[test]
    fn speed_scales_source_time() {
        let mut p = project();
        if let Clip::Media(m) = &mut p.sequences.get_mut("s_main").unwrap().tracks[0].clips[0] {
            m.time_map = TimeMap::Constant { speed: 2.0 };
        }
        let g = resolve(&p, "s_main", Flicks::from_seconds(1)).unwrap();
        assert_eq!(g.layers[0].source_time, Flicks::from_seconds(4)); // 2 s + 1 s × 2
    }

    fn kf(t: i64, v: f64, interp: Interpolation) -> Keyframe<ParamValue> {
        Keyframe {
            t: Flicks::from_seconds(t),
            v: ParamValue::Number(v),
            interp,
            ease: None,
        }
    }

    #[test]
    fn keyframes_hold_linear_and_clamp() {
        let param = Param {
            value: ParamValue::Number(99.0),
            keyframes: Some(vec![
                kf(2, 0.0, Interpolation::Linear),
                kf(4, 1.0, Interpolation::Hold),
                kf(6, 0.0, Interpolation::Linear),
            ]),
        };
        let at = |s: f64| evaluate(&param, Flicks((s * 705_600_000.0) as i64));
        assert_eq!(at(0.0), ParamValue::Number(0.0)); // vor dem ersten Keyframe
        assert_eq!(at(3.0), ParamValue::Number(0.5));
        assert_eq!(at(5.0), ParamValue::Number(1.0)); // Hold
        assert_eq!(at(10.0), ParamValue::Number(0.0)); // nach dem letzten
    }

    #[test]
    fn bezier_easing_matches_css() {
        // linear als Bezier
        assert!((cubic_bezier(0.0, 0.0, 1.0, 1.0, 0.3) - 0.3).abs() < 1e-6);
        // CSS ease-in-out ist symmetrisch: f(0.5) = 0.5, f(0.25) + f(0.75) = 1
        let f = |x| cubic_bezier(0.42, 0.0, 0.58, 1.0, x);
        assert!((f(0.5) - 0.5).abs() < 1e-6);
        assert!((f(0.25) + f(0.75) - 1.0).abs() < 1e-6);
        assert!(f(0.1) < 0.1); // langsamer Start
        // Bekannter Wert: CSS „ease“ (0.25,0.1,0.25,1) bei 0.5 ≈ 0.8024
        assert!((cubic_bezier(0.25, 0.1, 0.25, 1.0, 0.5) - 0.8024).abs() < 1e-3);
    }

    #[test]
    fn animated_opacity_is_evaluated_in_source_time() {
        let mut p = project();
        if let Clip::Media(m) = &mut p.sequences.get_mut("s_main").unwrap().tracks[0].clips[0] {
            let op = m.base.effects[1].params.get_mut("opacity").unwrap();
            // Quellzeit 2 s → 0, 4 s → 1 (Clip beginnt bei Quelle 2 s)
            op.keyframes = Some(vec![
                kf(2, 0.0, Interpolation::Linear),
                kf(4, 1.0, Interpolation::Linear),
            ]);
        }
        let g = resolve(&p, "s_main", Flicks::from_seconds(1)).unwrap(); // Quelle 3 s
        assert!((g.layers[0].opacity - 0.5).abs() < 1e-9);
    }
}
