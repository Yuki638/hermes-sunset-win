use futures_util::StreamExt;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::Duration;
use tauri::ipc::Channel;
use tokio::sync::oneshot;

pub struct StreamRegistry {
    pub client: reqwest::Client,
    pub cancels: Mutex<HashMap<String, oneshot::Sender<()>>>,
}

impl StreamRegistry {
    pub fn new() -> Self {
        let client = reqwest::Client::builder()
            .pool_max_idle_per_host(8)
            .tcp_keepalive(Duration::from_secs(30))
            .connect_timeout(Duration::from_secs(20))
            .build()
            .expect("failed to build reqwest client");
        Self {
            client,
            cancels: Mutex::new(HashMap::new()),
        }
    }

    pub fn abort(&self, stream_id: &str) {
        if let Ok(mut map) = self.cancels.lock() {
            if let Some(tx) = map.remove(stream_id) {
                let _ = tx.send(());
            }
        }
    }
}

pub async fn fetch_http(
    client: &reqwest::Client,
    url: &str,
    method: &str,
    headers: HashMap<String, String>,
    body: Option<String>,
    timeout_ms: u64,
) -> Value {
    let m = reqwest::Method::from_bytes(method.as_bytes()).unwrap_or(reqwest::Method::GET);
    let mut req = client
        .request(m, url)
        .timeout(Duration::from_millis(timeout_ms.clamp(1000, 120000)));
    for (k, v) in headers {
        req = req.header(&k, &v);
    }
    if let Some(b) = body {
        req = req.body(b);
    }
    match req.send().await {
        Ok(res) => {
            let status = res.status().as_u16();
            let ok = res.status().is_success();
            let content_type = res
                .headers()
                .get(reqwest::header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok())
                .unwrap_or("")
                .to_string();
            let text = res.text().await.unwrap_or_default();
            json!({
                "ok": ok,
                "status": status,
                "contentType": content_type,
                "body": text,
            })
        }
        Err(e) => json!({
            "ok": false,
            "status": 0,
            "error": e.to_string(),
        }),
    }
}

