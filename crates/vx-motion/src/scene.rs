//! Vektor-Szene eines Bildes: ein Baum aus Gruppen, Formen und Texten. Skripte bauen sie für jede
//! Zeit neu (K4b); der Renderer (`render.rs`) zeichnet sie. Koordinaten in Sequenz-Pixeln, Ursprung
//! oben links, y nach unten, Winkel in Grad im Uhrzeigersinn. Farben `[r, g, b, a]` 0…1, gerades
//! Alpha, codiert wie Bilder (sRGB) – genau wie Text und Sticker.

use serde::{Deserialize, Serialize};

pub type Color = [f32; 4];

/// Affine Abbildung `[a, b, c, d, e, f]`: x' = a·x + c·y + e, y' = b·x + d·y + f.
pub type Matrix = [f32; 6];
pub const IDENTITY: Matrix = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0];

/// `outer` nach `inner`: erst `inner`, dann `outer` (wie Verschachtelung von Gruppen).
pub fn concat(outer: Matrix, inner: Matrix) -> Matrix {
    let [a, b, c, d, e, f] = outer;
    let [a2, b2, c2, d2, e2, f2] = inner;
    [
        a * a2 + c * b2,
        b * a2 + d * b2,
        a * c2 + c * d2,
        b * c2 + d * d2,
        a * e2 + c * f2 + e,
        b * e2 + d * f2 + f,
    ]
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Scene {
    pub width: u32,
    pub height: u32,
    pub nodes: Vec<Node>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Blend {
    #[default]
    Normal,
    Multiply,
    Screen,
    Overlay,
    Darken,
    Lighten,
    ColorDodge,
    ColorBurn,
    HardLight,
    SoftLight,
    Difference,
    Exclusion,
    /// Additiv (Licht, Glühen).
    Add,
}

/// Effekte auf einen Knoten (in dieser Reihenfolge; Schatten/Glühen liegen darunter).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Effect {
    /// Weichzeichnen, Stärke wie CSS `blur()` (Standardabweichung in Pixeln).
    Blur { radius: f32 },
    /// Weicher farbiger Schein um die Form; `strength` 0…3.
    Glow {
        radius: f32,
        color: Color,
        strength: f32,
    },
    /// Schlagschatten.
    Shadow {
        dx: f32,
        dy: f32,
        blur: f32,
        color: Color,
    },
}

impl Effect {
    /// Größen im Maßstab `s` (verkleinertes Rendern der Vorschau).
    pub fn scaled(&self, s: f32) -> Effect {
        match *self {
            Effect::Blur { radius } => Effect::Blur { radius: radius * s },
            Effect::Glow {
                radius,
                color,
                strength,
            } => Effect::Glow {
                radius: radius * s,
                color,
                strength,
            },
            Effect::Shadow {
                dx,
                dy,
                blur,
                color,
            } => Effect::Shadow {
                dx: dx * s,
                dy: dy * s,
                blur: blur * s,
                color,
            },
        }
    }
}

/// Was alle Knoten haben.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Common {
    pub matrix: Matrix,
    pub opacity: f32,
    pub blend: Blend,
    pub effects: Vec<Effect>,
    /// Hintergrund-Unschärfe (Glas, wie CSS `backdrop-filter: blur()`): Standardabweichung in Pixeln,
    /// 0 = keine. Das Element meldet seine Deckung als Maske; weichgezeichnet wird das Bild UNTER der
    /// Motion-Ebene – das macht der GPU-Renderer (Vorschau und Export), nicht vx-motion.
    #[serde(default)]
    pub backdrop: f32,
}

