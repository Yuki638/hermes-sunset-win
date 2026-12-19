use base64::Engine as _;
use regex::Regex;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::PathBuf;
use std::time::Duration;
use walkdir::WalkDir;

use crate::storage::{
    delete_memory, install_skill, list_installed_skills, list_memories, load_installed_skill,
    resolve_target_path, save_memory,
};
use crate::win32_cua;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

const MAX_OUTPUT_CHARS: usize = 12000;

pub fn truncate_str(s: &str, limit: usize) -> String {
    if s.chars().count() <= limit {
        return s.to_string();
    }
    let taken: String = s.chars().take(limit).collect();
    let total = s.chars().count();
    format!("{taken}\n... [truncated {} chars]", total.saturating_sub(limit))
}

pub fn tool_definitions() -> Value {
    json!([
      {
        "type": "function",
        "function": {
          "name": "computer_screenshot",
          "description": "Capture a screenshot of the user Windows desktop screen so you can see open apps, windows, errors, or UI elements.",
          "parameters": {
            "type": "object",
            "properties": {
              "hide_app": { "type": "boolean", "description": "Hide the Hermes Sunset window while capturing the screen behind it (default true)." }
            }
          }
        }
      },
      {
        "type": "function",
        "function": {
          "name": "computer_list_windows",
          "description": "List all currently open visible Windows desktop windows with their titles, process names, PIDs, and positions.",
          "parameters": { "type": "object", "properties": {} }
        }
      },
      {
        "type": "function",
        "function": {
          "name": "computer_focus_window",
          "description": "Bring an open window to the foreground by partial title or process ID.",
          "parameters": {
            "type": "object",
            "properties": {
              "title": { "type": "string", "description": "Substring of the window title or process name." },
              "pid": { "type": "number", "description": "Optional process ID." }
            }
          }
        }
      },
      {
        "type": "function",
        "function": {
          "name": "computer_click",
          "description": "Move the mouse cursor and click on the Windows desktop. Coordinates are relative to the last screenshot dimensions.",
          "parameters": {
            "type": "object",
            "properties": {
              "x": { "type": "number" },
              "y": { "type": "number" },
              "button": { "type": "string", "enum": ["left", "right", "double", "middle"] }
            },
            "required": ["x", "y"]
          }
        }
      },
      {
        "type": "function",
        "function": {
          "name": "computer_scroll",
          "description": "Scroll the mouse wheel at (x, y). Positive delta scrolls up, negative scrolls down.",
          "parameters": {
            "type": "object",
            "properties": { "x": { "type": "number" }, "y": { "type": "number" }, "delta": { "type": "number" } },
            "required": ["x", "y", "delta"]
          }
        }
      },
      {
        "type": "function",
        "function": {
          "name": "computer_type",
          "description": "Type text or send a keyboard shortcut (e.g. hotkey=\"ctrl+c\", \"alt+tab\", \"enter\") to the active Windows app.",
          "parameters": {
            "type": "object",
            "properties": {
              "text": { "type": "string" },
              "hotkey": { "type": "string" },
              "press_enter": { "type": "boolean" }
            }
          }
        }
      },
      {
        "type": "function",
        "function": {
          "name": "computer_open_app",
          "description": "Launch a Windows application, file, folder, or URL (e.g. \"notepad\", \"blender\", \"https://example.com\").",
          "parameters": {
            "type": "object",
            "properties": { "target": { "type": "string" }, "args": { "type": "string" } },
            "required": ["target"]
          }
        }
      },
      {
        "type": "function",
        "function": {
          "name": "browser_browse",
          "description": "Open a URL in headless browser, render JavaScript, read visible page text, and optionally capture a webpage screenshot.",
          "parameters": {
            "type": "object",
            "properties": {
              "url": { "type": "string", "description": "URL to open." },
              "js": { "type": "string", "description": "Optional JavaScript note." },
              "scroll_y": { "type": "number", "description": "Optional vertical pixels to scroll." },
              "screenshot": { "type": "boolean", "description": "Capture a screenshot of the rendered webpage (default false)." }
            }
          }
        }
      },
      {
        "type": "function",
        "function": {
          "name": "run_powershell",
          "description": "Run a PowerShell command on the user Windows PC in the current working directory.",
          "parameters": {
            "type": "object",
            "properties": {
              "command": { "type": "string" },
              "timeout_ms": { "type": "number" }
            },
            "required": ["command"]
          }
        }
      },
      {
        "type": "function",
        "function": {
          "name": "read_file",
          "description": "Read a local file on the user PC. Automatically returns a hex dump preview if the file is binary.",
          "parameters": {
            "type": "object",
            "properties": {
              "file_path": { "type": "string" },
              "offset": { "type": "number" },
              "max_bytes": { "type": "number" },
              "hex": { "type": "boolean" }
            },
            "required": ["file_path"]
          }
        }
      },
      {
        "type": "function",
        "function": {
          "name": "write_file",
          "description": "Create or overwrite a local file on the user PC.",
          "parameters": {
            "type": "object",
            "properties": {
              "file_path": { "type": "string" },
              "content": { "type": "string" },
              "append": { "type": "boolean" }
            },
            "required": ["file_path", "content"]
          }
        }
      },
      {
        "type": "function",
        "function": {
          "name": "edit_file",
          "description": "Targeted find-and-replace edit inside an existing local text file.",
          "parameters": {
            "type": "object",
            "properties": {
              "file_path": { "type": "string" },
              "target": { "type": "string", "description": "Exact text to replace." },
              "replacement": { "type": "string", "description": "New replacement text." },
              "replace_all": { "type": "boolean" }
            },
            "required": ["file_path", "target", "replacement"]
          }
        }
      },
      {
        "type": "function",
        "function": {
          "name": "list_directory",
          "description": "List files and folders inside a local directory.",
          "parameters": {
            "type": "object",
            "properties": { "dir_path": { "type": "string" } }
          }
        }
      },
      {
        "type": "function",
        "function": {
          "name": "search_files",
          "description": "Recursively search for filenames or text content inside a directory.",
          "parameters": {
            "type": "object",
            "properties": {
              "dir_path": { "type": "string" },
              "query": { "type": "string", "description": "Text substring to search inside files." },
              "filename_pattern": { "type": "string", "description": "Substring to match filenames." }
            }
          }
        }
      },
      {
        "type": "function",
        "function": {
          "name": "clipboard_read",
          "description": "Read the current text from the Windows clipboard.",
          "parameters": { "type": "object", "properties": {} }
        }
      },
      {
        "type": "function",
        "function": {
          "name": "clipboard_write",
          "description": "Write text to the Windows clipboard.",
          "parameters": {
            "type": "object",
            "properties": { "text": { "type": "string" } },
            "required": ["text"]
          }
        }
      },
      {
        "type": "function",
        "function": {
          "name": "memory_save",
          "description": "Save a durable fact, user preference, or project note to persistent cross-session memory.",
          "parameters": {
            "type": "object",
            "properties": { "key": { "type": "string" }, "value": { "type": "string" } },
            "required": ["key", "value"]
          }
        }
      },
      {
        "type": "function",
        "function": {
          "name": "memory_list",
          "description": "List all saved cross-session memories.",
          "parameters": { "type": "object", "properties": {} }
        }
      },
      {
        "type": "function",
        "function": {
          "name": "memory_delete",
          "description": "Delete a saved memory by key.",
          "parameters": {
            "type": "object",
            "properties": { "key": { "type": "string" } },
            "required": ["key"]
          }
        }
      },
      {
        "type": "function",
        "function": {
          "name": "install_skill",
          "description": "Install a SKILL.md from a local file path, folder, or https:// URL so it is available on demand in Hermes Skills.",
          "parameters": {
            "type": "object",
            "properties": { "source": { "type": "string", "description": "Local path to SKILL.md (or folder) or raw HTTP(S) URL." } },
            "required": ["source"]
          }
        }
      },
      {
        "type": "function",
        "function": {
          "name": "load_skill",
          "description": "Load the full SKILL.md instructions for an installed skill. ONLY call this when the user explicitly asks to use that skill or its specific workflow.",
          "parameters": {
            "type": "object",
            "properties": { "name": { "type": "string", "description": "Skill name or slug to load." } },
            "required": ["name"]
          }
        }
      },
      {
        "type": "function",
        "function": {
          "name": "web_fetch",
          "description": "Quickly fetch a web page over HTTP(S) and return plain readable text.",
          "parameters": {
            "type": "object",
            "properties": { "url": { "type": "string" } },
            "required": ["url"]
          }
        }
      }
    ])
}

