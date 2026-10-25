//! Motion Graphics (docs/PLAN-ki-schnitt.md, K4): Vektor-Szenen, die Skripte für jede Zeit bauen,
//! und EIN CPU-Renderer dafür – als WASM in der Vorschau, nativ im Export (Regel 7).

pub mod ease;
pub mod path;
pub mod render;
pub mod scene;
pub mod script;

pub use render::{MotionImage, Renderer};
pub use scene::Scene;
pub use script::{MotionScript, ParamDecl, ParamKind, ScriptError, SoundCue};
