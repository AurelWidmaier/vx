//! Gemeinsamer Kern von VX. Wird nativ (Export) und als WASM (Vorschau) gebaut,
//! deshalb hier kein IO, keine Threads, keine Plattform-APIs.

/// Schema-Version des Projektformats. Erhöhen nur zusammen mit Migration + Test.
pub const PROJECT_SCHEMA_VERSION: u32 = 1;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn schema_version_starts_at_one() {
        assert_eq!(PROJECT_SCHEMA_VERSION, 1);
    }
}