pub async fn run_powershell(script: &str, work_dir: &str, timeout_ms: u64) -> Value {
    let utf16: Vec<u8> = script
        .encode_utf16()
        .flat_map(|c| c.to_le_bytes())
        .collect();
    let encoded = base64::engine::general_purpose::STANDARD.encode(utf16);

    let cwd = if !work_dir.is_empty() && PathBuf::from(work_dir).exists() {
        PathBuf::from(work_dir)
    } else {
        dirs::home_dir().unwrap_or_else(|| PathBuf::from("."))
    };

    let mut cmd = tokio::process::Command::new("powershell.exe");
    cmd.args([
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-EncodedCommand",
        &encoded,
    ])
    .current_dir(cwd)
    .stdout(std::process::Stdio::piped())
    .stderr(std::process::Stdio::piped())
    .kill_on_drop(true);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => return json!({ "ok": false, "exitCode": 1, "stdout": "", "stderr": e.to_string() }),
    };

    match tokio::time::timeout(Duration::from_millis(timeout_ms), child.wait_with_output()).await {
        Ok(Ok(out)) => {
            let code = out.status.code().unwrap_or(if out.status.success() { 0 } else { 1 });
            json!({
                "ok": out.status.success(),
                "exitCode": code,
                "stdout": truncate_str(&String::from_utf8_lossy(&out.stdout), MAX_OUTPUT_CHARS),
                "stderr": truncate_str(&String::from_utf8_lossy(&out.stderr), MAX_OUTPUT_CHARS),
            })
        }
        Ok(Err(e)) => json!({ "ok": false, "exitCode": 1, "stdout": "", "stderr": e.to_string() }),
        Err(_) => json!({
            "ok": false,
            "exitCode": 124,
            "stdout": "",
            "stderr": format!("Command timed out after {}ms", timeout_ms)
        }),
    }
}

