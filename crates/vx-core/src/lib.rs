//! Gemeinsamer Kern von VX. Wird nativ (Export) und als WASM (Vorschau) gebaut,
//! deshalb hier kein IO, keine Threads, keine Plattform-APIs.

pub mod animation;
pub mod audio;
pub mod curves;
pub mod effects;
pub mod geometry;
pub mod grade;
pub mod input_transform;
pub mod lut;
pub mod mask_path;
pub mod migrate;
pub mod model;
pub mod motion;
pub mod resolve;
pub mod sfx;
pub mod sticker;
pub mod text;
pub mod time;
pub mod timemap;
pub mod validate;

/// Schema-Version des Projektformats. Erhöhen nur zusammen mit Migration + Test.
pub const PROJECT_SCHEMA_VERSION: u32 = 11;
