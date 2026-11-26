use serde::Serialize;
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::ipc::Channel;

const STATUS_MARK: &str = "\u{1}COOPER_STATUS ";
const OUTPUT_CAP: usize = 120_000;

type Running = Mutex<HashMap<String, Arc<Mutex<Child>>>>;

fn running() -> &'static Running {
    static RUNNING: OnceLock<Running> = OnceLock::new();
    RUNNING.get_or_init(|| Mutex::new(HashMap::new()))
}

fn quote(value: &str) -> String {
    let mut out = String::with_capacity(value.len() + 2);
    out.push('"');
    for c in value.chars() {
        match c {
            '\\' => out.push_str("\\\\"),
            '"' => out.push_str("\\\""),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            _ => out.push(c),
        }
    }
    out.push('"');
    out
}

fn clean_header_value(v: &str) -> bool {
    v.chars().all(|c| c.is_ascii_alphanumeric() || "-_,.".contains(c))
}

pub(crate) fn ollama_base(base: Option<String>) -> Result<String, String> {
    let base = base.unwrap_or_else(|| "http://127.0.0.1:11434".into());
    let base = base.trim().trim_end_matches('/').to_string();
    let ok = (base.starts_with("http://") || base.starts_with("https://"))
        && base.chars().all(|c| c.is_ascii_alphanumeric() || "-_.:/[]%".contains(c));
    if ok {
        Ok(base)
    } else {
        Err("The Ollama address should look like http://127.0.0.1:11434".into())
    }
}

struct Target {
    url: String,
    config: String,
}

fn target(provider: &str, base: Option<String>, path: &str, beta: Option<&str>) -> Result<Target, String> {
    if !path.starts_with('/') || path.contains("..") || !path.chars().all(|c| c.is_ascii_alphanumeric() || "/-_?=&.:".contains(c)) {
        return Err("Bad request path".into());
    }
    if provider == "ollama" {
        return Ok(Target { url: format!("{}{}", ollama_base(base)?, path), config: "header = \"content-type: application/json\"\n".into() });
    }
    let p = crate::providers::find(provider).ok_or("Unknown provider")?;
    let key = crate::secrets::get(&p.account);
    let mut config = String::from("header = \"content-type: application/json\"\n");
    let header = |config: &mut String, h: String| config.push_str(&format!("header = {}\n", quote(&h)));
    match p.kind.as_str() {
        "anthropic" => {
            let key = key.ok_or_else(|| format!("Connect {} first", p.name))?;
            header(&mut config, format!("x-api-key: {key}"));
            header(&mut config, "anthropic-version: 2023-06-01".into());
            if let Some(b) = beta.filter(|b| !b.is_empty()) {
                if !clean_header_value(b) {
                    return Err("Bad beta header".into());
                }
                header(&mut config, format!("anthropic-beta: {b}"));
            }
        }
        "gemini" => {
            let key = key.ok_or_else(|| format!("Connect {} first", p.name))?;
            header(&mut config, format!("x-goog-api-key: {key}"));
        }
        _ => {
            match key {
                Some(k) => header(&mut config, format!("Authorization: Bearer {k}")),
                None if p.needs_key => return Err(format!("Connect {} first", p.name)),
                None => {}
            }
            if p.id == "openrouter" {
                header(&mut config, "X-Title: Cooper Studio".into());
            }
        }
    }
    let base = if p.custom { p.base.trim_end_matches('/').to_string() } else { crate::providers::rebase(&p.base) };
    Ok(Target { url: format!("{base}{path}"), config })
}

fn curl(extra: &[&str], url: &str) -> Command {
    let mut cmd = Command::new("curl");
    cmd.args(["-sS", "-N", "--no-buffer", "--connect-timeout", "15", "-K", "-", "-w"])
        .arg(format!("\n{STATUS_MARK}%{{http_code}}\n"))
        .args(extra)
        .arg(url)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    cmd
}

fn spawn_with_config(mut cmd: Command, config: String) -> Result<Child, String> {
    let mut child = cmd.spawn().map_err(|e| format!("curl is needed for AI requests: {e}"))?;
    if let Some(mut stdin) = child.stdin.take() {
        std::thread::spawn(move || {
            let _ = stdin.write_all(config.as_bytes());
        });
    }
    Ok(child)
}

fn register(id: &str, child: Child) -> Arc<Mutex<Child>> {
    let shared = Arc::new(Mutex::new(child));
    if let Ok(mut map) = running().lock() {
        map.insert(id.to_string(), shared.clone());
    }
    shared
}

fn unregister(id: &str) {
    if let Ok(mut map) = running().lock() {
        map.remove(id);
    }
}

fn finish(shared: &Arc<Mutex<Child>>) -> Option<i32> {
    loop {
        if let Ok(mut c) = shared.lock() {
            match c.try_wait() {
                Ok(Some(st)) => return st.code(),
                Ok(None) => {}
                Err(_) => return None,
            }
        }
        std::thread::sleep(Duration::from_millis(15));
    }
}

