use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::process::Stdio;
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

static LISTENERS: Mutex<Option<HashMap<u16, TcpListener>>> = Mutex::new(None);

fn allowed(url: &str) -> bool {
    url.starts_with("https://") || url.starts_with("http://127.0.0.1") || url.starts_with("http://localhost") || url.starts_with("http://[::1]")
}

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

#[derive(Serialize)]
pub struct Reply {
    status: u16,
    headers: HashMap<String, String>,
    body: String,
}

fn curl(method: &str, url: &str, headers: &HashMap<String, String>, body: Option<&str>) -> Result<Reply, String> {
    if !allowed(url) {
        return Err("Sign-in addresses must use https://".into());
    }
    let dir = std::env::temp_dir().join(format!("cooper-oauth-{}-{}", std::process::id(), SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0)));
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let head_file = dir.join("head");
    let mut lines: Vec<String> = Vec::new();
    for (k, v) in headers {
        if k.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') && !v.contains(['\r', '\n']) {
            lines.push(format!("{k}: {v}"));
        }
    }
    let mut cmd = crate::fetch::command("curl");
    cmd.args(["-sS", "-X", method, "--max-time", "60", "-H", "@-", "-D"]).arg(&head_file);
    let body_file = dir.join("body");
    if let Some(b) = body {
        std::fs::write(&body_file, b).map_err(|e| e.to_string())?;
        cmd.arg("--data-binary").arg(format!("@{}", body_file.to_string_lossy()));
    }
    cmd.arg(url).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = cmd.spawn().map_err(|e| format!("curl could not start: {e}"))?;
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
    let mut status = 0;
    let mut map = HashMap::new();
    for line in head.lines() {
        if let Some(rest) = line.strip_prefix("HTTP/") {
            status = rest.split_whitespace().nth(1).and_then(|c| c.parse().ok()).unwrap_or(0);
            map.clear();
        } else if let Some((k, v)) = line.split_once(':') {
            map.insert(k.trim().to_ascii_lowercase(), v.trim().to_string());
        }
    }
    Ok(Reply { status, headers: map, body: out })
}

fn form(pairs: &[(&str, &str)]) -> String {
    let enc = |s: &str| s.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect::<String>();
    pairs.iter().filter(|(_, v)| !v.is_empty()).map(|(k, v)| format!("{}={}", enc(k), enc(v))).collect::<Vec<_>>().join("&")
}

