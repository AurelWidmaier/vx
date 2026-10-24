//! Medienzugriff von VX über FFmpeg/FFprobe als eigene Prozesse (Sidecar).
//! Kein Linken gegen libav: robust, lizenzrechtlich getrennt, Abbruch = Prozess beenden.

pub mod analysis;
pub mod audio;
pub mod filmstrip;
pub mod fingerprint;
pub mod loudness;
pub mod probe;
pub mod proxy;
pub mod thumbnail;
pub mod tools;
pub mod waveform;
pub mod whisper;

pub use fingerprint::fingerprint;
pub use probe::{ProbeError, ProbeResult, probe};

use serde::Serialize;
use std::path::Path;
use vx_core::model::{Fingerprint, MediaInfo, MediaKind};

/// Alles, was der Import über eine Datei wissen muss (ohne die ID, die vergibt das Frontend).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InspectedMedia {
    pub name: String,
    pub kind: MediaKind,
    pub info: MediaInfo,
    pub fingerprint: Fingerprint,
}

pub fn inspect(path: &Path) -> Result<InspectedMedia, ProbeError> {
    let ProbeResult { kind, info } = probe(path)?;
    let fingerprint = fingerprint(path).map_err(|e| ProbeError::Invalid(e.to_string()))?;
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    Ok(InspectedMedia {
        name,
        kind,
        info,
        fingerprint,
    })
}