fn read_local_file(args: &Value, work_dir: &str) -> Value {
    let file_path = args.get("file_path").and_then(|v| v.as_str()).unwrap_or("");
    let offset = args.get("offset").and_then(|v| v.as_u64()).unwrap_or(0);
    let max_bytes = args
        .get("max_bytes")
        .and_then(|v| v.as_u64())
        .unwrap_or(24000)
        .clamp(256, 65536) as usize;
    let hex = args.get("hex").and_then(|v| v.as_bool()).unwrap_or(false);

    let full = resolve_target_path(file_path, work_dir);
    if !full.exists() {
        return json!({ "ok": false, "error": format!("File not found: {}", full.display()) });
    }
    if full.is_dir() {
        return json!({ "ok": false, "error": format!("Path is a directory: {}. Use list_directory instead.", full.display()) });
    }

    let size = fs::metadata(&full).map(|m| m.len()).unwrap_or(0);
    let mut f = match File::open(&full) {
        Ok(f) => f,
        Err(e) => return json!({ "ok": false, "error": e.to_string() }),
    };
    if offset > 0 {
        let _ = f.seek(SeekFrom::Start(offset));
    }
    let to_read = max_bytes.min(size.saturating_sub(offset) as usize);
    let mut buf = vec![0u8; to_read];
    let bytes_read = f.read(&mut buf).unwrap_or(0);
    buf.truncate(bytes_read);

    let looks_binary = hex || buf.contains(&0);
    if looks_binary {
        let shown = bytes_read.min(2048);
        let mut lines = Vec::new();
        for (idx, chunk) in buf[..shown].chunks(16).enumerate() {
            let hex_part: String = chunk
                .iter()
                .map(|b| format!("{b:02x}"))
                .collect::<Vec<_>>()
                .join(" ");
            let ascii_part: String = chunk
                .iter()
                .map(|&b| if (32..127).contains(&b) { b as char } else { '.' })
                .collect();
            lines.push(format!(
                "{:08x}  {:47}  |{}|",
                offset + (idx * 16) as u64,
                hex_part,
                ascii_part
            ));
        }
        return json!({
            "ok": true,
            "path": full.to_string_lossy(),
            "size": size,
            "binary": true,
            "offset": offset,
            "bytesShown": shown,
            "content": lines.join("\n"),
        });
    }

    let text = String::from_utf8_lossy(&buf);
    json!({
        "ok": true,
        "path": full.to_string_lossy(),
        "size": size,
        "binary": false,
        "offset": offset,
        "bytesRead": bytes_read,
        "content": truncate_str(&text, MAX_OUTPUT_CHARS),
    })
}

