//! Protokoll `vxmedia://` für die Vorschau: liefert Byte-Bereiche von Mediendateien
//! (HTTP-Range-Requests), damit der Player große Dateien stückweise lesen kann.
//!
//! Sicherheit: Es werden nur Dateien ausgeliefert, die das Frontend vorher als Projektmedien
//! freigegeben hat (`allow_media_paths`). Keine Videobilder über IPC – nur über dieses Protokoll.
//! URL-Form (Windows/WebView2): `http://vxmedia.localhost/<percent-kodierter absoluter Pfad>`.

use std::collections::HashSet;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::http::{Request, Response, StatusCode, header};

/// Größter Bereich pro Antwort; offene Bereiche („bytes=N-“) werden darauf begrenzt.
pub const MAX_CHUNK: u64 = 8 * 1024 * 1024;

#[derive(Default)]
pub struct AllowedMedia(pub Mutex<HashSet<String>>);

/// Windows-Pfade vergleichen wir unabhängig von Groß-/Kleinschreibung und Trennzeichen.
pub fn normalize(path: &str) -> String {
    path.replace('\\', "/").to_lowercase()
}

#[tauri::command]
pub fn allow_media_paths(state: tauri::State<'_, AllowedMedia>, paths: Vec<String>) {
    let mut allowed = state.0.lock().unwrap_or_else(|e| e.into_inner());
    *allowed = paths.iter().map(|p| normalize(p)).collect();
}

/// "bytes=100-199" → (100, 199) inklusive; offene/fehlende Enden werden auf MAX_CHUNK begrenzt.
pub fn parse_range(header: Option<&str>, size: u64) -> Option<(u64, u64)> {
    if size == 0 {
        return None;
    }
    let spec = match header {
        None => "0-",
        Some(h) => h.trim().strip_prefix("bytes=")?,
    };
    // Mehrere Bereiche unterstützen wir nicht; der Player fragt immer einen an.
    let (start, end) = spec.split(',').next()?.split_once('-')?;
    let (start, end) = match (start.trim(), end.trim()) {
        ("", suffix) => {
            let n: u64 = suffix.parse().ok()?;
            (size.saturating_sub(n), size - 1)
        }
        (s, "") => {
            let s: u64 = s.parse().ok()?;
            (s, (s + MAX_CHUNK - 1).min(size - 1))
        }
        (s, e) => (s.parse().ok()?, e.parse::<u64>().ok()?.min(size - 1)),
    };
    (start <= end && start < size && end - start < MAX_CHUNK).then_some((start, end))
}

/// Pfad aus der URL: alles nach dem ersten „/“, percent-dekodiert.
pub fn path_from_uri(path_and_query: &str) -> Option<String> {
    let raw = path_and_query.split('?').next()?.strip_prefix('/')?;
    percent_decode(raw)
}

fn percent_decode(s: &str) -> Option<String> {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = std::str::from_utf8(bytes.get(i + 1..i + 3)?).ok()?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

fn read_range(path: &Path, start: u64, end: u64) -> std::io::Result<Vec<u8>> {
    let mut file = File::open(path)?;
    file.seek(SeekFrom::Start(start))?;
    let mut buf = vec![0; (end - start + 1) as usize];
    file.read_exact(&mut buf)?;
    Ok(buf)
}

fn respond(status: StatusCode, body: Vec<u8>) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        // Das Frontend läuft auf einem anderen Origin (Dev: localhost:1420).
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(header::ACCESS_CONTROL_ALLOW_HEADERS, "Range")
        .header(
            header::ACCESS_CONTROL_EXPOSE_HEADERS,
            "Content-Range, Content-Length, Accept-Ranges",
        )
        .body(body)
        .unwrap_or_default()
}

