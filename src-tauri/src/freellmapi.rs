use regex::Regex;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::fs;
use std::path::PathBuf;
use std::sync::{LazyLock, Mutex};
use std::time::Duration;
use tauri::Emitter;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

const STORE_ID: &str = "9PBN6G8K2B7F";

static LAST_BASE: LazyLock<Mutex<String>> =
    LazyLock::new(|| Mutex::new("http://127.0.0.1:31415".to_string()));

fn data_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if let Ok(appdata) = std::env::var("APPDATA") {
        dirs.push(PathBuf::from(appdata).join("FreeLLMAPI"));
    }
    if let Ok(local) = std::env::var("LOCALAPPDATA") {
        let pk = PathBuf::from(local).join("Packages");
        if let Ok(entries) = fs::read_dir(pk) {
            for e in entries.flatten() {
                let name = e.file_name().to_string_lossy().to_lowercase();
                if name.contains("freellmapi") {
                    dirs.push(e.path().join("LocalCache").join("Roaming").join("FreeLLMAPI"));
                }
            }
        }
    }
    dirs
}

fn candidate_ports() -> Vec<u16> {
    let mut out = Vec::new();
    for d in data_dirs() {
        if let Ok(raw) = fs::read_to_string(d.join("config.json")) {
            if let Ok(v) = serde_json::from_str::<Value>(&raw) {
                if let Some(p) = v.get("port").and_then(|x| x.as_u64()) {
                    if p > 0 && p <= 65535 && !out.contains(&(p as u16)) {
                        out.push(p as u16);
                    }
                }
            }
        }
    }
    for p in [31415u16, 3001u16] {
        if !out.contains(&p) {
            out.push(p);
        }
    }
    out
}

async fn status_at(client: &reqwest::Client, base: &str, key: Option<&str>) -> u16 {
    let mut req = client
        .get(format!("{base}/v1/models"))
        .timeout(Duration::from_secs(3));
    if let Some(k) = key {
        if !k.is_empty() {
            req = req.header("Authorization", format!("Bearer {k}"));
        }
    }
    match req.send().await {
        Ok(r) => r.status().as_u16(),
        Err(_) => 0,
    }
}

async fn probe_status(client: &reqwest::Client, key: Option<&str>) -> u16 {
    for p in candidate_ports() {
        let base = format!("http://127.0.0.1:{p}");
        let code = status_at(client, &base, key).await;
        if code > 0 {
            if let Ok(mut b) = LAST_BASE.lock() {
                *b = base;
            }
            return code;
        }
    }
    0
}

pub async fn find_key(client: &reqwest::Client) -> String {
    let re = Regex::new(r"freellmapi-[0-9a-f]{48}").unwrap();
    let mut candidates = Vec::new();
    let mut seen = HashSet::new();

    for d in data_dirs() {
        for fname in ["freeapi.db-wal", "freeapi.db"] {
            let Ok(buf) = fs::read(d.join(fname)) else {
                continue;
            };
            let latin1: String = buf.iter().map(|&b| b as char).collect();
            let mut found: Vec<String> = re.find_iter(&latin1).map(|m| m.as_str().to_string()).collect();
            found.reverse();
            for k in found {
                if seen.insert(k.clone()) {
                    candidates.push(k);
                }
            }
        }
    }

    for k in candidates {
        if probe_status(client, Some(&k)).await == 200 {
            return k;
        }
    }
    String::new()
}

async fn run_cmd(prog: &str, args: &[&str]) -> (bool, String) {
    let mut cmd = tokio::process::Command::new(prog);
    cmd.args(args);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    match cmd.output().await {
        Ok(out) => (
            out.status.success(),
            String::from_utf8_lossy(&out.stdout).to_string(),
        ),
        Err(_) => (false, String::new()),
    }
}

async fn find_app_id() -> String {
    let (_, out) = run_cmd(
        "powershell.exe",
        &[
            "-NoProfile",
            "-Command",
            "(Get-StartApps | Where-Object Name -like 'FreeLLMAPI*' | Select-Object -First 1).AppID",
        ],
    )
    .await;
    out.trim().to_string()
}

pub fn get_dashboard_url() -> String {
    LAST_BASE
        .lock()
        .map(|b| b.clone())
        .unwrap_or_else(|_| "http://127.0.0.1:31415".to_string())
}

pub async fn get_status(client: &reqwest::Client) -> Value {
    let code = probe_status(client, None).await;
    let running = code > 0;
    let key = if running {
        find_key(client).await
    } else {
        String::new()
    };
    let base = get_dashboard_url();
    json!({
        "running": running,
        "baseUrl": format!("{base}/v1"),
        "dashboardUrl": base,
        "key": key,
    })
}

pub async fn setup(client: &reqwest::Client, window: &tauri::WebviewWindow) -> Value {
    let say = |msg: &str| {
        let _ = window.emit("freellmapi:status", msg);
    };

    if probe_status(client, None).await == 0 {
        let mut id = find_app_id().await;
        if id.is_empty() {
            say("Installing FreeLLMAPI from the Microsoft Store…");
            let (ok, _) = run_cmd(
                "winget",
                &[
                    "install",
                    "--id",
                    STORE_ID,
                    "-s",
                    "msstore",
                    "--accept-package-agreements",
                    "--accept-source-agreements",
                ],
            )
            .await;
            id = find_app_id().await;
            if id.is_empty() {
                return json!({
                    "ok": false,
                    "error": if ok {
                        "FreeLLMAPI installed but could not be found. Open it once from the Start menu."
                    } else {
                        "Could not install FreeLLMAPI (winget / Microsoft Store failed)."
                    }
                });
            }
        }
        say("Starting FreeLLMAPI…");
        for i in 0..150 {
            if probe_status(client, None).await > 0 {
                break;
            }
            if i == 0 || i == 30 {
                let launch = format!("Start-Process ('shell:AppsFolder' + [char]92 + '{id}')");
                let _ = run_cmd("powershell.exe", &["-NoProfile", "-Command", &launch]).await;
            }
            tokio::time::sleep(Duration::from_secs(1)).await;
        }
        if probe_status(client, None).await == 0 {
            return json!({
                "ok": false,
                "error": "FreeLLMAPI did not start. Open it from the Start menu and try again."
            });
        }
    }

    say("Reading your FreeLLMAPI key…");
    for _ in 0..10 {
        let key = find_key(client).await;
        if !key.is_empty() {
            let base = get_dashboard_url();
            return json!({ "ok": true, "key": key, "baseUrl": format!("{base}/v1") });
        }
        tokio::time::sleep(Duration::from_secs(1)).await;
    }
    json!({
        "ok": false,
        "error": "FreeLLMAPI is running but its key was not found. Copy it from the tray icon (Copy Key)."
    })
}
