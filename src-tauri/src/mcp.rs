use serde::Serialize;
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Mutex;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};

struct Proc {
    stdin: ChildStdin,
    child: Child,
}

#[derive(Default)]
pub struct Mcp {
    next: AtomicU32,
    map: Mutex<HashMap<u32, Proc>>,
}

const EMPTY: &str = "{\n  \"mcpServers\": {}\n}\n";

#[tauri::command]
pub fn mcp_config_path() -> Result<String, String> {
    let path = crate::secrets::data("mcp.json").ok_or("The app data folder is not ready")?;
    if !path.exists() {
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        }
        std::fs::write(&path, EMPTY).map_err(|e| e.to_string())?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600));
        }
    }
    Ok(path.to_string_lossy().into())
}

fn resolve(command: &str) -> PathBuf {
    if Path::new(command).is_absolute() || command.contains('/') || command.contains('\\') {
        return PathBuf::from(command);
    }
    crate::lsp::find(command).unwrap_or_else(|| PathBuf::from(command))
}

#[tauri::command]
pub fn mcp_spawn(app: AppHandle, state: State<'_, Mcp>, command: String, args: Vec<String>, env: Option<HashMap<String, String>>, cwd: Option<String>, on_message: Channel<String>) -> Result<u32, String> {
    let program = resolve(&command);
    let mut cmd = Command::new(&program);
    cmd.args(&args).env("PATH", crate::lsp::path_for_children()).envs(env.unwrap_or_default()).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    if let Some(dir) = cwd.filter(|d| Path::new(d).is_dir()) {
        cmd.current_dir(dir);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    let mut child = cmd.spawn().map_err(|e| format!("{command} could not start: {e}"))?;
    let stdout = child.stdout.take().ok_or("no stdout")?;
    let stderr = child.stderr.take().ok_or("no stderr")?;
    let stdin = child.stdin.take().ok_or("no stdin")?;
    let id = state.next.fetch_add(1, Ordering::Relaxed) + 1;
    state.map.lock().unwrap().insert(id, Proc { stdin, child });
    let tail = std::sync::Arc::new(Mutex::new(String::new()));
    let err_tail = tail.clone();
    std::thread::spawn(move || {
        let mut reader = BufReader::new(stderr);
        let mut line = String::new();
        while reader.read_line(&mut line).map(|n| n > 0).unwrap_or(false) {
            let mut t = err_tail.lock().unwrap();
            t.push_str(&line);
            if t.len() > 4000 {
                let cut = t.len() - 4000;
                let at = (cut..t.len()).find(|i| t.is_char_boundary(*i)).unwrap_or(t.len());
                t.drain(..at);
            }
            line.clear();
        }
    });
    std::thread::spawn(move || {
        let mut reader = BufReader::new(stdout);
        let mut buf = Vec::new();
        loop {
            buf.clear();
            match reader.read_until(b'\n', &mut buf) {
                Ok(0) | Err(_) => break,
                Ok(_) => {
                    let line = String::from_utf8_lossy(&buf).trim().to_string();
                    if line.starts_with('{') && on_message.send(line).is_err() {
                        break;
                    }
                }
            }
        }
        let proc = app.state::<Mcp>().map.lock().unwrap().remove(&id);
        let code = proc.and_then(|mut p| p.child.wait().ok()).and_then(|s| s.code());
        let stderr = tail.lock().unwrap().clone();
        let _ = on_message.send(serde_json::json!({ "cooperExit": code, "stderr": stderr }).to_string());
    });
    Ok(id)
}

#[tauri::command]
pub fn mcp_send(state: State<'_, Mcp>, id: u32, message: String) -> Result<(), String> {
    let mut map = state.map.lock().unwrap();
    let p = map.get_mut(&id).ok_or("The MCP server is not running")?;
    p.stdin.write_all(message.trim_end().as_bytes()).and_then(|_| p.stdin.write_all(b"\n")).and_then(|_| p.stdin.flush()).map_err(|_| "The MCP server closed its input".to_string())
}

#[tauri::command]
pub fn mcp_stop(state: State<'_, Mcp>, id: u32) {
    if let Some(mut p) = state.map.lock().unwrap().remove(&id) {
        let _ = p.child.kill();
        std::thread::spawn(move || {
            let _ = p.child.wait();
        });
    }
}

#[tauri::command]
pub fn mcp_interrupt(state: State<'_, Mcp>, id: u32) -> Result<(), String> {
    let map = state.map.lock().unwrap();
    let p = map.get(&id).ok_or("The process is not running")?;
    let pid = p.child.id();
    if cfg!(windows) {
        return Err("Interrupting is not available on Windows; restart instead".into());
    }
    Command::new("kill").args(["-INT", &pid.to_string()]).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).status().map_err(|e| e.to_string())?;
    Ok(())
}

pub fn stop_all(app: &AppHandle) {
    let all: Vec<Proc> = app.state::<Mcp>().map.lock().unwrap().drain().map(|(_, p)| p).collect();
    for mut p in all {
        let _ = p.child.kill();
    }
}

