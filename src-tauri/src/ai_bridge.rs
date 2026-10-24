//! Lokale MCP-Schnittstelle („Claude verbinden“, docs/PLAN-ki-schnitt.md).
//!
//! Claude Code / Claude Desktop sprechen per HTTP (MCP „Streamable HTTP“, nur JSON-Antworten) mit
//! der laufenden App. Die Werkzeuge selbst leben im Frontend (`src/ai/`): Es meldet ihre Liste
//! (`ai_set_tools`), jeder Aufruf geht als Event `ai-call` dorthin und kommt über `ai_reply` zurück.
//! So ändern auch Claudes Aufträge das Projekt nur über `dispatch` (Regel 2) und bleiben rückgängig
//! zu machen.
//!
//! Sicherheit: nur 127.0.0.1, zufälliger Token (App-Konfiguration `ai-bridge.json`), Anfragen mit
//! `Origin`-Kopf werden abgewiesen (Webseiten im Browser dürfen die Brücke nie erreichen), standardmäßig aus.

use crate::project_io::{self, ProjectIoError};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::io::Read;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, mpsc};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};

pub const DEFAULT_PORT: u16 = 47_800;
/// Lange Werkzeuge (Import mit Analyse, später Transkript) dürfen dauern; danach gilt der Aufruf als verloren.
const CALL_TIMEOUT: Duration = Duration::from_secs(600);
const MAX_BODY: u64 = 16 * 1024 * 1024;
/// Neueste Protokollversion, die wir kennen; ältere Clients bekommen ihre eigene zurück.
const PROTOCOL_VERSION: &str = "2025-06-18";
const SERVER_INSTRUCTIONS: &str = "VX Studio is a video editor running on the user's computer. \
These tools edit the project that is open in the app, live, through the same commands as the user \
(each tool call is one undo step; pass the same `group` to merge calls into one step). Times are in \
seconds and snap to the sequence frame grid. Before your first edit in a conversation, read \
vx_editing_guide (workflow, craft rules and the user's personal style). Then look at the material \
(vx_analyze_media, vx_media_frames, vx_transcribe) before cutting, and check the result with vx_render_frames.";

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BridgeConfig {
    pub enabled: bool,
    pub port: u16,
    pub token: String,
}

/// Zustand für das Frontend (Dialog „Claude verbinden“).
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct BridgeStatus {
    pub enabled: bool,
    pub running: bool,
    pub port: u16,
    pub token: String,
    pub url: String,
    pub error: Option<String>,
}

struct Running {
    server: Arc<tiny_http::Server>,
}

#[derive(Default)]
struct Shared {
    tools: Mutex<Value>,
    pending: Mutex<HashMap<u64, mpsc::Sender<Value>>>,
    next_id: AtomicU64,
    server: Mutex<Option<Running>>,
    last_error: Mutex<Option<String>>,
}

#[derive(Default, Clone)]
pub struct Bridge(Arc<Shared>);

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    // Ein Panic in einem Anfrage-Thread darf die Brücke nicht dauerhaft sperren.
    m.lock().unwrap_or_else(|e| e.into_inner())
}

fn config_file(app: &AppHandle) -> Result<PathBuf, ProjectIoError> {
    Ok(app
        .path()
        .app_config_dir()
        .map_err(std::io::Error::other)?
        .join("ai-bridge.json"))
}