fn write_local_file(args: &Value, work_dir: &str) -> Value {
    let file_path = args.get("file_path").and_then(|v| v.as_str()).unwrap_or("");
    let content = args.get("content").and_then(|v| v.as_str()).unwrap_or("");
    let append = args.get("append").and_then(|v| v.as_bool()).unwrap_or(false);

    let full = resolve_target_path(file_path, work_dir);
    if let Some(parent) = full.parent() {
        let _ = fs::create_dir_all(parent);
    }

    let res = if append {
        OpenOptions::new()
            .create(true)
            .append(true)
            .open(&full)
            .and_then(|mut f| f.write_all(content.as_bytes()))
    } else {
        fs::write(&full, content.as_bytes())
    };

    match res {
        Ok(_) => json!({ "ok": true, "path": full.to_string_lossy(), "bytes": content.len() }),
        Err(e) => json!({ "ok": false, "error": e.to_string() }),
    }
}

fn edit_local_file(args: &Value, work_dir: &str) -> Value {
    let file_path = args.get("file_path").and_then(|v| v.as_str()).unwrap_or("");
    let target = args.get("target").and_then(|v| v.as_str()).unwrap_or("");
    let replacement = args.get("replacement").and_then(|v| v.as_str()).unwrap_or("");
    let replace_all = args.get("replace_all").and_then(|v| v.as_bool()).unwrap_or(false);

    let full = resolve_target_path(file_path, work_dir);
    if !full.exists() {
        return json!({ "ok": false, "error": format!("File not found: {}", full.display()) });
    }
    if target.is_empty() {
        return json!({ "ok": false, "error": "Missing target text to replace" });
    }
    let content = match fs::read_to_string(&full) {
        Ok(c) => c,
        Err(e) => return json!({ "ok": false, "error": e.to_string() }),
    };
    if !content.contains(target) {
        return json!({ "ok": false, "error": "Target text not found in file" });
    }
    let updated = if replace_all {
        content.replace(target, replacement)
    } else {
        content.replacen(target, replacement, 1)
    };
    match fs::write(&full, updated) {
        Ok(_) => json!({ "ok": true, "path": full.to_string_lossy(), "message": "File updated" }),
        Err(e) => json!({ "ok": false, "error": e.to_string() }),
    }
}