/// Bearbeitet eine Anfrage vollständig (blockierendes Datei-IO → außerhalb des UI-Threads aufrufen).
pub fn handle(request: &Request<Vec<u8>>, allowed: &HashSet<String>) -> Response<Vec<u8>> {
    if request.method() == "OPTIONS" {
        return respond(StatusCode::NO_CONTENT, Vec::new());
    }
    let uri = request.uri();
    let Some(path) = uri.path_and_query().and_then(|p| path_from_uri(p.as_str())) else {
        return respond(StatusCode::BAD_REQUEST, Vec::new());
    };
    if !allowed.contains(&normalize(&path)) {
        return respond(StatusCode::FORBIDDEN, Vec::new());
    }
    let path = PathBuf::from(path);
    let Ok(size) = std::fs::metadata(&path).map(|m| m.len()) else {
        return respond(StatusCode::NOT_FOUND, Vec::new());
    };
    let range = request
        .headers()
        .get(header::RANGE)
        .and_then(|h| h.to_str().ok());
    let Some((start, end)) = parse_range(range, size) else {
        let mut r = respond(StatusCode::RANGE_NOT_SATISFIABLE, Vec::new());
        if let Ok(v) = format!("bytes */{size}").parse() {
            r.headers_mut().insert(header::CONTENT_RANGE, v);
        }
        return r;
    };
    match read_range(&path, start, end) {
        Ok(body) => {
            let mut r = respond(StatusCode::PARTIAL_CONTENT, body);
            let h = r.headers_mut();
            for (name, value) in [
                (header::CONTENT_RANGE, format!("bytes {start}-{end}/{size}")),
                (header::ACCEPT_RANGES, "bytes".to_owned()),
                (header::CONTENT_TYPE, "application/octet-stream".to_owned()),
            ] {
                if let Ok(v) = value.parse() {
                    h.insert(name, v);
                }
            }
            r
        }
        Err(_) => respond(StatusCode::INTERNAL_SERVER_ERROR, Vec::new()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ranges() {
        assert_eq!(parse_range(Some("bytes=0-99"), 1000), Some((0, 99)));
        assert_eq!(parse_range(Some("bytes=900-"), 1000), Some((900, 999)));
        assert_eq!(parse_range(Some("bytes=-100"), 1000), Some((900, 999)));
        assert_eq!(parse_range(Some("bytes=990-2000"), 1000), Some((990, 999)));
        assert_eq!(parse_range(None, 10), Some((0, 9)));
        assert_eq!(
            parse_range(Some("bytes=0-"), 3 * MAX_CHUNK),
            Some((0, MAX_CHUNK - 1))
        );
        assert_eq!(parse_range(Some("bytes=1000-"), 1000), None);
        assert_eq!(parse_range(Some("bytes=5-1"), 1000), None);
        assert_eq!(parse_range(Some("items=0-1"), 1000), None);
        assert_eq!(parse_range(Some("bytes=0-99"), 0), None);
    }

    #[test]
    fn paths() {
        assert_eq!(
            path_from_uri("/C%3A%2FVideos%2Fmein%20clip.mp4").as_deref(),
            Some("C:/Videos/mein clip.mp4")
        );
        assert_eq!(
            path_from_uri("/C%3A%5Cx%C3%A4.mov?t=1").as_deref(),
            Some("C:\\xä.mov")
        );
        assert_eq!(path_from_uri("/%zz"), None);
        assert_eq!(normalize("C:\\Videos\\A.MP4"), "c:/videos/a.mp4");
    }

    fn request(path: &str, range: Option<&str>) -> Request<Vec<u8>> {
        let mut b = Request::builder().uri(format!("http://vxmedia.localhost/{path}"));
        if let Some(r) = range {
            b = b.header(header::RANGE, r);
        }
        b.body(Vec::new()).unwrap()
    }

    #[test]
    fn serves_only_allowed_files_in_ranges() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("a.bin");
        std::fs::write(&file, (0u8..100).collect::<Vec<_>>()).unwrap();
        let p = file.to_string_lossy().replace('\\', "/");
        let encoded: String = p.bytes().map(|b| format!("%{b:02X}")).collect();

        let none = HashSet::new();
        assert_eq!(
            handle(&request(&encoded, Some("bytes=0-9")), &none).status(),
            StatusCode::FORBIDDEN
        );

        let allowed: HashSet<String> = [normalize(&p)].into();
        let r = handle(&request(&encoded, Some("bytes=10-19")), &allowed);
        assert_eq!(r.status(), StatusCode::PARTIAL_CONTENT);
        assert_eq!(r.body(), &(10u8..20).collect::<Vec<_>>());
        assert_eq!(r.headers()[header::CONTENT_RANGE], "bytes 10-19/100");

        let r = handle(&request(&encoded, Some("bytes=200-")), &allowed);
        assert_eq!(r.status(), StatusCode::RANGE_NOT_SATISFIABLE);
    }
}