impl Default for Common {
    fn default() -> Self {
        Common {
            matrix: IDENTITY,
            opacity: 1.0,
            blend: Blend::Normal,
            effects: Vec::new(),
            backdrop: 0.0,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Node {
    Group(Group),
    Shape(Shape),
    Text(TextNode),
}

impl Node {
    pub fn common(&self) -> &Common {
        match self {
            Node::Group(g) => &g.common,
            Node::Shape(s) => &s.common,
            Node::Text(t) => &t.common,
        }
    }

    pub fn common_mut(&mut self) -> &mut Common {
        match self {
            Node::Group(g) => &mut g.common,
            Node::Shape(s) => &mut s.common,
            Node::Text(t) => &mut t.common,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MaskMode {
    /// Sichtbar, wo die Maske deckt.
    #[default]
    Alpha,
    /// Sichtbar, wo die Maske NICHT deckt.
    Invert,
    /// Helligkeit der Maske.
    Luma,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Group {
    pub common: Common,
    pub children: Vec<Node>,
    /// Maske im Koordinatensystem der Gruppe.
    pub mask: Option<Box<Node>>,
    pub mask_mode: MaskMode,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase")]
pub enum PathOp {
    Move {
        x: f32,
        y: f32,
    },
    Line {
        x: f32,
        y: f32,
    },
    Quad {
        x1: f32,
        y1: f32,
        x: f32,
        y: f32,
    },
    Cubic {
        x1: f32,
        y1: f32,
        x2: f32,
        y2: f32,
        x: f32,
        y: f32,
    },
    Close,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Paint {
    Solid {
        color: Color,
    },
    /// Verlauf von `from` nach `to` (lokale Koordinaten), Stopps `(Lage 0…1, Farbe)`.
    Linear {
        from: [f32; 2],
        to: [f32; 2],
        stops: Vec<(f32, Color)>,
    },
    Radial {
        center: [f32; 2],
        radius: f32,
        stops: Vec<(f32, Color)>,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Cap {
    Butt,
    #[default]
    Round,
    Square,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Join {
    Miter,
    #[default]
    Round,
    Bevel,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Stroke {
    pub paint: Paint,
    pub width: f32,
    pub cap: Cap,
    pub join: Join,
    /// Strich-Lücke-Längen (leer = durchgezogen).
    pub dash: Vec<f32>,
    pub dash_offset: f32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Shape {
    pub common: Common,
    pub path: Vec<PathOp>,
    pub fill: Option<Paint>,
    pub stroke: Option<Stroke>,
    /// Nur dieses Stück der Pfadlänge zeichnen (0…1) – „Strich wächst“.
    pub trim: Option<[f32; 2]>,
    /// Löcher nach gerade/ungerade statt nonzero (z. B. Ringe aus zwei Kreisen).
    pub even_odd: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TextNode {
    pub common: Common,
    pub text: String,
    pub font: String,
    /// Schriftgröße in Pixeln der Ausgabe.
    pub size: f32,
    pub weight: u16,
    pub italic: bool,
    pub color: Color,
    /// "left" | "center" | "right" (mehrzeilig).
    pub align: String,
    pub line_height: f32,
    pub letter_spacing: f32,
    pub stroke_width: f32,
    pub stroke_color: Color,
    /// Nur so viele Zeichen zeigen (Schreibmaschine).
    pub visible_chars: Option<u32>,
    /// Bezugspunkt im Textbild (0…1): (0.5, 0.5) = Mitte liegt am Ursprung des Knotens.
    pub anchor: [f32; 2],
}

impl Default for TextNode {
    fn default() -> Self {
        TextNode {
            common: Common::default(),
            text: String::new(),
            font: vx_text::DEFAULT_FONT.into(),
            size: 64.0,
            weight: 700,
            italic: false,
            color: [1.0, 1.0, 1.0, 1.0],
            align: "center".into(),
            line_height: 1.2,
            letter_spacing: 0.0,
            stroke_width: 0.0,
            stroke_color: [0.0, 0.0, 0.0, 1.0],
            visible_chars: None,
            anchor: [0.5, 0.5],
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn concat_applies_inner_first() {
        // Erst um 10 verschieben, dann ×2 skalieren → Punkt 0 landet bei 20.
        let scale = [2.0, 0.0, 0.0, 2.0, 0.0, 0.0];
        let translate = [1.0, 0.0, 0.0, 1.0, 10.0, 0.0];
        let m = concat(scale, translate);
        assert_eq!(m, [2.0, 0.0, 0.0, 2.0, 20.0, 0.0]);
    }
}
