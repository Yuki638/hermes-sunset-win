#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod freellmapi;
mod net_stream;
mod storage;
mod tools;
mod win32_cua;

use base64::Engine as _;
use net_stream::StreamRegistry;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::io::Read;
use std::path::PathBuf;
use tauri::ipc::Channel;
use tauri::{Emitter, Manager, State, WindowEvent};

// --- Window controls ---
#[tauri::command]
fn window_minimize(window: tauri::WebviewWindow) {
    let _ = window.minimize();
}

#[tauri::command]
fn window_maximize_toggle(window: tauri::WebviewWindow) -> bool {
    let is_max = window.is_maximized().unwrap_or(false);
    if is_max {
        let _ = window.unmaximize();
        false
    } else {
        let _ = window.maximize();
        true
    }
}

#[tauri::command]
fn window_close(window: tauri::WebviewWindow) {
    let _ = window.close();
}

#[tauri::command]
fn window_is_maximized(window: tauri::WebviewWindow) -> bool {
    window.is_maximized().unwrap_or(false)
}

#[tauri::command]
fn app_version(app: tauri::AppHandle) -> String {
    app.package_info().version.to_string()
}

// --- Native Rust HTTP & SSE Streaming ---
#[tauri::command]
async fn net_fetch(
    state: State<'_, StreamRegistry>,
    url: String,
    method: Option<String>,
    headers: Option<HashMap<String, String>>,
    body: Option<String>,
    timeout_ms: Option<u64>,
) -> Result<Value, String> {
    Ok(net_stream::fetch_http(
        &state.client,
        &url,
        method.as_deref().unwrap_or("GET"),
        headers.unwrap_or_default(),
        body,
        timeout_ms.unwrap_or(10000),
    )
    .await)
}

#[tauri::command]
async fn net_stream_chat(
    state: State<'_, StreamRegistry>,
    stream_id: String,
    url: String,
    headers: HashMap<String, String>,
    body: String,
    on_event: Channel<Value>,
) -> Result<Value, String> {
    Ok(net_stream::stream_chat(&state, stream_id, url, headers, body, on_event).await)
}

#[tauri::command]
fn net_stream_abort(state: State<'_, StreamRegistry>, stream_id: String) {
    state.abort(&stream_id);
}

// --- FreeLLMAPI ---
#[tauri::command]
async fn freellmapi_setup(
    state: State<'_, StreamRegistry>,
    window: tauri::WebviewWindow,
) -> Result<Value, String> {
    Ok(freellmapi::setup(&state.client, &window).await)
}

#[tauri::command]
async fn freellmapi_status(state: State<'_, StreamRegistry>) -> Result<Value, String> {
    Ok(freellmapi::get_status(&state.client).await)
}

#[tauri::command]
async fn freellmapi_dashboard(state: State<'_, StreamRegistry>) -> Result<(), String> {
    let st = freellmapi::get_status(&state.client).await;
    let url = st
        .get("dashboardUrl")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .unwrap_or_else(freellmapi::get_dashboard_url);
    let _ = win32_cua::open_path_or_url(&url);
    Ok(())
}

// --- Tools & Native Windows Computer Use ---
#[tauri::command]
fn tools_list() -> Value {
    tools::tool_definitions()
}

#[tauri::command]
async fn tools_execute(
    state: State<'_, StreamRegistry>,
    window: tauri::WebviewWindow,
    name: String,
    args: Option<Value>,
    work_dir: Option<String>,
) -> Result<Value, String> {
    let wd = work_dir.unwrap_or_else(|| {
        dirs::home_dir()
            .unwrap_or_else(|| PathBuf::from("."))
            .to_string_lossy()
            .to_string()
    });
    Ok(tools::execute_tool(
        &state.client,
        &window,
        &name,
        &args.unwrap_or_else(|| json!({})),
        &wd,
    )
    .await)
}

#[tauri::command]
async fn cua_doctor(work_dir: Option<String>) -> Value {
    let wd = work_dir.unwrap_or_else(|| {
        dirs::home_dir()
            .unwrap_or_else(|| PathBuf::from("."))
            .to_string_lossy()
            .to_string()
    });
    tools::run_doctor(&wd).await
}

