//! Motion Graphics (docs/PLAN-ki-schnitt.md, K4): Vektor-Szenen, die Skripte für jede Zeit bauen,
//! und EIN CPU-Renderer dafür – als WASM in der Vorschau, nativ im Export (Regel 7).

pub mod path;
pub mod render;
pub mod scene;

pub use render::{MotionImage, Renderer};
pub use scene::Scene;
