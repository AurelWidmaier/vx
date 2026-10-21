//! Export: Projekt → MP4. Bilder kommen aus ffmpeg-Decodern (pro Clip, im Sequenz-Takt),
//! werden auf der GPU mit derselben Geometrie wie die Vorschau zusammengesetzt, Ton wird in Rust
//! gemischt, ffmpeg kodiert. Der Export verwendet immer die Originale, nie Proxys.

pub mod cover;
pub mod decode;
pub mod export;
pub mod renderer;
pub mod text;

pub use export::{
    ExportError, Quality, Resources, export_project, export_project_with, with_mp4_extension,
    write_wav,
};
