use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Share %APPDATA%\Hermes Sunset so existing chats, memories, and skills carry over seamlessly.
pub fn data_dir() -> PathBuf {
    let base = dirs::config_dir()
        .or_else(dirs::home_dir)
        .unwrap_or_else(|| PathBuf::from("."));
    let dir = base.join("Hermes Sunset");
    let _ = fs::create_dir_all(&dir);
    dir
}

pub fn sessions_file() -> PathBuf {
    data_dir().join("sessions.json")
}

pub fn memory_file() -> PathBuf {
    data_dir().join("memories.json")
}

pub fn skills_dir() -> PathBuf {
    let d = data_dir().join("skills");
    let _ = fs::create_dir_all(&d);
    d
}

pub fn load_sessions() -> Option<Value> {
    let f = sessions_file();
    if !f.exists() {
        return None;
    }
    let raw = fs::read_to_string(f).ok()?;
    let val: Value = serde_json::from_str(&raw).ok()?;
    if val.is_array() {
        Some(val)
    } else {
        None
    }
}

pub fn save_sessions(sessions: &Value) -> bool {
    let Ok(text) = serde_json::to_string(sessions) else {
        return false;
    };
    fs::write(sessions_file(), text).is_ok()
}

/// One-time helper: recover existing Electron settings from Chromium LevelDB if present.
pub fn import_legacy_electron_settings() -> Option<Value> {
    let ldb_dir = data_dir().join("Local Storage").join("leveldb");
    let entries = fs::read_dir(ldb_dir).ok()?;
    let mut files: Vec<PathBuf> = entries
        .filter_map(|e| e.ok().map(|x| x.path()))
        .filter(|p| {
            matches!(
                p.extension().and_then(|s| s.to_str()),
                Some("ldb") | Some("log")
            )
        })
        .collect();
    files.sort();

    let needle = b"hermes_sunset_settings_v1";
    let mut latest: Option<Value> = None;

    for f in files {
        let Ok(bytes) = fs::read(&f) else { continue };
        let mut pos = 0;
        while let Some(idx) = bytes[pos..]
            .windows(needle.len())
            .position(|w| w == needle)
        {
            let start = pos + idx + needle.len();
            let slice = &bytes[start..bytes.len().min(start + 8192)];
            if let Some(brace) = slice.iter().position(|&b| b == b'{') {
                // Find matching closing brace with basic string awareness
                let mut depth = 0i32;
                let mut in_str = false;
                let mut esc = false;
                let mut end = None;
                for (i, &b) in slice[brace..].iter().enumerate() {
                    if in_str {
                        if esc {
                            esc = false;
                        } else if b == b'\\' {
                            esc = true;
                        } else if b == b'"' {
                            in_str = false;
                        }
                    } else {
                        match b {
                            b'"' => in_str = true,
                            b'{' => depth += 1,
                            b'}' => {
                                depth -= 1;
                                if depth == 0 {
                                    end = Some(brace + i + 1);
                                    break;
                                }
                            }
                            _ => {}
                        }
                    }
                }
                if let Some(end_idx) = end {
                    if let Ok(s) = std::str::from_utf8(&slice[brace..end_idx]) {
                        if let Ok(v) = serde_json::from_str::<Value>(s) {
                            if v.is_object() {
                                latest = Some(v);
                            }
                        }
                    }
                }
            }
            pos = start;
        }
    }
    latest
}

// ============================================================================
// PERSISTENT MEMORIES
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MemoryItem {
    pub key: String,
    pub value: String,
    #[serde(rename = "updatedAt")]
    pub updated_at: u64,
}

pub fn list_memories() -> Vec<MemoryItem> {
    let f = memory_file();
    let Ok(raw) = fs::read_to_string(f) else {
        return Vec::new();
    };
    serde_json::from_str(&raw).unwrap_or_default()
}

pub fn save_memory(key: &str, value: &str) -> Value {
    let k = key.trim();
    let v = value.trim();
    if k.is_empty() || v.is_empty() {
        return json!({ "ok": false, "error": "Both key and value are required" });
    }
    let mut list = list_memories();
    let item = MemoryItem {
        key: k.to_string(),
        value: v.to_string(),
        updated_at: now_ms(),
    };
    if let Some(idx) = list.iter().position(|m| m.key.eq_ignore_ascii_case(k)) {
        list[idx] = item.clone();
    } else {
        list.insert(0, item.clone());
    }
    if let Ok(text) = serde_json::to_string_pretty(&list) {
        let _ = fs::write(memory_file(), text);
    }
    json!({ "ok": true, "memory": item, "count": list.len() })
}

pub fn delete_memory(key: &str) -> Value {
    let k = key.trim().to_lowercase();
    let list = list_memories();
    let before = list.len();
    let next: Vec<MemoryItem> = list
        .into_iter()
        .filter(|m| m.key.to_lowercase() != k)
        .collect();
    let deleted = before.saturating_sub(next.len());
    if let Ok(text) = serde_json::to_string_pretty(&next) {
        let _ = fs::write(memory_file(), text);
    }
    json!({ "ok": true, "deleted": deleted, "count": next.len() })
}