fn list_directory(args: &Value, work_dir: &str) -> Value {
    let dir_path = args.get("dir_path").and_then(|v| v.as_str()).unwrap_or(".");
    let full = resolve_target_path(dir_path, work_dir);
    if !full.exists() {
        return json!({ "ok": false, "error": format!("Directory not found: {}", full.display()) });
    }
    let entries_iter = match fs::read_dir(&full) {
        Ok(e) => e,
        Err(e) => return json!({ "ok": false, "error": e.to_string() }),
    };
    let mut entries = Vec::new();
    for e in entries_iter.flatten().take(150) {
        let meta = e.metadata().ok();
        let is_dir = meta.as_ref().map(|m| m.is_dir()).unwrap_or(false);
        let size = if is_dir {
            0
        } else {
            meta.map(|m| m.len()).unwrap_or(0)
        };
        entries.push(json!({
            "name": e.file_name().to_string_lossy(),
            "type": if is_dir { "dir" } else { "file" },
            "size": size,
        }));
    }
    json!({ "ok": true, "path": full.to_string_lossy(), "count": entries.len(), "entries": entries })
}

fn search_files(args: &Value, work_dir: &str) -> Value {
    let dir_path = args.get("dir_path").and_then(|v| v.as_str()).unwrap_or(".");
    let query = args.get("query").and_then(|v| v.as_str()).unwrap_or("").to_lowercase();
    let fn_pat = args
        .get("filename_pattern")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_lowercase();

    let root = resolve_target_path(dir_path, work_dir);
    if !root.exists() {
        return json!({ "ok": false, "error": format!("Directory not found: {}", root.display()) });
    }
    let skip: HashSet<&str> = [
        "node_modules", ".git", "dist", "build", "__pycache__", ".venv", "venv", "target",
    ]
    .into_iter()
    .collect();

    let mut matches = Vec::new();
    let mut visited = 0usize;

    let walker = WalkDir::new(&root)
        .max_depth(7)
        .into_iter()
        .filter_entry(|e| {
            if e.depth() > 0 && e.file_type().is_dir() {
                if let Some(n) = e.file_name().to_str() {
                    if skip.contains(n) {
                        return false;
                    }
                }
            }
            true
        });

    for entry in walker.flatten() {
        if matches.len() >= 60 || visited > 2500 {
            break;
        }
        if !entry.file_type().is_file() {
            continue;
        }
        visited += 1;
        let fname = entry.file_name().to_string_lossy().to_lowercase();
        if !fn_pat.is_empty() && !fname.contains(&fn_pat) {
            continue;
        }
        let rel = entry
            .path()
            .strip_prefix(&root)
            .unwrap_or(entry.path())
            .to_string_lossy()
            .to_string();

        if query.is_empty() {
            matches.push(json!({ "file": rel }));
            continue;
        }
        if entry.metadata().map(|m| m.len()).unwrap_or(u64::MAX) > 512 * 1024 {
            continue;
        }
        let Ok(bytes) = fs::read(entry.path()) else { continue };
        if bytes.contains(&0) {
            continue;
        }
        let text = String::from_utf8_lossy(&bytes);
        for (i, line) in text.lines().enumerate() {
            if line.to_lowercase().contains(&query) {
                let snippet: String = line.trim().chars().take(180).collect();
                matches.push(json!({ "file": rel, "line": i + 1, "text": snippet }));
                if matches.len() >= 60 {
                    break;
                }
            }
        }
    }

    json!({
        "ok": true,
        "root": root.to_string_lossy(),
        "count": matches.len(),
        "matches": matches,
    })
}

fn strip_html(raw: &str) -> String {
    let re_script = Regex::new(r"(?is)<script[^>]*>.*?</script>").unwrap();
    let re_style = Regex::new(r"(?is)<style[^>]*>.*?</style>").unwrap();
    let re_tags = Regex::new(r"<[^>]+>").unwrap();
    let re_ws = Regex::new(r"\s+").unwrap();

    let s = re_script.replace_all(raw, " ");
    let s = re_style.replace_all(&s, " ");
    let s = re_tags.replace_all(&s, " ");
    let s = s
        .replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">");
    re_ws.replace_all(&s, " ").trim().to_string()
}

