//! Bindet alle Effekt-Manifeste `effects/<id>/manifest.json` ein (ein neuer Ordner = ein neuer
//! Effekt, ohne Codeänderung). Erzeugt `OUT_DIR/effects.rs` mit `BUILTIN_MANIFESTS`.

use std::fmt::Write as _;
use std::path::PathBuf;
use std::{env, fs};

fn main() {
    let root = PathBuf::from(env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("..")
        .join("effects");
    println!("cargo:rerun-if-changed={}", root.display());
    let mut entries: Vec<(String, PathBuf)> = Vec::new();
    if let Ok(dirs) = fs::read_dir(&root) {
        for dir in dirs.flatten() {
            let manifest = dir.path().join("manifest.json");
            if manifest.is_file() {
                println!("cargo:rerun-if-changed={}", manifest.display());
                entries.push((dir.file_name().to_string_lossy().into_owned(), manifest));
            }
        }
    }
    entries.sort();
    let mut code = String::from(
        "/// (Ordnername, Manifest-JSON) aller eingebauten Effekte, sortiert.\n\
         pub const BUILTIN_MANIFESTS: &[(&str, &str)] = &[\n",
    );
    for (name, path) in &entries {
        let path = path.canonicalize().unwrap_or_else(|_| path.clone());
        writeln!(
            code,
            "    ({name:?}, include_str!({:?})),",
            path.display().to_string()
        )
        .expect("String schreiben");
    }
    code.push_str("];\n");
    let out = PathBuf::from(env::var("OUT_DIR").expect("OUT_DIR")).join("effects.rs");
    fs::write(out, code).expect("effects.rs schreiben");
}
