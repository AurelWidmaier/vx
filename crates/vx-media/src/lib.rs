//! Medienzugriff von VX über FFmpeg/FFprobe als eigene Prozesse (Sidecar).
//! Kein Linken gegen libav: robust, lizenzrechtlich getrennt, Abbruch = Prozess beenden.

pub mod probe;
pub mod tools;

pub use probe::{ProbeError, ProbeResult, probe};