#[tauri::command]
async fn cua_capture(window: tauri::WebviewWindow, hide_app: Option<bool>) -> Value {
    let hide = hide_app.unwrap_or(true);
    let was_vis = hide && window.is_visible().unwrap_or(false);
    if was_vis {
        let _ = window.hide();
        tokio::time::sleep(std::time::Duration::from_millis(90)).await;
    }
    let res = tokio::task::spawn_blocking(|| win32_cua::capture_screen(1280))
        .await
        .unwrap_or_else(|e| json!({ "ok": false, "error": e.to_string() }));
    if was_vis {
        let _ = window.show();
    }
    res
}

#[tauri::command]
async fn cua_windows() -> Value {
    tokio::task::spawn_blocking(win32_cua::list_windows)
        .await
        .unwrap_or_else(|e| json!({ "ok": false, "error": e.to_string(), "windows": [] }))
}

#[tauri::command]
fn cua_open_terminal(work_dir: Option<String>) -> Value {
    win32_cua::open_terminal(work_dir.as_deref().unwrap_or(""))
}

// --- Memory & Skills ---
#[tauri::command]
fn memory_list() -> Value {
    json!(storage::list_memories())
}

#[tauri::command]
fn memory_save(key: String, value: String) -> Value {
    storage::save_memory(&key, &value)
}

#[tauri::command]
fn memory_delete(key: String) -> Value {
    storage::delete_memory(&key)
}

#[tauri::command]
fn skills_list() -> Value {
    json!(storage::list_installed_skills())
}

#[tauri::command]
async fn skills_install(
    state: State<'_, StreamRegistry>,
    source: String,
    work_dir: Option<String>,
) -> Result<Value, String> {
    Ok(storage::install_skill(&state.client, &source, work_dir.as_deref().unwrap_or("")).await)
}

#[tauri::command]
async fn skills_pick_install(
    state: State<'_, StreamRegistry>,
    work_dir: Option<String>,
) -> Result<Value, String> {
    let picked = rfd::AsyncFileDialog::new()
        .set_title("Select SKILL.md File")
        .add_filter("Skill Markdown", &["md", "txt"])
        .pick_file()
        .await;
    let Some(file) = picked else {
        return Ok(json!({ "ok": false, "canceled": true }));
    };
    let path = file.path().to_string_lossy().to_string();
    Ok(storage::install_skill(&state.client, &path, work_dir.as_deref().unwrap_or("")).await)
}

#[tauri::command]
fn skills_toggle(id: String, enabled: bool) -> Value {
    storage::toggle_installed_skill(&id, enabled)
}

#[tauri::command]
fn skills_delete(id: String) -> Value {
    storage::delete_installed_skill(&id)
}

// --- File / Folder Pickers & Shell ---
#[tauri::command]
fn fs_default_workdir() -> String {
    dirs::home_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .to_string_lossy()
        .to_string()
}

#[tauri::command]
async fn fs_pick_folder(current_path: Option<String>) -> Option<String> {
    let mut dlg = rfd::AsyncFileDialog::new().set_title("Select Working Directory");
    if let Some(p) = current_path {
        let pb = PathBuf::from(&p);
        if pb.exists() {
            dlg = dlg.set_directory(pb);
        }
    }
    dlg.pick_folder()
        .await
        .map(|f| f.path().to_string_lossy().to_string())
}

fn image_mime(ext: &str) -> Option<&'static str> {
    match ext {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "webp" => Some("image/webp"),
        "gif" => Some("image/gif"),
        "bmp" => Some("image/bmp"),
        _ => None,
    }
}