pub async fn web_fetch(client: &reqwest::Client, url: &str) -> Value {
    if !url.starts_with("http://") && !url.starts_with("https://") {
        return json!({ "ok": false, "error": "URL must start with http:// or https://" });
    }
    let resp = match client
        .get(url)
        .header("User-Agent", "HermesSunset/2.0 (Rust Windows Agent)")
        .timeout(Duration::from_secs(15))
        .send()
        .await
    {
        Ok(r) => r,
        Err(e) => return json!({ "ok": false, "error": e.to_string() }),
    };
    let status = resp.status().as_u16();
    let ok = resp.status().is_success();
    let raw = resp.text().await.unwrap_or_default();
    let cleaned = strip_html(&raw);
    json!({
        "ok": ok,
        "status": status,
        "url": url,
        "content": truncate_str(&cleaned, 10000),
    })
}

fn find_edge_exe() -> Option<PathBuf> {
    let candidates = [
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    ];
    for c in candidates {
        let p = PathBuf::from(c);
        if p.exists() {
            return Some(p);
        }
    }
    None
}

pub async fn browser_browse(client: &reqwest::Client, args: &Value) -> Value {
    let url = args.get("url").and_then(|v| v.as_str()).unwrap_or("");
    let want_shot = args.get("screenshot").and_then(|v| v.as_bool()).unwrap_or(false);
    if !url.starts_with("http://") && !url.starts_with("https://") {
        return json!({ "ok": false, "error": "URL must start with http:// or https://" });
    }

    if let Some(edge) = find_edge_exe() {
        let mut cmd = tokio::process::Command::new(&edge);
        cmd.args([
            "--headless=new",
            "--disable-gpu",
            "--no-sandbox",
            "--dump-dom",
            url,
        ])
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::null())
        .kill_on_drop(true);
        #[cfg(windows)]
        cmd.creation_flags(CREATE_NO_WINDOW);

        if let Ok(Ok(out)) = tokio::time::timeout(Duration::from_secs(18), cmd.output()).await {
            let html = String::from_utf8_lossy(&out.stdout).to_string();
            let title_re = Regex::new(r"(?is)<title[^>]*>(.*?)</title>").unwrap();
            let title = title_re
                .captures(&html)
                .map(|c| c[1].trim().to_string())
                .unwrap_or_default();
            let text = strip_html(&html);

            let mut data_url: Option<String> = None;
            if want_shot {
                let shot_path = std::env::temp_dir().join(format!(
                    "hermes-browser-{}.png",
                    crate::storage::now_ms()
                ));
                let mut sc = tokio::process::Command::new(&edge);
                sc.args([
                    "--headless=new",
                    "--disable-gpu",
                    "--no-sandbox",
                    "--window-size=1280,820",
                    &format!("--screenshot={}", shot_path.display()),
                    url,
                ])
                .kill_on_drop(true);
                #[cfg(windows)]
                sc.creation_flags(CREATE_NO_WINDOW);
                let _ = tokio::time::timeout(Duration::from_secs(15), sc.output()).await;
                if let Ok(bytes) = fs::read(&shot_path) {
                    let b64 = base64::engine::general_purpose::STANDARD.encode(bytes);
                    data_url = Some(format!("data:image/png;base64,{b64}"));
                    let _ = fs::remove_file(&shot_path);
                }
            }

            return json!({
                "ok": true,
                "title": title,
                "url": url,
                "text": truncate_str(&text, 9000),
                "dataUrl": data_url,
            });
        }
    }

    // Fallback to fast reqwest HTML fetch
    let fetched = web_fetch(client, url).await;
    json!({
        "ok": fetched.get("ok").and_then(|v| v.as_bool()).unwrap_or(false),
        "title": "",
        "url": url,
        "text": fetched.get("content").and_then(|v| v.as_str()).unwrap_or(""),
    })
}

