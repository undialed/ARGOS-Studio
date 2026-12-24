mod mujoco;
mod serial;
use tauri::Manager;

#[tauri::command]
fn save_text(path: String, contents: String) -> Result<(), String> {
    std::fs::write(&path, contents).map_err(|e| e.to_string())
}

#[tauri::command]
fn read_text(path: String) -> Result<String, String> {
    std::fs::read_to_string(&path).map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(serial::Serial::default())
        .manage(mujoco::Viewer::default())
        .setup(|_app| {
            #[cfg(target_os = "macos")]
            serial::monitor(_app.handle().clone());
            Ok(())
        })
        .on_window_event(|window, event| {
            if matches!(
                event,
                tauri::WindowEvent::CloseRequested { .. } | tauri::WindowEvent::Destroyed
            ) {
                window.state::<serial::Serial>().shutdown()
            }
        })
        .invoke_handler(tauri::generate_handler![
            save_text,
            read_text,
            mujoco::mujoco_open,
            mujoco::mujoco_status,
            serial::ports,
            serial::serial_open,
            serial::serial_close,
            serial::serial_seen,
            serial::serial_write,
            serial::serial_stop
        ])
        .build(tauri::generate_context!())
        .expect("error while running tauri application")
        .run(|app, event| {
            if matches!(
                event,
                tauri::RunEvent::ExitRequested { .. } | tauri::RunEvent::Exit
            ) {
                app.state::<serial::Serial>().shutdown()
            }
        });
}