fn new_token() -> Result<String, ProjectIoError> {
    let mut bytes = [0u8; 24];
    getrandom::fill(&mut bytes).map_err(|e| std::io::Error::other(e.to_string()))?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

/// Liest die Konfiguration; fehlt sie (oder ist kaputt), entsteht eine neue mit frischem Token.
fn load_config(app: &AppHandle) -> Result<BridgeConfig, ProjectIoError> {
    let path = config_file(app)?;
    if let Some(text) = project_io::read_config_file(&path)?
        && let Ok(cfg) = serde_json::from_str::<BridgeConfig>(&text)
        && !cfg.token.is_empty()
    {
        return Ok(cfg);
    }
    let cfg = BridgeConfig {
        enabled: false,
        port: DEFAULT_PORT,
        token: new_token()?,
    };
    save_config(app, &cfg)?;
    Ok(cfg)
}

fn save_config(app: &AppHandle, cfg: &BridgeConfig) -> Result<(), ProjectIoError> {
    project_io::write_config_file(&config_file(app)?, &serde_json::to_string_pretty(cfg)?)
}

impl Bridge {
    fn status(&self, cfg: &BridgeConfig) -> BridgeStatus {
        BridgeStatus {
            enabled: cfg.enabled,
            running: lock(&self.0.server).is_some(),
            port: cfg.port,
            token: cfg.token.clone(),
            url: format!("http://127.0.0.1:{}/mcp", cfg.port),
            error: lock(&self.0.last_error).clone(),
        }
    }

    fn stop(&self) {
        if let Some(running) = lock(&self.0.server).take() {
            running.server.unblock();
        }
    }

    fn start(&self, app: &AppHandle, cfg: &BridgeConfig) {
        self.stop();
        match tiny_http::Server::http(("127.0.0.1", cfg.port)) {
            Ok(server) => {
                let server = Arc::new(server);
                *lock(&self.0.server) = Some(Running {
                    server: server.clone(),
                });
                *lock(&self.0.last_error) = None;
                let bridge = self.clone();
                let app = app.clone();
                let token = cfg.token.clone();
                std::thread::spawn(move || {
                    for request in server.incoming_requests() {
                        // Ein Werkzeug kann lange laufen – jede Anfrage im eigenen Thread.
                        let bridge = bridge.clone();
                        let app = app.clone();
                        let token = token.clone();
                        std::thread::spawn(move || bridge.serve(&app, &token, request));
                    }
                });
            }
            Err(e) => {
                *lock(&self.0.last_error) = Some(format!("Port {} belegt: {e}", cfg.port));
            }
        }
    }

    fn serve(&self, app: &AppHandle, token: &str, mut request: tiny_http::Request) {
        let header = |name: &str| {
            request
                .headers()
                .iter()
                .find(|h| h.field.as_str().as_str().eq_ignore_ascii_case(name))
                .map(|h| h.value.as_str().to_string())
        };
        let path = request.url().split('?').next().unwrap_or("").to_string();
        let origin = header("Origin");
        let auth = header("Authorization");
        let reply = |status: u16, body: Option<Value>| {
            let mut response = match &body {
                Some(v) => tiny_http::Response::from_string(v.to_string()),
                None => tiny_http::Response::from_string(String::new()),
            }
            .with_status_code(status);
            if body.is_some()
                && let Ok(h) = tiny_http::Header::from_bytes("Content-Type", "application/json")
            {
                response.add_header(h);
            }
            response
        };

        let check = check_request(
            &path,
            request.method(),
            origin.as_deref(),
            auth.as_deref(),
            token,
        );
        if let Err(status) = check {
            let _ = request.respond(reply(status, None));
            return;
        }
        let mut body = String::new();
        if request
            .as_reader()
            .take(MAX_BODY)
            .read_to_string(&mut body)
            .is_err()
        {
            let _ = request.respond(reply(400, None));
            return;
        }
        let response = match serde_json::from_str::<Value>(&body) {
            Err(e) => Some(rpc_error(Value::Null, -32700, &format!("Parse error: {e}"))),
            Ok(Value::Array(batch)) => {
                let out: Vec<Value> = batch
                    .into_iter()
                    .filter_map(|m| self.handle(app, m))
                    .collect();
                (!out.is_empty()).then_some(Value::Array(out))
            }
            Ok(message) => self.handle(app, message),
        };
        let _ = match response {
            Some(v) => request.respond(reply(200, Some(v))),
            // Nur Benachrichtigungen/Antworten: „angenommen“ ohne Inhalt.
            None => request.respond(reply(202, None)),
        };
    }

    /// Eine JSON-RPC-Nachricht. `None` = Benachrichtigung (keine Antwort).
    fn handle(&self, app: &AppHandle, message: Value) -> Option<Value> {
        let id = message.get("id").cloned()?;
        let method = message.get("method").and_then(Value::as_str).unwrap_or("");
        let params = message.get("params").cloned().unwrap_or(Value::Null);
        let result = match method {
            "initialize" => {
                let version = params
                    .get("protocolVersion")
                    .and_then(Value::as_str)
                    .filter(|v| *v <= PROTOCOL_VERSION)
                    .unwrap_or(PROTOCOL_VERSION);
                json!({
                    "protocolVersion": version,
                    "capabilities": { "tools": { "listChanged": false } },
                    "serverInfo": { "name": "vx-studio", "version": env!("CARGO_PKG_VERSION") },
                    "instructions": SERVER_INSTRUCTIONS,
                })
            }
            "ping" => json!({}),
            "tools/list" => json!({ "tools": lock(&self.0.tools).clone() }),
            "tools/call" => self.call_tool(app, params),
            _ => {
                return Some(rpc_error(
                    id,
                    -32601,
                    &format!("Method not found: {method}"),
                ));
            }
        };
        Some(json!({ "jsonrpc": "2.0", "id": id, "result": result }))
    }

    fn call_tool(&self, app: &AppHandle, params: Value) -> Value {
        let call = self.0.next_id.fetch_add(1, Ordering::Relaxed) + 1;
        let (tx, rx) = mpsc::channel();
        lock(&self.0.pending).insert(call, tx);
        let payload = json!({
            "id": call,
            "name": params.get("name").cloned().unwrap_or(Value::Null),
            "arguments": params.get("arguments").cloned().unwrap_or(json!({})),
        });
        let result = match app.emit("ai-call", payload) {
            Ok(()) => rx
                .recv_timeout(CALL_TIMEOUT)
                .unwrap_or_else(|_| tool_error("VX Studio did not answer (timeout).")),
            Err(e) => tool_error(&format!("VX Studio is not ready: {e}")),
        };
        lock(&self.0.pending).remove(&call);
        match crate::ai_media::image_dir(app) {
            Ok(dir) => inline_images(result, &dir),
            Err(_) => result,
        }
    }
}

/// Bilder kommen vom Frontend als `{type: "image", path}` (nur Pfade über IPC, Regel 9) und werden
/// hier für MCP eingebettet. Nur Dateien aus dem KI-Bildordner – nie beliebige Pfade.
fn inline_images(mut result: Value, dir: &std::path::Path) -> Value {
    use base64::Engine;
    let Some(items) = result.get_mut("content").and_then(Value::as_array_mut) else {
        return result;
    };
    let root = dir.canonicalize().ok();
    for item in items.iter_mut() {
        if item.get("type").and_then(Value::as_str) != Some("image") {
            continue;
        }
        let Some(path) = item.get("path").and_then(Value::as_str) else {
            continue;
        };
        let file = std::path::Path::new(path).canonicalize().ok();
        let inside = matches!((&file, &root), (Some(f), Some(r)) if f.starts_with(r));
        *item = match file.filter(|_| inside).map(std::fs::read) {
            Some(Ok(bytes)) => json!({
                "type": "image",
                "data": base64::engine::general_purpose::STANDARD.encode(bytes),
                "mimeType": "image/jpeg",
            }),
            _ => json!({ "type": "text", "text": "(image unavailable)" }),
        };
    }
    result
}

/// Prüft Pfad, Methode, Herkunft und Token. `Err` = HTTP-Status der Ablehnung.
fn check_request(
    path: &str,
    method: &tiny_http::Method,
    origin: Option<&str>,
    auth: Option<&str>,
    token: &str,
) -> Result<(), u16> {
    if path != "/mcp" {
        return Err(404);
    }
    // Browser schicken bei Anfragen aus Webseiten immer `Origin` – MCP-Clients nicht.
    if origin.is_some() {
        return Err(403);
    }
    let expected = format!("Bearer {token}");
    if !auth.is_some_and(|a| constant_time_eq(a.as_bytes(), expected.as_bytes())) {
        return Err(401);
    }
    if *method != tiny_http::Method::Post {
        // Kein Server-Push (SSE): GET/DELETE gibt es nicht.
        return Err(405);
    }
    Ok(())
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

fn rpc_error(id: Value, code: i64, message: &str) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } })
}