pub async fn run_doctor(work_dir: &str) -> Value {
    let (sw, sh) = win32_cua::get_primary_screen_size();
    let skills_count = list_installed_skills().len();
    let mem_count = list_memories().len();

    let shot = win32_cua::capture_screen(320);
    let capture_ok = shot.get("ok").and_then(|v| v.as_bool()).unwrap_or(false);

    let ps = run_powershell("$PSVersionTable.PSVersion.ToString()", work_dir, 8000).await;
    let shell_ok = ps.get("ok").and_then(|v| v.as_bool()).unwrap_or(false);
    let ps_ver = ps
        .get("stdout")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();

    let wins = win32_cua::list_windows();
    let win32_ok = wins.get("ok").and_then(|v| v.as_bool()).unwrap_or(false);
    let win_count = wins.get("count").and_then(|v| v.as_u64()).unwrap_or(0);

    let edge_ok = find_edge_exe().is_some();

    let lines = vec![
        format!("Engine: Hermes Sunset Rust v2.0.0 (Tauri v2 + native Win32)"),
        format!("Primary Display: {sw}x{sh} (native GDI BitBlt)"),
        format!("Working Directory: {work_dir}"),
        format!("Installed Skills: {skills_count}  |  Saved Memories: {mem_count}"),
        format!(
            "{} screen_capture: {}",
            if capture_ok { "✅" } else { "❌" },
            if capture_ok { "Native Rust GDI OK" } else { "Failed" }
        ),
        format!(
            "{} headless_browser: {}",
            if edge_ok { "✅" } else { "ℹ️" },
            if edge_ok { "Edge Chromium headless ready" } else { "HTTP fetch fallback" }
        ),
        format!(
            "{} powershell: {}",
            if shell_ok { "✅" } else { "❌" },
            if shell_ok { format!("v{ps_ver}") } else { "Unavailable".to_string() }
        ),
        format!(
            "{} win32_input_and_windows: {}",
            if win32_ok { "✅" } else { "❌" },
            if win32_ok {
                format!("Native Rust Win32 OK ({win_count} visible windows)")
            } else {
                "Failed".to_string()
            }
        ),
    ];

    json!({
        "ok": capture_ok && shell_ok && win32_ok,
        "captureOk": capture_ok,
        "win32Ok": win32_ok,
        "shellOk": shell_ok,
        "platform": "win32",
        "raw": lines.join("\n"),
    })
}