pub async fn stream_chat(
    registry: &StreamRegistry,
    stream_id: String,
    url: String,
    headers: HashMap<String, String>,
    body: String,
    on_event: Channel<Value>,
) -> Value {
    let (cancel_tx, mut cancel_rx) = oneshot::channel::<()>();
    if let Ok(mut map) = registry.cancels.lock() {
        map.insert(stream_id.clone(), cancel_tx);
    }

    let cleanup = || {
        if let Ok(mut map) = registry.cancels.lock() {
            map.remove(&stream_id);
        }
    };

    let mut req = registry.client.post(&url).body(body);
    for (k, v) in headers {
        req = req.header(&k, &v);
    }

    let res = tokio::select! {
        _ = &mut cancel_rx => {
            cleanup();
            return json!({ "ok": false, "aborted": true });
        }
        r = req.send() => match r {
            Ok(resp) => resp,
            Err(e) => {
                cleanup();
                return json!({ "ok": false, "status": 0, "error": e.to_string() });
            }
        }
    };

    let status = res.status().as_u16();
    if !res.status().is_success() {
        let err_body = res.text().await.unwrap_or_default();
        cleanup();
        return json!({ "ok": false, "status": status, "body": err_body });
    }

    let content_type = res
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_lowercase();

    // Non-streaming JSON response
    if content_type.contains("application/json") {
        let text = res.text().await.unwrap_or_default();
        cleanup();
        if let Ok(json_val) = serde_json::from_str::<Value>(&text) {
            let choice = json_val.get("choices").and_then(|c| c.get(0));
            let msg = choice.and_then(|c| c.get("message"));
            let finish_reason = choice
                .and_then(|c| c.get("finish_reason"))
                .and_then(|f| f.as_str())
                .map(|s| s.to_string());
            let content = msg
                .and_then(|m| m.get("content"))
                .and_then(|c| c.as_str())
                .unwrap_or("")
                .to_string();
            let reasoning = msg
                .and_then(|m| m.get("reasoning_content").or_else(|| m.get("reasoning")))
                .and_then(|r| r.as_str())
                .unwrap_or("")
                .to_string();
            let tool_calls = msg
                .and_then(|m| m.get("tool_calls"))
                .cloned()
                .unwrap_or_else(|| json!([]));
            let tokens = json_val
                .get("usage")
                .and_then(|u| u.get("total_tokens"))
                .and_then(|t| t.as_u64())
                .unwrap_or(0);
            if !reasoning.is_empty() {
                let _ = on_event.send(json!({ "type": "reasoning", "text": reasoning }));
            }
            if !content.is_empty() {
                let _ = on_event.send(json!({ "type": "text", "text": content }));
            }
            let truncated = finish_reason.as_deref() == Some("length");
            return json!({
                "ok": true,
                "text": content,
                "reasoning": reasoning,
                "toolCalls": tool_calls,
                "tokens": tokens,
                "finishReason": finish_reason,
                "truncated": truncated,
            });
        }
        return json!({ "ok": false, "status": status, "error": "Invalid JSON response" });
    }

    struct SseState {
        full_text: String,
        full_reasoning: String,
        total_tokens: u64,
        received_done: bool,
        finish_reason: Option<String>,
        sse_error: Option<String>,
        tc_map: std::collections::BTreeMap<u64, Value>,
    }

    impl SseState {
        fn process_line(&mut self, line: &str, on_event: &Channel<Value>) {
            let trimmed = line.trim();
            let Some(rest) = trimmed.strip_prefix("data:") else {
                return;
            };
            let data = rest.trim();
            if data == "[DONE]" {
                self.received_done = true;
                return;
            }
            let Ok(v) = serde_json::from_str::<Value>(data) else {
                return;
            };
            if let Some(msg) = v.get("error").and_then(|e| e.get("message")).and_then(|m| m.as_str()) {
                self.sse_error = Some(msg.to_string());
                return;
            }
            if let Some(toks) = v
                .get("usage")
                .and_then(|u| u.get("total_tokens"))
                .and_then(|t| t.as_u64())
            {
                if toks > 0 {
                    self.total_tokens = toks;
                }
            }
            let Some(choice) = v.get("choices").and_then(|c| c.get(0)) else {
                return;
            };
            if let Some(fr) = choice.get("finish_reason").and_then(|f| f.as_str()) {
                if !fr.is_empty() {
                    self.finish_reason = Some(fr.to_string());
                }
            }
            let Some(delta) = choice.get("delta") else {
                return;
            };

            if let Some(r_delta) = delta
                .get("reasoning_content")
                .or_else(|| delta.get("reasoning"))
                .and_then(|r| r.as_str())
            {
                if !r_delta.is_empty() {
                    self.full_reasoning.push_str(r_delta);
                    let _ = on_event.send(json!({ "type": "reasoning", "text": r_delta }));
                }
            }

            if let Some(c_delta) = delta.get("content").and_then(|c| c.as_str()) {
                if !c_delta.is_empty() {
                    self.full_text.push_str(c_delta);
                    let _ = on_event.send(json!({ "type": "text", "text": c_delta }));
                }
            }

            if let Some(tcs) = delta.get("tool_calls").and_then(|t| t.as_array()) {
                for tc in tcs {
                    let idx = tc.get("index").and_then(|i| i.as_u64()).unwrap_or(0);
                    let entry = self.tc_map.entry(idx).or_insert_with(|| {
                        json!({
                            "id": tc.get("id").and_then(|s| s.as_str()).unwrap_or(""),
                            "type": "function",
                            "function": { "name": "", "arguments": "" }
                        })
                    });
                    if let Some(id) = tc.get("id").and_then(|s| s.as_str()) {
                        if !id.is_empty() {
                            entry["id"] = Value::String(id.to_string());
                        }
                    }
                    if entry["id"].as_str().unwrap_or("").is_empty() {
                        entry["id"] = Value::String(format!("call_{}_{}", crate::storage::now_ms(), idx));
                    }
                    if let Some(fn_obj) = tc.get("function") {
                        if let Some(name) = fn_obj.get("name").and_then(|s| s.as_str()) {
                            let cur = entry["function"]["name"].as_str().unwrap_or("").to_string();
                            entry["function"]["name"] = Value::String(format!("{cur}{name}"));
                        }
                        if let Some(args) = fn_obj.get("arguments").and_then(|s| s.as_str()) {
                            let cur = entry["function"]["arguments"].as_str().unwrap_or("").to_string();
                            entry["function"]["arguments"] = Value::String(format!("{cur}{args}"));
                        }
                    }
                }
            }
        }
    }

    // Native async SSE streaming
    let mut stream = res.bytes_stream();
    let mut byte_buf: Vec<u8> = Vec::new();
    let mut stream_dropped = false;
    let mut st = SseState {
        full_text: String::new(),
        full_reasoning: String::new(),
        total_tokens: 0,
        received_done: false,
        finish_reason: None,
        sse_error: None,
        tc_map: std::collections::BTreeMap::new(),
    };

    loop {
        let next = tokio::select! {
            _ = &mut cancel_rx => {
                cleanup();
                return json!({ "ok": false, "aborted": true });
            }
            item = stream.next() => item,
        };

        match next {
            Some(Ok(bytes)) => {
                byte_buf.extend_from_slice(&bytes);
                while let Some(pos) = byte_buf.iter().position(|&b| b == b'\n') {
                    let line_bytes: Vec<u8> = byte_buf.drain(..=pos).collect();
                    let line = String::from_utf8_lossy(&line_bytes);
                    st.process_line(&line, &on_event);
                    if st.sse_error.is_some() {
                        break;
                    }
                }
                if st.sse_error.is_some() {
                    break;
                }
            }
            Some(Err(e)) => {
                if !st.full_text.is_empty() || !st.full_reasoning.is_empty() {
                    stream_dropped = true;
                    break;
                } else {
                    cleanup();
                    return json!({ "ok": false, "status": 0, "error": e.to_string() });
                }
            }
            None => break,
        }
    }

    if !byte_buf.is_empty() && st.sse_error.is_none() {
        let tail = String::from_utf8_lossy(&byte_buf);
        st.process_line(&tail, &on_event);
    }

    cleanup();

    if let Some(err_msg) = st.sse_error {
        return json!({ "ok": false, "status": status, "error": err_msg });
    }

    let tool_calls: Vec<Value> = st
        .tc_map
        .into_values()
        .filter(|tc| !tc["function"]["name"].as_str().unwrap_or("").is_empty())
        .collect();

    let truncated = stream_dropped
        || st.finish_reason.as_deref() == Some("length")
        || (!st.received_done && st.finish_reason.is_none());

    json!({
        "ok": true,
        "text": st.full_text,
        "reasoning": st.full_reasoning,
        "toolCalls": tool_calls,
        "tokens": st.total_tokens,
        "finishReason": st.finish_reason,
        "truncated": truncated,
    })
}
