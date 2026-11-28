use serde_json::{json, Value};
use std::process::Stdio;
use std::time::{SystemTime, UNIX_EPOCH};

const MAX_BODY: u64 = 10 * 1024 * 1024;

fn valid_method(m: &str) -> bool {
    !m.is_empty() && m.len() <= 16 && m.chars().all(|c| c.is_ascii_uppercase())
}

fn valid_header(k: &str, v: &str) -> bool {
    !k.is_empty() && k.len() <= 200 && k.chars().all(|c| c.is_ascii_alphanumeric() || "-_.!#$%&'*+^`|~".contains(c)) && !v.contains(['\r', '\n'])
}

fn last_block(head: &str) -> (String, String, Vec<(String, String)>) {
    let mut version = String::new();
    let mut status_text = String::new();
    let mut headers = Vec::new();
    for line in head.lines() {
        let line = line.trim_end_matches('\r');
        if let Some(rest) = line.strip_prefix("HTTP/") {
            let mut parts = rest.splitn(3, ' ');
            version = format!("HTTP/{}", parts.next().unwrap_or(""));
            parts.next();
            status_text = parts.next().unwrap_or("").trim().to_string();
            headers.clear();
        } else if let Some((k, v)) = line.split_once(':') {
            if !k.trim().is_empty() {
                headers.push((k.trim().to_string(), v.trim().to_string()));
            }
        }
    }
    (version, status_text, headers)
}

#[tauri::command]
pub async fn http_send(method: String, url: String, headers: Vec<(String, String)>, body: Option<String>, timeout: Option<u64>) -> Result<Value, String> {
    let method = method.trim().to_ascii_uppercase();
    if !valid_method(&method) {
        return Err(format!("{method} is not an HTTP method"));
    }
    let url = url.trim().to_string();
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err("Only http:// and https:// addresses can be sent".into());
    }
    if let Some((k, _)) = headers.iter().find(|(k, v)| !valid_header(k, v)) {
        return Err(format!("The header \"{k}\" is not valid"));
    }
    tauri::async_runtime::spawn_blocking(move || {
        let dir = std::env::temp_dir().join(format!("cooper-rest-{}-{}", std::process::id(), SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0)));
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let head_file = dir.join("head");
        let out_file = dir.join("body");
        let hdr_file = dir.join("headers");
        let req_file = dir.join("request");
        let hdr_text: String = headers.iter().map(|(k, v)| format!("{k}: {v}\n")).collect();
        std::fs::write(&hdr_file, hdr_text).map_err(|e| e.to_string())?;
        let limit = timeout.unwrap_or(30).clamp(1, 300).to_string();
        let mut cmd = crate::fetch::command("curl");
        cmd.args(["-sS", "-X", &method, "--proto", "=http,https", "--proto-redir", "=http,https", "-L", "--max-redirs", "5", "--max-time", &limit, "--max-filesize", &MAX_BODY.to_string(), "-D"])
            .arg(&head_file)
            .arg("-o")
            .arg(&out_file)
            .args(["-w", "%{http_code} %{time_total} %{size_download} %{url_effective}", "-H"])
            .arg(format!("@{}", hdr_file.to_string_lossy()));
        if let Some(b) = body.as_ref().filter(|b| !b.is_empty()) {
            std::fs::write(&req_file, b).map_err(|e| e.to_string())?;
            cmd.arg("--data-binary").arg(format!("@{}", req_file.to_string_lossy()));
        }
        let out = cmd.arg("--").arg(&url).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).output().map_err(|e| format!("curl could not start: {e}"));
        let head = std::fs::read_to_string(&head_file).unwrap_or_default();
        let bytes = std::fs::read(&out_file).unwrap_or_default();
        let _ = std::fs::remove_dir_all(&dir);
        let out = out?;
        if !out.status.success() {
            let err = String::from_utf8_lossy(&out.stderr).lines().last().unwrap_or("").trim().to_string();
            return Err(match out.status.code() {
                Some(6) => format!("Could not find the server of {url}"),
                Some(7) => format!("Could not connect to {url}"),
                Some(28) => format!("No answer from {url} in {limit} s"),
                Some(35) | Some(60) => format!("The secure connection to {url} failed: {err}"),
                Some(47) => "The server redirected more than 5 times".to_string(),
                Some(63) => "The answer is larger than 10 MB".to_string(),
                _ => if err.is_empty() { "The request failed".to_string() } else { err },
            });
        }
        let w = String::from_utf8_lossy(&out.stdout).to_string();
        let mut parts = w.splitn(4, ' ');
        let status: u16 = parts.next().and_then(|s| s.parse().ok()).unwrap_or(0);
        let secs: f64 = parts.next().and_then(|s| s.parse().ok()).unwrap_or(0.0);
        let size: u64 = parts.next().and_then(|s| s.parse().ok()).unwrap_or(bytes.len() as u64);
        let effective = parts.next().unwrap_or(&url).trim().to_string();
        let (version, status_text, hs) = last_block(&head);
        let text = String::from_utf8(bytes.clone());
        Ok(json!({
            "status": status,
            "statusText": status_text,
            "version": version,
            "headers": hs,
            "body": text.as_ref().map(|t| t.as_str()).unwrap_or(""),
            "binary": text.is_err(),
            "size": size,
            "ms": (secs * 1000.0).round() as u64,
            "url": effective,
        }))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_last_answer_after_redirects() {
        let head = "HTTP/1.1 302 Found\r\nLocation: /b\r\n\r\nHTTP/2 200 \r\ncontent-type: application/json\r\nx-a: 1\r\n\r\n";
        let (v, t, h) = last_block(head);
        assert_eq!(v, "HTTP/2");
        assert_eq!(t, "");
        assert_eq!(h, vec![("content-type".to_string(), "application/json".to_string()), ("x-a".to_string(), "1".to_string())]);
        assert!(valid_method("PATCH"));
        assert!(!valid_method("get me"));
        assert!(valid_header("X-Token", "abc"));
        assert!(!valid_header("Bad Header", "x"));
        assert!(!valid_header("X", "a\r\nInjected: 1"));
    }
}
