/// Liefert die Schema-Version aus vx-core. Dient vorerst als Nachweis, dass Frontend,
/// Tauri-Hülle und Kern-Crate zusammen gebaut werden.
#[tauri::command]
fn core_info() -> u32 {
    vx_core::PROJECT_SCHEMA_VERSION
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![core_info])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