#[derive(Serialize)]
pub struct HttpReply {
    status: u16,
    auth: String,
    session: String,
    messages: Vec<String>,
    text: String,
}

fn parse_reply(head: &str, body: &str) -> HttpReply {
    let mut status = 0;
    let mut session = String::new();
    let mut kind = String::new();
    let mut auth = String::new();
    for line in head.lines() {
        if let Some(rest) = line.strip_prefix("HTTP/") {
            status = rest.split_whitespace().nth(1).and_then(|c| c.parse().ok()).unwrap_or(0);
            session.clear();
            kind.clear();
            auth.clear();
        } else if let Some((k, v)) = line.split_once(':') {
            match k.trim().to_ascii_lowercase().as_str() {
                "mcp-session-id" => session = v.trim().to_string(),
                "content-type" => kind = v.trim().to_ascii_lowercase(),
                "www-authenticate" => auth = v.trim().to_string(),
                _ => {}
            }
        }
    }
    let messages = if kind.starts_with("text/event-stream") {
        let mut out = Vec::new();
        let mut data = String::new();
        for line in body.lines().chain(std::iter::once("")) {
            if let Some(d) = line.strip_prefix("data:") {
                if !data.is_empty() {
                    data.push('\n');
                }
                data.push_str(d.strip_prefix(' ').unwrap_or(d));
            } else if line.trim().is_empty() && !data.is_empty() {
                out.push(std::mem::take(&mut data));
            }
        }
        out
    } else if body.trim_start().starts_with('{') || body.trim_start().starts_with('[') {
        vec![body.trim().to_string()]
    } else {
        vec![]
    };
    HttpReply { status, auth, session, messages, text: body.chars().take(400).collect() }
}

#[tauri::command]
pub async fn mcp_http(url: String, body: String, headers: Option<HashMap<String, String>>, session: Option<String>, oauth: Option<bool>) -> Result<HttpReply, String> {
    if !(url.starts_with("https://") || url.starts_with("http://127.0.0.1") || url.starts_with("http://localhost") || url.starts_with("http://[::1]")) {
        return Err("MCP servers on the internet must use https://".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let dir = std::env::temp_dir().join(format!("cooper-mcp-{}-{}", std::process::id(), std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0)));
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let head_file = dir.join("head");
        let body_file = dir.join("body");
        std::fs::write(&body_file, &body).map_err(|e| e.to_string())?;
        let mut lines = vec!["content-type: application/json".to_string(), "accept: application/json, text/event-stream".to_string()];
        if let Some(s) = session.filter(|s| !s.is_empty()) {
            lines.push(format!("mcp-session-id: {s}"));
        }
        let headers = headers.unwrap_or_default();
        if oauth == Some(true) && !headers.keys().any(|k| k.eq_ignore_ascii_case("authorization")) {
            if let Some(token) = crate::oauth::bearer(&url) {
                lines.push(format!("authorization: Bearer {token}"));
            }
        }
        for (k, v) in headers {
            if k.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') && !v.contains(['\r', '\n']) {
                lines.push(format!("{k}: {v}"));
            }
        }
        let mut child = crate::fetch::command("curl")
            .args(["-sS", "-X", "POST", "--max-time", "300", "-H", "@-", "-D"])
            .arg(&head_file)
            .arg("--data-binary")
            .arg(format!("@{}", body_file.to_string_lossy()))
            .arg(&url)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("curl could not start: {e}"))?;
        if let Some(mut stdin) = child.stdin.take() {
            let _ = stdin.write_all((lines.join("\n") + "\n").as_bytes());
        }
        let mut out = String::new();
        let mut err = String::new();
        if let Some(mut o) = child.stdout.take() {
            let _ = o.read_to_string(&mut out);
        }
        if let Some(mut e) = child.stderr.take() {
            let _ = e.read_to_string(&mut err);
        }
        let ok = child.wait().map(|s| s.success()).unwrap_or(false);
        let head = std::fs::read_to_string(&head_file).unwrap_or_default();
        let _ = std::fs::remove_dir_all(&dir);
        if !ok && head.is_empty() {
            return Err(format!("Could not reach {url}: {}", err.trim()));
        }
        Ok(parse_reply(&head, &out))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn replies_are_read_from_json_and_event_streams() {
        let r = parse_reply("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nMcp-Session-Id: abc\r\n", "{\"jsonrpc\":\"2.0\",\"id\":1}");
        assert_eq!((r.status, r.session.as_str(), r.messages.len()), (200, "abc", 1));
        let r = parse_reply("HTTP/1.1 100 Continue\r\n\r\nHTTP/2 200\r\ncontent-type: text/event-stream\r\n", "event: message\ndata: {\"id\":1}\n\ndata: {\"id\":2,\ndata: \"x\":1}\n\n");
        assert_eq!(r.status, 200);
        assert_eq!(r.messages, vec!["{\"id\":1}".to_string(), "{\"id\":2,\n\"x\":1}".to_string()]);
        let r = parse_reply("HTTP/1.1 202 Accepted\r\n", "");
        assert_eq!((r.status, r.messages.len()), (202, 0));
    }
}