// ============================================================================
// SKILL.MD INSTALLER & PERSISTENCE
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SkillRecord {
    pub id: String,
    pub slug: String,
    pub name: String,
    pub description: String,
    pub prompt: String,
    #[serde(default)]
    pub raw: String,
    #[serde(default)]
    pub source: String,
    #[serde(default)]
    pub enabled: bool,
    #[serde(rename = "installedAt", default)]
    pub installed_at: u64,
}

fn looks_like_html(s: &str) -> bool {
    let t = s.trim_start().to_ascii_lowercase();
    t.starts_with("<!doctype html") || t.starts_with("<html")
}

/// Convert github.com/<owner>/<repo>/blob/<branch>/<path> to raw.githubusercontent.com
fn normalize_skill_url(url: &str) -> String {
    let re = Regex::new(r"^https?://github\.com/([^/]+)/([^/]+)/blob/(.+)$").unwrap();
    if let Some(caps) = re.captures(url) {
        return format!(
            "https://raw.githubusercontent.com/{}/{}/{}",
            &caps[1], &caps[2], &caps[3]
        );
    }
    url.to_string()
}

pub fn parse_skill_markdown(raw: &str, fallback_name: &str) -> SkillRecord {
    let text = raw.trim();
    let mut name = fallback_name.to_string();
    let mut description = "Installed custom SKILL.md".to_string();
    let mut body = text.to_string();

    let fm_re = Regex::new(r"(?s)^---\r?\n(.*?)\r?\n---\r?\n?(.*)$").unwrap();
    if let Some(caps) = fm_re.captures(text) {
        let fm = &caps[1];
        body = caps[2].trim().to_string();
        let name_re = Regex::new(r#"(?m)^name:\s*["']?(.+?)["']?\s*$"#).unwrap();
        let desc_re = Regex::new(r#"(?m)^description:\s*["']?(.+?)["']?\s*$"#).unwrap();
        if let Some(c) = name_re.captures(fm) {
            name = c[1].trim().to_string();
        }
        if let Some(c) = desc_re.captures(fm) {
            description = c[1].trim().to_string();
        }
    } else {
        let h1_re = Regex::new(r"(?m)^#\s+(.+)$").unwrap();
        if let Some(c) = h1_re.captures(text) {
            name = c[1].trim().to_string();
        }
    }

    let slug_re = Regex::new(r"[^a-z0-9\-_]+").unwrap();
    let slug = slug_re
        .replace_all(&name.to_lowercase(), "-")
        .trim_matches('-')
        .to_string();
    let slug = if slug.is_empty() {
        format!("skill-{}", now_ms())
    } else {
        slug
    };

    SkillRecord {
        id: format!("custom:{slug}"),
        slug,
        name,
        description,
        prompt: body,
        raw: text.to_string(),
        source: String::new(),
        enabled: false,
        installed_at: now_ms(),
    }
}

pub fn list_installed_skills() -> Vec<SkillRecord> {
    let dir = skills_dir();
    let mut out = Vec::new();
    if let Ok(entries) = fs::read_dir(dir) {
        for e in entries.flatten() {
            let p = e.path();
            if p.extension().and_then(|s| s.to_str()) != Some("json") {
                continue;
            }
            if let Ok(raw) = fs::read_to_string(&p) {
                if let Ok(rec) = serde_json::from_str::<SkillRecord>(&raw) {
                    if !rec.id.is_empty() && !rec.name.is_empty() {
                        out.push(rec);
                    }
                }
            }
        }
    }
    out.sort_by(|a, b| b.installed_at.cmp(&a.installed_at));
    out
}

pub fn resolve_target_path(target_path: &str, work_dir: &str) -> PathBuf {
    let home = dirs::home_dir().unwrap_or_else(|| PathBuf::from("."));
    let base = if work_dir.trim().is_empty() {
        home.clone()
    } else {
        PathBuf::from(work_dir)
    };
    if target_path.trim().is_empty() {
        return base;
    }
    let expanded = if target_path == "~" {
        home.to_string_lossy().to_string()
    } else if let Some(rest) = target_path
        .strip_prefix("~/")
        .or_else(|| target_path.strip_prefix("~\\"))
    {
        home.join(rest).to_string_lossy().to_string()
    } else {
        target_path.to_string()
    };
    let p = PathBuf::from(&expanded);
    if p.is_absolute() {
        p
    } else {
        base.join(p)
    }
}

pub async fn install_skill(
    client: &reqwest::Client,
    source: &str,
    work_dir: &str,
) -> Value {
    let src = source.trim();
    if src.is_empty() {
        return json!({ "ok": false, "error": "Provide a local SKILL.md path or an http(s):// URL" });
    }

    let (raw, fallback_name) = if src.starts_with("http://") || src.starts_with("https://") {
        let fetch_url = normalize_skill_url(src);
        let resp = match client
            .get(&fetch_url)
            .timeout(std::time::Duration::from_secs(15))
            .send()
            .await
        {
            Ok(r) => r,
            Err(e) => return json!({ "ok": false, "error": e.to_string() }),
        };
        if !resp.status().is_success() {
            return json!({ "ok": false, "error": format!("HTTP {} fetching {}", resp.status().as_u16(), fetch_url) });
        }
        let body = match resp.text().await {
            Ok(t) => t,
            Err(e) => return json!({ "ok": false, "error": e.to_string() }),
        };
        if looks_like_html(&body) {
            return json!({
                "ok": false,
                "error": "URL returned an HTML webpage instead of raw SKILL.md markdown. Use the raw file URL."
            });
        }
        let fname = url::Url::parse(&fetch_url)
            .ok()
            .and_then(|u| {
                Path::new(u.path())
                    .file_stem()
                    .map(|s| s.to_string_lossy().to_string())
            })
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "web-skill".to_string());
        (body, fname)
    } else {
        let mut full = resolve_target_path(src, work_dir);
        if full.is_dir() {
            full = full.join("SKILL.md");
        }
        if !full.exists() {
            return json!({ "ok": false, "error": format!("SKILL.md not found at {}", full.display()) });
        }
        let body = match fs::read_to_string(&full) {
            Ok(t) => t,
            Err(e) => return json!({ "ok": false, "error": e.to_string() }),
        };
        let fname = full
            .parent()
            .and_then(|p| p.file_name())
            .or_else(|| full.file_stem())
            .map(|s| s.to_string_lossy().to_string())
            .unwrap_or_else(|| "custom-skill".to_string());
        (body, fname)
    };

    let mut record = parse_skill_markdown(&raw, &fallback_name);
    record.source = src.to_string();
    record.enabled = false;
    record.installed_at = now_ms();

    let file = skills_dir().join(format!("{}.json", record.slug));
    if let Ok(text) = serde_json::to_string_pretty(&record) {
        if let Err(e) = fs::write(file, text) {
            return json!({ "ok": false, "error": e.to_string() });
        }
    }
    json!({ "ok": true, "skill": record })
}

pub fn load_installed_skill(name: &str) -> Value {
    let q = name.trim().to_lowercase();
    if q.is_empty() {
        return json!({ "ok": false, "error": "Provide a skill name or slug" });
    }
    let all = list_installed_skills();
    let found = all.iter().find(|s| {
        s.slug.to_lowercase() == q
            || s.name.to_lowercase() == q
            || s.id.to_lowercase() == q
            || s.name.to_lowercase().contains(&q)
            || s.slug.to_lowercase().contains(&q)
    });
    match found {
        Some(m) => json!({
            "ok": true,
            "name": m.name,
            "description": m.description,
            "instructions": m.prompt,
        }),
        None => {
            let names: Vec<String> = all.iter().map(|s| s.name.clone()).collect();
            json!({
                "ok": false,
                "error": format!("Skill \"{}\" not found. Available: {}", name, if names.is_empty() { "none".to_string() } else { names.join(", ") })
            })
        }
    }
}

pub fn toggle_installed_skill(id: &str, enabled: bool) -> Value {
    let dir = skills_dir();
    if let Ok(entries) = fs::read_dir(dir) {
        for e in entries.flatten() {
            let fp = e.path();
            if fp.extension().and_then(|s| s.to_str()) != Some("json") {
                continue;
            }
            if let Ok(raw) = fs::read_to_string(&fp) {
                if let Ok(mut rec) = serde_json::from_str::<SkillRecord>(&raw) {
                    if rec.id == id {
                        rec.enabled = enabled;
                        if let Ok(text) = serde_json::to_string_pretty(&rec) {
                            let _ = fs::write(&fp, text);
                        }
                        return json!({ "ok": true, "skill": rec });
                    }
                }
            }
        }
    }
    json!({ "ok": false, "error": "Skill not found" })
}

pub fn delete_installed_skill(id: &str) -> Value {
    let dir = skills_dir();
    if let Ok(entries) = fs::read_dir(dir) {
        for e in entries.flatten() {
            let fp = e.path();
            if fp.extension().and_then(|s| s.to_str()) != Some("json") {
                continue;
            }
            if let Ok(raw) = fs::read_to_string(&fp) {
                if let Ok(rec) = serde_json::from_str::<SkillRecord>(&raw) {
                    if rec.id == id || rec.slug == id {
                        let _ = fs::remove_file(&fp);
                        return json!({ "ok": true });
                    }
                }
            }
        }
    }
    json!({ "ok": false, "error": "Skill not found" })
}