pub async fn execute_tool(
    client: &reqwest::Client,
    window: &tauri::WebviewWindow,
    name: &str,
    args: &Value,
    work_dir: &str,
) -> Value {
    match name {
        "computer_screenshot" => {
            let hide = args.get("hide_app").and_then(|v| v.as_bool()).unwrap_or(true);
            let was_vis = hide && window.is_visible().unwrap_or(false);
            if was_vis {
                let _ = window.hide();
                tokio::time::sleep(Duration::from_millis(90)).await;
            }
            let res = tokio::task::spawn_blocking(|| win32_cua::capture_screen(1280))
                .await
                .unwrap_or_else(|e| json!({ "ok": false, "error": e.to_string() }));
            if was_vis {
                let _ = window.show();
            }
            res
        }
        "computer_list_windows" => tokio::task::spawn_blocking(win32_cua::list_windows)
            .await
            .unwrap_or_else(|e| json!({ "ok": false, "error": e.to_string(), "windows": [] })),
        "computer_focus_window" => {
            let title = args.get("title").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let pid = args.get("pid").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
            tokio::task::spawn_blocking(move || win32_cua::focus_window(&title, pid))
                .await
                .unwrap_or_else(|e| json!({ "ok": false, "error": e.to_string() }))
        }
        "computer_click" | "computer_scroll" => {
            let action = if name == "computer_scroll" { "scroll" } else { "click" }.to_string();
            let x = args.get("x").and_then(|v| v.as_f64()).unwrap_or(0.0);
            let y = args.get("y").and_then(|v| v.as_f64()).unwrap_or(0.0);
            let x2 = args.get("x2").and_then(|v| v.as_f64()).unwrap_or(0.0);
            let y2 = args.get("y2").and_then(|v| v.as_f64()).unwrap_or(0.0);
            let button = args.get("button").and_then(|v| v.as_str()).unwrap_or("left").to_string();
            let delta = args.get("delta").and_then(|v| v.as_f64()).unwrap_or(0.0);
            let coord_space = args
                .get("coord_space")
                .and_then(|v| v.as_str())
                .unwrap_or("screenshot")
                .to_string();
            tokio::task::spawn_blocking(move || {
                win32_cua::mouse_action(&action, x, y, x2, y2, &button, delta, &coord_space)
            })
            .await
            .unwrap_or_else(|e| json!({ "ok": false, "error": e.to_string() }))
        }
        "computer_type" => {
            let text = args.get("text").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let hotkey = args.get("hotkey").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let enter = args.get("press_enter").and_then(|v| v.as_bool()).unwrap_or(false);
            tokio::task::spawn_blocking(move || win32_cua::keyboard_type(&text, &hotkey, enter))
                .await
                .unwrap_or_else(|e| json!({ "ok": false, "error": e.to_string() }))
        }
        "computer_open_app" => {
            let target = args.get("target").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let a = args.get("args").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let wd = work_dir.to_string();
            tokio::task::spawn_blocking(move || win32_cua::open_app_or_target(&target, &a, &wd))
                .await
                .unwrap_or_else(|e| json!({ "ok": false, "error": e.to_string() }))
        }
        "browser_browse" => browser_browse(client, args).await,
        "run_powershell" => {
            let cmd = args.get("command").and_then(|v| v.as_str()).unwrap_or("");
            let timeout = args
                .get("timeout_ms")
                .and_then(|v| v.as_u64())
                .unwrap_or(30000)
                .clamp(3000, 120000);
            run_powershell(cmd, work_dir, timeout).await
        }
        "read_file" => read_local_file(args, work_dir),
        "write_file" => write_local_file(args, work_dir),
        "edit_file" => edit_local_file(args, work_dir),
        "list_directory" => list_directory(args, work_dir),
        "search_files" => {
            let a = args.clone();
            let wd = work_dir.to_string();
            tokio::task::spawn_blocking(move || search_files(&a, &wd))
                .await
                .unwrap_or_else(|e| json!({ "ok": false, "error": e.to_string() }))
        }
        "clipboard_read" => win32_cua::clipboard_read(),
        "clipboard_write" => {
            let text = args.get("text").and_then(|v| v.as_str()).unwrap_or("");
            win32_cua::clipboard_write(text)
        }
        "memory_save" => {
            let k = args.get("key").and_then(|v| v.as_str()).unwrap_or("");
            let v = args.get("value").and_then(|v| v.as_str()).unwrap_or("");
            save_memory(k, v)
        }
        "memory_list" => json!({ "ok": true, "memories": list_memories() }),
        "memory_delete" => {
            let k = args.get("key").and_then(|v| v.as_str()).unwrap_or("");
            delete_memory(k)
        }
        "install_skill" => {
            let src = args.get("source").and_then(|v| v.as_str()).unwrap_or("");
            install_skill(client, src, work_dir).await
        }
        "load_skill" => {
            let n = args.get("name").and_then(|v| v.as_str()).unwrap_or("");
            load_installed_skill(n)
        }
        "web_fetch" => {
            let u = args.get("url").and_then(|v| v.as_str()).unwrap_or("");
            web_fetch(client, u).await
        }
        other => json!({ "ok": false, "error": format!("Unknown tool: {other}") }),
    }
}