#[tauri::command]
pub async fn oauth_http(method: String, url: String, headers: Option<HashMap<String, String>>, body: Option<String>) -> Result<Reply, String> {
    tauri::async_runtime::spawn_blocking(move || curl(&method, &url, &headers.unwrap_or_default(), body.as_deref())).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn oauth_listen() -> Result<u16, String> {
    let l = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
    let port = l.local_addr().map_err(|e| e.to_string())?.port();
    LISTENERS.lock().unwrap().get_or_insert_with(HashMap::new).insert(port, l);
    Ok(port)
}

#[tauri::command]
pub fn oauth_open(url: String) -> Result<(), String> {
    if !url.starts_with("https://") && !url.starts_with("http://127.0.0.1") && !url.starts_with("http://localhost") {
        return Err("Only https sign-in pages can be opened".into());
    }
    if std::env::var("COOPER_OAUTH_TEST").is_ok() {
        let mut child = crate::fetch::command("curl").args(["-sL", "--max-time", "30", "-o"]).arg(if cfg!(windows) { "NUL" } else { "/dev/null" }).arg(&url).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn().map_err(|e| e.to_string())?;
        std::thread::spawn(move || {
            let _ = child.wait();
        });
        return Ok(());
    }
    #[cfg(target_os = "windows")]
    let mut cmd = std::process::Command::new("rundll32");
    #[cfg(target_os = "windows")]
    cmd.arg("url.dll,FileProtocolHandler");
    #[cfg(target_os = "macos")]
    let mut cmd = std::process::Command::new("open");
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    let mut cmd = std::process::Command::new("xdg-open");
    let mut child = cmd.arg(&url).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn().map_err(|e| format!("The browser could not be opened: {e}"))?;
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}

const DONE_PAGE: &str = "<!doctype html><meta charset=utf-8><title>Cooper Studio</title><body style=\"font:15px system-ui;background:#15121e;color:#ddd;display:grid;place-items:center;height:90vh\"><div><h2>You are signed in</h2><p>You can close this tab and go back to Cooper Studio.</p></div>";

#[tauri::command]
pub async fn oauth_wait(port: u16, timeout: Option<u64>) -> Result<String, String> {
    let listener = LISTENERS.lock().unwrap().get_or_insert_with(HashMap::new).remove(&port).ok_or("The sign-in listener is gone")?;
    tauri::async_runtime::spawn_blocking(move || {
        listener.set_nonblocking(true).map_err(|e| e.to_string())?;
        let limit = Duration::from_secs(timeout.unwrap_or(300).clamp(10, 900));
        let started = Instant::now();
        loop {
            match listener.accept() {
                Ok((mut stream, _)) => {
                    let _ = stream.set_nonblocking(false);
                    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
                    let mut buf = [0u8; 8192];
                    let n = stream.read(&mut buf).unwrap_or(0);
                    let req = String::from_utf8_lossy(&buf[..n]).to_string();
                    let target = req.lines().next().and_then(|l| l.split_whitespace().nth(1)).unwrap_or("").to_string();
                    if !target.starts_with("/callback") {
                        let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
                        continue;
                    }
                    let page = format!("HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{DONE_PAGE}", DONE_PAGE.len());
                    let _ = stream.write_all(page.as_bytes());
                    return Ok(target.split_once('?').map(|(_, q)| q.to_string()).unwrap_or_default());
                }
                Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                    if started.elapsed() > limit {
                        return Err("Sign-in was not finished in time".into());
                    }
                    std::thread::sleep(Duration::from_millis(100));
                }
                Err(e) => return Err(e.to_string()),
            }
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

fn account(server: &str) -> String {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in server.trim_end_matches('/').bytes() {
        h ^= b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    format!("mcp-oauth-{h:016x}")
}

fn save(server: &str, token: &Value, endpoint: &str, client: &str, previous_refresh: Option<&str>) -> Result<u64, String> {
    let access = token["access_token"].as_str().filter(|s| !s.is_empty()).ok_or("The sign-in server sent no access token")?;
    let expires = token["expires_in"].as_u64().unwrap_or(3600);
    let refresh = token["refresh_token"].as_str().or(previous_refresh).unwrap_or_default();
    let stored = json!({ "access_token": access, "refresh_token": refresh, "expires_at": now() + expires, "token_endpoint": endpoint, "client_id": client, "token_type": token["token_type"].as_str().unwrap_or("Bearer") });
    crate::secrets::set(&account(server), "Cooper Studio MCP sign-in", &stored.to_string()).ok_or("The sign-in could not be stored")?;
    Ok(expires)
}

#[tauri::command]
pub async fn mcp_oauth_finish(server: String, token_endpoint: String, client_id: String, code: String, verifier: String, redirect: String) -> Result<u64, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let body = form(&[("grant_type", "authorization_code"), ("code", &code), ("redirect_uri", &redirect), ("client_id", &client_id), ("code_verifier", &verifier), ("resource", &server)]);
        let headers = HashMap::from([("content-type".to_string(), "application/x-www-form-urlencoded".to_string()), ("accept".to_string(), "application/json".to_string())]);
        let r = curl("POST", &token_endpoint, &headers, Some(&body))?;
        let token: Value = serde_json::from_str(&r.body).unwrap_or(Value::Null);
        if r.status != 200 {
            return Err(format!("The sign-in server refused the code ({}): {}", r.status, token["error_description"].as_str().or(token["error"].as_str()).unwrap_or("")));
        }
        save(&server, &token, &token_endpoint, &client_id, None)
    })
    .await
    .map_err(|e| e.to_string())?
}

pub fn bearer(server: &str) -> Option<String> {
    let stored: Value = serde_json::from_str(&crate::secrets::get(&account(server))?).ok()?;
    let fresh = stored["expires_at"].as_u64().unwrap_or(0) > now() + 60;
    if fresh {
        return stored["access_token"].as_str().map(String::from);
    }
    let refresh = stored["refresh_token"].as_str().filter(|s| !s.is_empty())?;
    let endpoint = stored["token_endpoint"].as_str()?;
    let client = stored["client_id"].as_str().unwrap_or_default();
    let body = form(&[("grant_type", "refresh_token"), ("refresh_token", refresh), ("client_id", client), ("resource", server)]);
    let headers = HashMap::from([("content-type".to_string(), "application/x-www-form-urlencoded".to_string()), ("accept".to_string(), "application/json".to_string())]);
    let r = curl("POST", endpoint, &headers, Some(&body)).ok()?;
    if r.status != 200 {
        return None;
    }
    let token: Value = serde_json::from_str(&r.body).ok()?;
    save(server, &token, endpoint, client, Some(refresh)).ok()?;
    token["access_token"].as_str().map(String::from)
}

#[tauri::command]
pub fn mcp_oauth_signed_in(server: String) -> bool {
    crate::secrets::get(&account(&server)).is_some()
}

#[tauri::command]
pub fn mcp_oauth_clear(server: String) {
    crate::secrets::clear(&account(&server));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accounts_are_safe_names() {
        let a = account("https://mcp.example.com/sse/");
        assert_eq!(a, account("https://mcp.example.com/sse"));
        assert_ne!(a, account("https://mcp.example.com/other"));
        assert!(a.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'));
    }

    #[test]
    fn form_encoding() {
        assert_eq!(form(&[("a", "x y&z"), ("empty", ""), ("b", "ü")]), "a=x%20y%26z&b=%C3%BC");
    }
}