#[tauri::command]
async fn fs_pick_attachments() -> Value {
    let picked = rfd::AsyncFileDialog::new()
        .set_title("Attach Documents or Pictures")
        .pick_files()
        .await;
    let Some(files) = picked else {
        return json!([]);
    };

    let mut out = Vec::new();
    for handle in files.into_iter().take(6) {
        let fp = handle.path().to_path_buf();
        let Ok(meta) = fs::metadata(&fp) else { continue };
        let size = meta.len();
        let name = fp
            .file_name()
            .map(|s| s.to_string_lossy().to_string())
            .unwrap_or_default();
        let ext = fp
            .extension()
            .map(|s| s.to_string_lossy().to_lowercase())
            .unwrap_or_default();

        if let Some(mime) = image_mime(&ext) {
            if let Ok(buf) = fs::read(&fp) {
                let b64 = base64::engine::general_purpose::STANDARD.encode(buf);
                out.push(json!({
                    "kind": "image",
                    "name": name,
                    "path": fp.to_string_lossy(),
                    "size": size,
                    "ext": if ext.is_empty() { "IMG".to_string() } else { ext.to_uppercase() },
                    "dataUrl": format!("data:{mime};base64,{b64}"),
                }));
            }
        } else if let Ok(mut f) = fs::File::open(&fp) {
            let max_read = (size as usize).min(36000);
            let mut buf = vec![0u8; max_read];
            let n = f.read(&mut buf).unwrap_or(0);
            buf.truncate(n);
            let is_binary = buf.contains(&0);
            out.push(json!({
                "kind": "file",
                "name": name,
                "path": fp.to_string_lossy(),
                "size": size,
                "ext": if ext.is_empty() { "FILE".to_string() } else { ext.to_uppercase() },
                "binary": is_binary,
                "truncated": size > max_read as u64,
                "textContent": if is_binary { String::new() } else { String::from_utf8_lossy(&buf).to_string() },
            }));
        }
    }
    json!(out)
}

#[tauri::command]
async fn fs_pick_images() -> Value {
    let picked = rfd::AsyncFileDialog::new()
        .set_title("Attach Image(s)")
        .add_filter("Images", &["png", "jpg", "jpeg", "webp", "gif", "bmp"])
        .pick_files()
        .await;
    let Some(files) = picked else {
        return json!([]);
    };
    let mut out = Vec::new();
    for handle in files.into_iter().take(4) {
        let fp = handle.path().to_path_buf();
        let ext = fp
            .extension()
            .map(|s| s.to_string_lossy().to_lowercase())
            .unwrap_or_default();
        let mime = image_mime(&ext).unwrap_or("image/png");
        if let Ok(buf) = fs::read(&fp) {
            let b64 = base64::engine::general_purpose::STANDARD.encode(buf);
            out.push(json!({
                "name": fp.file_name().map(|s| s.to_string_lossy().to_string()).unwrap_or_default(),
                "path": fp.to_string_lossy(),
                "dataUrl": format!("data:{mime};base64,{b64}"),
            }));
        }
    }
    json!(out)
}

#[tauri::command]
fn fs_open_path(target_path: String) {
    let _ = win32_cua::open_path_or_url(&target_path);
}

#[tauri::command]
fn fs_open_external(url: String) {
    if url.starts_with("http://") || url.starts_with("https://") {
        let _ = win32_cua::open_path_or_url(&url);
    }
}

// --- Persistent Sessions & Legacy Settings Import ---
#[tauri::command]
fn store_load_sessions() -> Option<Value> {
    storage::load_sessions()
}

#[tauri::command]
fn store_save_sessions(sessions: Value) -> bool {
    storage::save_sessions(&sessions)
}

#[tauri::command]
fn store_import_legacy_settings() -> Option<Value> {
    storage::import_legacy_electron_settings()
}