#[tauri::command]
pub async fn ai_stream(
    id: String,
    provider: String,
    base: Option<String>,
    path: String,
    body: String,
    beta: Option<String>,
    channel: Channel<String>,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let t = target(&provider, base, &path, beta.as_deref())?;
        let config = format!("{}data-binary = {}\n", t.config, quote(&body));
        let mut child = spawn_with_config(curl(&[], &t.url), config)?;
        let stdout = child.stdout.take().ok_or("no output")?;
        let mut stderr = child.stderr.take().ok_or("no output")?;
        let errors = std::thread::spawn(move || {
            let mut s = String::new();
            let _ = stderr.read_to_string(&mut s);
            s
        });
        let shared = register(&id, child);
        let mut status = 0u16;
        let mut reader = BufReader::new(stdout);
        let mut line = Vec::new();
        loop {
            line.clear();
            match reader.read_until(b'\n', &mut line) {
                Ok(0) | Err(_) => break,
                Ok(_) => {
                    let text = String::from_utf8_lossy(&line);
                    let text = text.trim_end_matches(['\n', '\r']);
                    if let Some(code) = text.strip_prefix(STATUS_MARK) {
                        status = code.trim().parse().unwrap_or(0);
                        continue;
                    }
                    if channel.send(format!("D{text}")).is_err() {
                        if let Ok(mut c) = shared.lock() {
                            let _ = c.kill();
                        }
                        break;
                    }
                }
            }
        }
        let code = finish(&shared);
        unregister(&id);
        let err = errors.join().unwrap_or_default();
        if status == 0 {
            let reason = if code.is_none() { "Stopped".to_string() } else if err.trim().is_empty() { "No answer from the server".to_string() } else { err.trim().to_string() };
            let _ = channel.send(format!("X{reason}"));
        } else {
            let _ = channel.send(format!("S{status}"));
        }
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Serialize)]
pub struct Reply {
    pub status: u16,
    pub body: String,
}

pub fn fetch(provider: &str, base: Option<String>, path: &str, timeout: u64) -> Result<Reply, String> {
    let t = target(provider, base, path, None)?;
    let max = timeout.to_string();
    let mut child = spawn_with_config(curl(&["--max-time", &max], &t.url), t.config)?;
    let mut out = String::new();
    child.stdout.take().ok_or("no output")?.read_to_string(&mut out).map_err(|e| e.to_string())?;
    let mut err = String::new();
    if let Some(mut e) = child.stderr.take() {
        let _ = e.read_to_string(&mut err);
    }
    let _ = child.wait();
    let (body, status) = match out.rfind(STATUS_MARK) {
        Some(i) => (out[..i].trim_end().to_string(), out[i + STATUS_MARK.len()..].trim().parse().unwrap_or(0)),
        None => (out, 0),
    };
    if status == 0 {
        return Err(if err.trim().is_empty() { "Could not connect".into() } else { err.trim().to_string() });
    }
    Ok(Reply { status, body })
}

#[tauri::command]
pub async fn ai_get(provider: String, base: Option<String>, path: String) -> Result<Reply, String> {
    tauri::async_runtime::spawn_blocking(move || fetch(&provider, base, &path, 20)).await.map_err(|e| e.to_string())?
}

/// A plain JSON POST to a provider (for example an embeddings request), with the provider's key added here.
pub fn post(provider: &str, base: Option<String>, path: &str, body: &str, timeout: u64) -> Result<Reply, String> {
    let t = target(provider, base, path, None)?;
    let max = timeout.to_string();
    let config = format!("{}data-binary = {}\n", t.config, quote(body));
    let mut child = spawn_with_config(curl(&["--max-time", &max], &t.url), config)?;
    let mut out = String::new();
    child.stdout.take().ok_or("no output")?.read_to_string(&mut out).map_err(|e| e.to_string())?;
    let mut err = String::new();
    if let Some(mut e) = child.stderr.take() {
        let _ = e.read_to_string(&mut err);
    }
    let _ = child.wait();
    let (body, status) = match out.rfind(STATUS_MARK) {
        Some(i) => (out[..i].trim_end().to_string(), out[i + STATUS_MARK.len()..].trim().parse().unwrap_or(0)),
        None => (out, 0),
    };
    if status == 0 {
        return Err(if err.trim().is_empty() { "Could not connect".into() } else { err.trim().to_string() });
    }
    Ok(Reply { status, body })
}

