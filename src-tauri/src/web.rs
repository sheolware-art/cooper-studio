use serde::Serialize;
use std::process::Stdio;

const MAX_BYTES: usize = 4 * 1024 * 1024;
const MARK: &str = "\u{1}COOPER-WEB\u{1}";

#[derive(Serialize)]
pub struct Page {
    status: u16,
    content_type: String,
    url: String,
    body: String,
    truncated: bool,
}

fn valid(url: &str) -> bool {
    (url.starts_with("https://") || url.starts_with("http://")) && url.len() < 4000 && !url.chars().any(|c| c.is_whitespace() || c.is_control())
}

pub(crate) fn read(url: &str) -> Result<Page, String> {
    if !valid(url) {
        return Err("Only http:// and https:// addresses can be read".into());
    }
    let out = crate::fetch::command("curl")
        .args([
            "-sL", "--compressed", "--max-time", "30", "--max-redirs", "8", "--max-filesize", &(MAX_BYTES * 4).to_string(),
            "-A", "Mozilla/5.0 (X11; Linux x86_64) CooperStudio/1.0",
            "-H", "accept: text/html,application/xhtml+xml,text/plain,application/json;q=0.9,*/*;q=0.5",
            "-w", &format!("{MARK}%{{http_code}}\n%{{content_type}}\n%{{url_effective}}"),
            url,
        ])
        .stdin(Stdio::null())
        .stderr(Stdio::piped())
        .output()
        .map_err(|e| format!("curl could not run: {e}"))?;
    let raw = out.stdout;
    let mark = MARK.as_bytes();
    let at = raw.windows(mark.len()).rposition(|w| w == mark).ok_or_else(|| {
        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
        if err.is_empty() { "The page could not be read".to_string() } else { format!("The page could not be read: {err}") }
    })?;
    let tail = String::from_utf8_lossy(&raw[at + mark.len()..]).to_string();
    let mut lines = tail.lines();
    let status: u16 = lines.next().unwrap_or("0").trim().parse().unwrap_or(0);
    let content_type = lines.next().unwrap_or_default().trim().to_string();
    let final_url = lines.next().unwrap_or(url).trim().to_string();
    if status == 0 {
        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(if err.is_empty() { "Could not reach that address".into() } else { format!("Could not reach that address: {err}") });
    }
    let mut body = &raw[..at];
    let truncated = body.len() > MAX_BYTES;
    if truncated {
        body = &body[..MAX_BYTES];
    }
    Ok(Page { status, content_type, url: final_url, body: String::from_utf8_lossy(body).to_string(), truncated })
}

#[tauri::command]
pub async fn web_read(url: String) -> Result<Page, String> {
    tauri::async_runtime::spawn_blocking(move || read(&url)).await.map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_web_addresses() {
        assert!(valid("https://docs.rs/serde"));
        assert!(valid("http://127.0.0.1:8080/a?b=c"));
        assert!(!valid("file:///etc/passwd"));
        assert!(!valid("ftp://x"));
        assert!(!valid("https://a b"));
        assert!(read("file:///etc/passwd").is_err());
    }
}