#[cfg(windows)]
fn has_webview2_runtime() -> bool {
    use windows_sys::Win32::System::Registry::{
        RegCloseKey, RegOpenKeyExW, RegQueryValueExW, HKEY, HKEY_CURRENT_USER,
        HKEY_LOCAL_MACHINE, KEY_READ,
    };

    let paths: &[(HKEY, &str)] = &[
        (
            HKEY_LOCAL_MACHINE,
            r"SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}",
        ),
        (
            HKEY_LOCAL_MACHINE,
            r"SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}",
        ),
        (
            HKEY_CURRENT_USER,
            r"Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}",
        ),
    ];
    let val_name: Vec<u16> = "pv\0".encode_utf16().collect();

    for &(root, subkey) in paths {
        let wide_sub: Vec<u16> = subkey.encode_utf16().chain(std::iter::once(0)).collect();
        let mut hkey: HKEY = std::ptr::null_mut();
        let open_rc = unsafe { RegOpenKeyExW(root, wide_sub.as_ptr(), 0, KEY_READ, &mut hkey) };
        if open_rc == 0 {
            let mut buf = [0u16; 128];
            let mut cb = (buf.len() * 2) as u32;
            let mut reg_type = 0u32;
            let q_rc = unsafe {
                RegQueryValueExW(
                    hkey,
                    val_name.as_ptr(),
                    std::ptr::null(),
                    &mut reg_type,
                    buf.as_mut_ptr() as *mut u8,
                    &mut cb,
                )
            };
            unsafe { RegCloseKey(hkey) };
            if q_rc == 0 && cb >= 4 {
                let units = (cb as usize / 2).min(buf.len());
                let ver = String::from_utf16_lossy(&buf[..units])
                    .trim_end_matches('\0')
                    .trim()
                    .to_string();
                if !ver.is_empty() && ver != "0.0.0.0" {
                    return true;
                }
            }
        }
    }
    false
}

/// Ensures Microsoft Edge WebView2 Runtime is installed before starting Tauri.
/// Instant (<0.2ms) registry check when already installed; auto-installs via winget
/// or Microsoft's official Evergreen Bootstrapper on older Windows 10 systems.
#[cfg(windows)]
fn ensure_webview2_runtime() {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x08000000;

    if has_webview2_runtime() {
        return;
    }

    let _ = std::process::Command::new("winget")
        .args([
            "install",
            "--id",
            "Microsoft.EdgeWebView2Runtime",
            "-e",
            "--silent",
            "--accept-package-agreements",
            "--accept-source-agreements",
        ])
        .creation_flags(CREATE_NO_WINDOW)
        .status();

    if has_webview2_runtime() {
        return;
    }

    let setup_path = std::env::temp_dir().join("MicrosoftEdgeWebview2Setup.exe");
    let dl_ok = std::process::Command::new("curl.exe")
        .args([
            "-fsSL",
            "https://go.microsoft.com/fwlink/p/?LinkId=2124703",
            "-o",
        ])
        .arg(&setup_path)
        .creation_flags(CREATE_NO_WINDOW)
        .status()
        .map(|s| s.success())
        .unwrap_or(false);

    if dl_ok && setup_path.exists() {
        let _ = std::process::Command::new(&setup_path)
            .args(["/silent", "/install"])
            .creation_flags(CREATE_NO_WINDOW)
            .status();
        let _ = fs::remove_file(&setup_path);
    }
}

fn main() {
    #[cfg(windows)]
    ensure_webview2_runtime();

    tauri::Builder::default()
        .manage(StreamRegistry::new())
        .setup(|app| {
            if let Some(win) = app.get_webview_window("main") {
                let w_clone = win.clone();
                win.on_window_event(move |ev| {
                    if let WindowEvent::Resized(_) = ev {
                        let is_max = w_clone.is_maximized().unwrap_or(false);
                        let _ = w_clone.emit("window:maximized", is_max);
                    }
                });
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            window_minimize,
            window_maximize_toggle,
            window_close,
            window_is_maximized,
            app_version,
            net_fetch,
            net_stream_chat,
            net_stream_abort,
            freellmapi_setup,
            freellmapi_status,
            freellmapi_dashboard,
            tools_list,
            tools_execute,
            cua_doctor,
            cua_capture,
            cua_windows,
            cua_open_terminal,
            memory_list,
            memory_save,
            memory_delete,
            skills_list,
            skills_install,
            skills_pick_install,
            skills_toggle,
            skills_delete,
            fs_default_workdir,
            fs_pick_folder,
            fs_pick_attachments,
            fs_pick_images,
            fs_open_path,
            fs_open_external,
            store_load_sessions,
            store_save_sessions,
            store_import_legacy_settings,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Hermes Sunset Rust");
}