fn tool_error(text: &str) -> Value {
    json!({ "content": [{ "type": "text", "text": text }], "isError": true })
}

/// Beim Start: war die Brücke eingeschaltet, sofort wieder starten.
pub fn init(app: &AppHandle) {
    let bridge = Bridge::default();
    app.manage(bridge.clone());
    if let Ok(cfg) = load_config(app)
        && cfg.enabled
    {
        bridge.start(app, &cfg);
    }
}

#[tauri::command]
pub async fn ai_bridge_status(
    app: AppHandle,
    bridge: State<'_, Bridge>,
) -> Result<BridgeStatus, ProjectIoError> {
    Ok(bridge.status(&load_config(&app)?))
}

#[tauri::command]
pub async fn ai_bridge_set_enabled(
    app: AppHandle,
    bridge: State<'_, Bridge>,
    enabled: bool,
) -> Result<BridgeStatus, ProjectIoError> {
    let mut cfg = load_config(&app)?;
    cfg.enabled = enabled;
    save_config(&app, &cfg)?;
    if enabled {
        bridge.start(&app, &cfg);
    } else {
        bridge.stop();
        *lock(&bridge.0.last_error) = None;
    }
    Ok(bridge.status(&cfg))
}

/// Neuer Token: alte Verbindungen (z. B. weitergegebene Zeile) funktionieren danach nicht mehr.
#[tauri::command]
pub async fn ai_bridge_new_token(
    app: AppHandle,
    bridge: State<'_, Bridge>,
) -> Result<BridgeStatus, ProjectIoError> {
    let mut cfg = load_config(&app)?;
    cfg.token = new_token()?;
    save_config(&app, &cfg)?;
    if cfg.enabled {
        bridge.start(&app, &cfg);
    }
    Ok(bridge.status(&cfg))
}

