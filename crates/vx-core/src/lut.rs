//! LUTs im `.cube`-Format (Adobe/Resolve): 1D (`LUT_1D_SIZE`) oder 3D (`LUT_3D_SIZE`), optional
//! `DOMAIN_MIN`/`DOMAIN_MAX`. EIN Parser für Export, Vorschau (über Tauri) und Golden-Test (WASM).
//! Daten in Datei-Reihenfolge: 3D mit Rot am schnellsten, dann Grün, dann Blau.

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LutKind {
    OneD,
    ThreeD,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Lut {
    pub kind: LutKind,
    /// Kantenlänge (3D: size³ Einträge, 1D: size Einträge).
    pub size: usize,
    pub domain_min: [f32; 3],
    pub domain_max: [f32; 3],
    pub data: Vec<[f32; 3]>,
}

#[derive(Debug, thiserror::Error, PartialEq)]
pub enum LutError {
    #[error("Keine Größe gefunden (LUT_3D_SIZE oder LUT_1D_SIZE fehlt)")]
    MissingSize,
    #[error("Ungültige Größe {0} (2 … 256)")]
    BadSize(usize),
    #[error("Zeile {line}: {message}")]
    BadLine { line: usize, message: String },
    #[error("{found} Werte statt {expected}")]
    WrongCount { expected: usize, found: usize },
}

fn three(parts: &[&str], line: usize) -> Result<[f32; 3], LutError> {
    let bad = || LutError::BadLine {
        line,
        message: "drei Zahlen erwartet".into(),
    };
    if parts.len() != 3 {
        return Err(bad());
    }
    let mut out = [0.0; 3];
    for (o, p) in out.iter_mut().zip(parts) {
        *o = p.parse::<f32>().map_err(|_| bad())?;
    }
    Ok(out)
}

pub fn parse_cube(text: &str) -> Result<Lut, LutError> {
    let mut kind = None;
    let mut size = 0usize;
    let mut domain_min = [0.0f32; 3];
    let mut domain_max = [1.0f32; 3];
    let mut data = Vec::new();
    for (i, raw) in text.lines().enumerate() {
        let line = i + 1;
        let l = raw.split('#').next().unwrap_or("").trim();
        if l.is_empty() {
            continue;
        }
        let parts: Vec<&str> = l.split_whitespace().collect();
        let key = parts[0].to_ascii_uppercase();
        let size_of = |p: &[&str]| -> Result<usize, LutError> {
            p.get(1)
                .and_then(|v| v.parse::<usize>().ok())
                .ok_or(LutError::BadLine {
                    line,
                    message: "Größe erwartet".into(),
                })
        };
        match key.as_str() {
            "TITLE" | "LUT_IN_VIDEO_RANGE" | "LUT_OUT_VIDEO_RANGE" => {}
            "LUT_3D_SIZE" => {
                kind = Some(LutKind::ThreeD);
                size = size_of(&parts)?;
            }
            "LUT_1D_SIZE" => {
                kind = Some(LutKind::OneD);
                size = size_of(&parts)?;
            }
            "DOMAIN_MIN" => domain_min = three(&parts[1..], line)?,
            "DOMAIN_MAX" => domain_max = three(&parts[1..], line)?,
            // Unbekannte Schlüsselwörter (Herstellerzusätze) überspringen, Zahlen sind Daten.
            _ if key.starts_with(|c: char| c.is_ascii_alphabetic()) => {}
            _ => data.push(three(&parts, line)?),
        }
    }
    let kind = kind.ok_or(LutError::MissingSize)?;
    if !(2..=256).contains(&size) {
        return Err(LutError::BadSize(size));
    }
    let expected = match kind {
        LutKind::OneD => size,
        LutKind::ThreeD => size * size * size,
    };
    if data.len() != expected {
        return Err(LutError::WrongCount {
            expected,
            found: data.len(),
        });
    }
    Ok(Lut {
        kind,
        size,
        domain_min,
        domain_max,
        data,
    })
}

impl Lut {
    /// Binärform für Vorschau/WASM (alles f32, little endian): Art (1/3), Größe, Domain min (3),
    /// Domain max (3), dann die Einträge (je 3 Werte).
    pub fn to_floats(&self) -> Vec<f32> {
        let mut out = Vec::with_capacity(8 + self.data.len() * 3);
        out.push(match self.kind {
            LutKind::OneD => 1.0,
            LutKind::ThreeD => 3.0,
        });
        out.push(self.size as f32);
        out.extend(self.domain_min);
        out.extend(self.domain_max);
        for d in &self.data {
            out.extend(d);
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_3d_with_title_comments_and_domain() {
        let mut text = String::from(
            "TITLE \"Test\"\n# Kommentar\nLUT_3D_SIZE 2\nDOMAIN_MIN 0 0 0\nDOMAIN_MAX 1 1 1\n",
        );
        for b in 0..2 {
            for g in 0..2 {
                for r in 0..2 {
                    text.push_str(&format!("{r} {g} {b}\n"));
                }
            }
        }
        let lut = parse_cube(&text).unwrap();
        assert_eq!(
            (lut.kind, lut.size, lut.data.len()),
            (LutKind::ThreeD, 2, 8)
        );
        assert_eq!(lut.data[1], [1.0, 0.0, 0.0]); // Rot läuft am schnellsten
        assert_eq!(lut.to_floats().len(), 8 + 24);
    }

    #[test]
    fn parses_1d_and_rejects_broken_files() {
        let lut = parse_cube("LUT_1D_SIZE 3\n0 0 0\n0.5 0.5 0.5\n1 1 1\n").unwrap();
        assert_eq!((lut.kind, lut.size), (LutKind::OneD, 3));
        assert_eq!(parse_cube("0 0 0\n"), Err(LutError::MissingSize));
        assert_eq!(
            parse_cube("LUT_3D_SIZE 2\n0 0 0\n"),
            Err(LutError::WrongCount {
                expected: 8,
                found: 1
            })
        );
        assert!(matches!(
            parse_cube("LUT_1D_SIZE 2\n0 0\n1 1 1\n"),
            Err(LutError::BadLine { line: 2, .. })
        ));
    }
}