#[tauri::command]
pub async fn ai_post(provider: String, base: Option<String>, path: String, body: String) -> Result<Reply, String> {
    tauri::async_runtime::spawn_blocking(move || post(&provider, base, &path, &body, 120)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn ai_cancel(id: String) {
    let child = running().lock().ok().and_then(|m| m.get(&id).cloned());
    if let Some(child) = child {
        if let Ok(mut c) = child.lock() {
            let _ = c.kill();
        }
    }
}

#[derive(Serialize)]
pub struct ShellResult {
    code: Option<i32>,
    output: String,
    timed_out: bool,
    stopped: bool,
    truncated: bool,
}

fn keep_tail(buf: &mut Vec<u8>, truncated: &mut bool) {
    if buf.len() > OUTPUT_CAP * 2 {
        let cut = buf.len() - OUTPUT_CAP;
        buf.drain(..cut);
        *truncated = true;
    }
}

#[tauri::command]
pub async fn ai_shell(id: String, command: String, cwd: String, timeout: Option<u64>) -> Result<ShellResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let limit = Duration::from_secs(timeout.unwrap_or(120).clamp(1, 1800));
        let shell = crate::pty::default_shell();
        let remote = crate::remote::current().and_then(|t| crate::remote::wrap(&t, &command, &cwd));
        let mut cmd = match &remote {
            Some((program, args)) => {
                let mut c = Command::new(crate::lsp::find(program).unwrap_or_else(|| program.into()));
                c.args(args);
                c
            }
            None => Command::new(&shell),
        };
        if remote.is_some() {
        } else if cfg!(windows) {
            cmd.args(["-NoProfile", "-Command", &command]);
        } else {
            cmd.args(["-l", "-c", &command]);
        }
        cmd.env("TERM", "dumb")
            .env("NO_COLOR", "1")
            .env("GIT_TERMINAL_PROMPT", "0")
            .env("GIT_PAGER", "cat")
            .env("PAGER", "cat")
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        if std::path::Path::new(&cwd).is_dir() {
            cmd.current_dir(&cwd);
        }
        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;
            cmd.process_group(0);
        }
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000);
        }
        let mut child = cmd.spawn().map_err(|e| format!("{shell}: {e}"))?;
        let pid = child.id();
        let out = Arc::new(Mutex::new((Vec::<u8>::new(), false)));
        let mut readers = Vec::new();
        for stream in [child.stdout.take().map(|s| Box::new(s) as Box<dyn Read + Send>), child.stderr.take().map(|s| Box::new(s) as Box<dyn Read + Send>)].into_iter().flatten() {
            let out = out.clone();
            readers.push(std::thread::spawn(move || {
                let mut stream = stream;
                let mut chunk = [0u8; 8192];
                loop {
                    match stream.read(&mut chunk) {
                        Ok(0) | Err(_) => break,
                        Ok(n) => {
                            if let Ok(mut g) = out.lock() {
                                let (buf, truncated) = &mut *g;
                                buf.extend_from_slice(&chunk[..n]);
                                keep_tail(buf, truncated);
                            }
                        }
                    }
                }
            }));
        }
        let shared = register(&id, child);
        let until = Instant::now() + limit;
        let mut timed_out = false;
        let code = loop {
            let state = shared.lock().ok().and_then(|mut c| c.try_wait().ok());
            match state {
                Some(Some(st)) => break st.code(),
                Some(None) if Instant::now() < until => std::thread::sleep(Duration::from_millis(20)),
                _ => {
                    timed_out = true;
                    if let Ok(mut c) = shared.lock() {
                        let _ = c.kill();
                    }
                    break None;
                }
            }
        };
        #[cfg(unix)]
        unsafe {
            libc::kill(-(pid as i32), libc::SIGKILL);
        }
        #[cfg(not(unix))]
        let _ = pid;
        let stopped = !timed_out && code.is_none();
        unregister(&id);
        for r in readers {
            let _ = r.join();
        }
        let (buf, mut truncated) = out.lock().map(|g| g.clone()).unwrap_or_default();
        let mut buf = buf;
        if buf.len() > OUTPUT_CAP {
            let cut = buf.len() - OUTPUT_CAP;
            buf.drain(..cut);
            truncated = true;
        }
        Ok(ShellResult { code, output: String::from_utf8_lossy(&buf).into_owned(), timed_out, stopped, truncated })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn config_values_are_quoted_safely() {
        assert_eq!(quote(r#"{"a":"b\n"}"#), r#""{\"a\":\"b\\n\"}""#);
        assert_eq!(quote("x\ny"), "\"x\\ny\"");
    }

    #[test]
    fn keys_and_paths_are_checked() {
        assert!(target("ollama", Some("http://127.0.0.1:11434".into()), "/api/chat", None).is_ok());
        assert!(target("ollama", Some("file:///etc/passwd".into()), "/api/chat", None).is_err());
        assert!(target("ollama", None, "/../x", None).is_err());
        assert!(target("other", None, "/x", None).is_err());
    }

    #[test]
    fn shell_runs_and_times_out() {
        let r = tauri::async_runtime::block_on(ai_shell("t1".into(), "echo hello; echo oops 1>&2; exit 3".into(), std::env::temp_dir().to_string_lossy().into(), Some(20))).unwrap();
        assert_eq!(r.code, Some(3));
        assert!(r.output.contains("hello") && r.output.contains("oops"), "{}", r.output);
        let r = tauri::async_runtime::block_on(ai_shell("t2".into(), "sleep 30".into(), "/".into(), Some(1))).unwrap();
        assert!(r.timed_out);
    }
}