/// Werkzeugliste aus dem Frontend (Name, Beschreibung, JSON-Schema).
#[tauri::command]
pub fn ai_set_tools(bridge: State<'_, Bridge>, tools: Value) {
    *lock(&bridge.0.tools) = tools;
}

/// Ergebnis eines Werkzeugs (MCP `CallToolResult`) zu Aufruf `id`.
#[tauri::command]
pub fn ai_reply(bridge: State<'_, Bridge>, id: u64, result: Value) {
    if let Some(tx) = lock(&bridge.0.pending).remove(&id) {
        let _ = tx.send(result);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tiny_http::Method;

    #[test]
    fn rejects_wrong_path_origin_token_and_method() {
        let ok = Some("Bearer abc");
        assert_eq!(
            check_request("/x", &Method::Post, None, ok, "abc"),
            Err(404)
        );
        assert_eq!(
            check_request("/mcp", &Method::Post, Some("http://evil"), ok, "abc"),
            Err(403)
        );
        assert_eq!(
            check_request("/mcp", &Method::Post, None, None, "abc"),
            Err(401)
        );
        assert_eq!(
            check_request("/mcp", &Method::Post, None, Some("Bearer abd"), "abc"),
            Err(401)
        );
        assert_eq!(
            check_request("/mcp", &Method::Get, None, ok, "abc"),
            Err(405)
        );
        assert_eq!(
            check_request("/mcp", &Method::Post, None, ok, "abc"),
            Ok(())
        );
    }

    #[test]
    fn token_is_random_hex() {
        let a = new_token().unwrap();
        let b = new_token().unwrap();
        assert_eq!(a.len(), 48);
        assert!(a.chars().all(|c| c.is_ascii_hexdigit()));
        assert_ne!(a, b);
    }

    #[test]
    fn inlines_only_images_from_the_ai_folder() {
        let tmp = tempfile::tempdir().unwrap();
        let ai = tmp.path().join("ai");
        std::fs::create_dir_all(&ai).unwrap();
        std::fs::write(ai.join("a.jpg"), [1u8, 2, 3]).unwrap();
        std::fs::write(tmp.path().join("secret.txt"), "x").unwrap();
        let result = json!({ "content": [
            { "type": "text", "text": "t=1" },
            { "type": "image", "path": ai.join("a.jpg") },
            { "type": "image", "path": ai.join("../secret.txt") },
        ]});
        let out = inline_images(result, &ai);
        assert_eq!(out["content"][0]["text"], "t=1");
        assert_eq!(out["content"][1]["data"], "AQID");
        assert_eq!(out["content"][1]["mimeType"], "image/jpeg");
        assert_eq!(out["content"][2]["type"], "text");
    }

    #[test]
    fn rpc_error_shape() {
        let e = rpc_error(json!(7), -32601, "nope");
        assert_eq!(e["id"], 7);
        assert_eq!(e["error"]["code"], -32601);
    }
}
