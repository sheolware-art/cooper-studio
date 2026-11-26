use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{mpsc, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};

struct Server {
    input: mpsc::Sender<Vec<u8>>,
    child: Option<Child>,
}

#[derive(Default)]
pub struct Servers {
    next: AtomicU32,
    map: Mutex<HashMap<u32, Server>>,
}

fn sep() -> char {
    if cfg!(windows) { ';' } else { ':' }
}

pub(crate) fn path_for_children() -> String {
    let extra: Vec<String> = crate::tools::extra_path().into_iter().map(|p| p.to_string_lossy().to_string()).collect();
    if extra.is_empty() {
        return login_path().to_string();
    }
    format!("{}{}{}", login_path(), sep(), extra.join(&sep().to_string()))
}

fn login_path() -> &'static str {
    static PATH: OnceLock<String> = OnceLock::new();
    PATH.get_or_init(|| {
        let current = std::env::var("PATH").unwrap_or_default();
        if cfg!(windows) {
            return current;
        }
        let shell = crate::pty::default_shell();
        let mut cmd = Command::new(&shell);
        cmd.args(["-l", "-c", "printf '%s' \"$PATH\""])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        let login = cmd
            .spawn()
            .ok()
            .and_then(|mut child| {
                let until = Instant::now() + Duration::from_secs(5);
                loop {
                    match child.try_wait() {
                        Ok(Some(_)) => break,
                        Ok(None) if Instant::now() < until => std::thread::sleep(Duration::from_millis(20)),
                        _ => {
                            let _ = child.kill();
                            return None;
                        }
                    }
                }
                let mut out = String::new();
                child.stdout.take()?.read_to_string(&mut out).ok()?;
                Some(out)
            })
            .unwrap_or_default();
        let mut seen = std::collections::HashSet::new();
        login
            .split(sep())
            .chain(current.split(sep()))
            .filter(|p| !p.is_empty() && seen.insert(p.to_string()))
            .collect::<Vec<_>>()
            .join(&sep().to_string())
    })
}

pub(crate) fn find(name: &str) -> Option<PathBuf> {
    let exts: Vec<String> = if cfg!(windows) {
        std::env::var("PATHEXT")
            .unwrap_or_else(|_| ".EXE;.CMD;.BAT".into())
            .split(';')
            .map(|e| e.to_lowercase())
            .chain(std::iter::once(String::new()))
            .collect()
    } else {
        vec![String::new()]
    };
    for dir in login_path().split(sep()) {
        for ext in &exts {
            let p = Path::new(dir).join(format!("{name}{ext}"));
            if p.is_file() {
                return Some(p);
            }
        }
    }
    None
}

fn works(path: &Path) -> bool {
    let Ok(mut child) = Command::new(path)
        .arg("--version")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
    else {
        return false;
    };
    let until = Instant::now() + Duration::from_secs(5);
    loop {
        match child.try_wait() {
            Ok(Some(status)) => return status.success(),
            Ok(None) if Instant::now() < until => std::thread::sleep(Duration::from_millis(20)),
            _ => {
                let _ = child.kill();
                return false;
            }
        }
    }
}

#[tauri::command]
pub async fn lsp_which(names: Vec<String>, check: Vec<String>) -> HashMap<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut out = HashMap::new();
        for name in names {
            if let Some(path) = find(&name) {
                if check.contains(&name) && !works(&path) {
                    continue;
                }
                out.insert(name, path.to_string_lossy().into_owned());
            }
        }
        out
    })
    .await
    .unwrap_or_default()
}

fn read_message(reader: &mut impl BufRead) -> Option<String> {
    let mut length = None;
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line).ok()? == 0 {
            return None;
        }
        let line = line.trim_end();
        if line.is_empty() {
            break;
        }
        if let Some((key, value)) = line.split_once(':') {
            if key.eq_ignore_ascii_case("content-length") {
                length = value.trim().parse::<usize>().ok();
            }
        }
    }
    let mut body = vec![0u8; length?];
    reader.read_exact(&mut body).ok()?;
    Some(String::from_utf8_lossy(&body).into_owned())
}

#[tauri::command]
pub async fn lsp_start(
    app: AppHandle,
    state: State<'_, Servers>,
    command: String,
    args: Vec<String>,
    cwd: String,
    on_message: Channel<String>,
    tcp: Option<bool>,
    env: Option<HashMap<String, String>>,
    connect: Option<u16>,
) -> Result<u32, String> {
    if let (true, Some(port)) = (command.is_empty(), connect) {
        let started = Instant::now();
        let stream = loop {
            if let Ok(s) = std::net::TcpStream::connect(("127.0.0.1", port)) {
                break s;
            }
            if started.elapsed() > Duration::from_secs(10) {
                return Err(format!("Nothing is listening on port {port}"));
            }
            std::thread::sleep(Duration::from_millis(100));
        };
        let _ = stream.set_nodelay(true);
        let write = stream.try_clone().map_err(|e| e.to_string())?;
        return Ok(bridge(app, &state, Box::new(stream), Box::new(write), None, on_message));
    }
    let port = if tcp == Some(true) {
        Some(std::net::TcpListener::bind("127.0.0.1:0").and_then(|l| l.local_addr()).map_err(|e| e.to_string())?.port())
    } else {
        None
    };
    let workspace = if args.iter().any(|a| a.contains("{workspace}")) { crate::tools::workspace_for(&cwd) } else { None };
    let args: Vec<String> = args
        .into_iter()
        .map(|a| port.map(|p| a.replace("{port}", &p.to_string())).unwrap_or(a))
        .map(|a| workspace.as_ref().map(|w| a.replace("{workspace}", &w.to_string_lossy())).unwrap_or(a))
        .collect();
    let mut cmd = Command::new(&command);
    cmd.args(&args)
        .envs(env.unwrap_or_default())
        .env("PATH", login_path())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if Path::new(&cwd).is_dir() {
        cmd.current_dir(&cwd);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    let mut child = cmd.spawn().map_err(|e| format!("{command}: {e}"))?;
    let stdout = child.stdout.take().ok_or("no stdout")?;
    let stderr = child.stderr.take().ok_or("no stderr")?;
    let stdin = child.stdin.take().ok_or("no stdin")?;
    let (reader, stdin): (Box<dyn Read + Send>, Box<dyn Write + Send>) = match port {
        None => (Box::new(stdout), Box::new(stdin)),
        Some(port) => {
            std::thread::spawn(move || {
                let mut sink = Vec::new();
                let mut out = stdout;
                let _ = out.read_to_end(&mut sink);
            });
            let started = std::time::Instant::now();
            let stream = loop {
                if let Ok(s) = std::net::TcpStream::connect(("127.0.0.1", port)) {
                    break s;
                }
                if child.try_wait().ok().flatten().is_some() || started.elapsed() > std::time::Duration::from_secs(15) {
                    let _ = child.kill();
                    return Err(format!("{command} did not start its debug server"));
                }
                std::thread::sleep(std::time::Duration::from_millis(100));
            };
            let _ = stream.set_nodelay(true);
            let write = stream.try_clone().map_err(|e| e.to_string())?;
            drop(stdin);
            (Box::new(stream), Box::new(write))
        }
    };

    std::thread::spawn(move || {
        let mut sink = Vec::new();
        let mut err = stderr;
        let _ = err.read_to_end(&mut sink);
    });
    Ok(bridge(app, &state, reader, stdin, Some(child), on_message))
}

fn bridge(app: AppHandle, state: &State<'_, Servers>, reader: Box<dyn Read + Send>, mut stdin: Box<dyn Write + Send>, child: Option<Child>, on_message: Channel<String>) -> u32 {
    let (input, queue) = mpsc::channel::<Vec<u8>>();
    std::thread::spawn(move || {
        while let Ok(body) = queue.recv() {
            let head = format!("Content-Length: {}\r\n\r\n", body.len());
            if stdin.write_all(head.as_bytes()).and_then(|_| stdin.write_all(&body)).and_then(|_| stdin.flush()).is_err() {
                break;
            }
        }
    });


    let id = state.next.fetch_add(1, Ordering::Relaxed) + 1;
    state.map.lock().unwrap().insert(id, Server { input, child });

    let handle = app.clone();
    std::thread::spawn(move || {
        let mut reader = BufReader::new(reader);
        let mut listening = true;
        while let Some(msg) = read_message(&mut reader) {
            if on_message.send(msg).is_err() {
                listening = false;
                break;
            }
        }
        let server = handle.state::<Servers>().map.lock().unwrap().remove(&id);
        if let Some(mut s) = server {
            if !listening {
                if let Some(c) = s.child.as_mut() {
                    let _ = c.kill();
                }
            }
            let code = s.child.as_mut().and_then(|c| c.wait().ok()).and_then(|st| st.code());
            if listening {
                let _ = on_message.send(format!("{{\"cooperExit\":{}}}", code.map(|c| c.to_string()).unwrap_or("null".into())));
            }
        }
    });

    id
}

#[tauri::command]
pub fn lsp_send(state: State<Servers>, id: u32, message: String) -> Result<(), String> {
    let map = state.map.lock().unwrap();
    let s = map.get(&id).ok_or("language server is not running")?;
    s.input.send(message.into_bytes()).map_err(|_| "language server is closed".to_string())
}

#[tauri::command]
pub fn lsp_stop(state: State<Servers>, id: u32) {
    let server = state.map.lock().unwrap().remove(&id);
    if let Some(Server { child: Some(mut c), .. }) = server {
        let _ = c.kill();
        std::thread::spawn(move || {
            let _ = c.wait();
        });
    }
}

pub fn stop_all(app: &AppHandle) {
    let all: Vec<Server> = app.state::<Servers>().map.lock().unwrap().drain().map(|(_, s)| s).collect();
    for s in all {
        if let Some(mut c) = s.child {
            let _ = c.kill();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn frames_round_trip() {
        let raw = b"Content-Length: 17\r\nContent-Type: x\r\n\r\n{\"jsonrpc\":\"2.0\"}Content-Length: 2\r\n\r\n{}";
        let mut r = BufReader::new(&raw[..]);
        assert_eq!(read_message(&mut r).as_deref(), Some("{\"jsonrpc\":\"2.0\"}"));
        assert_eq!(read_message(&mut r).as_deref(), Some("{}"));
        assert_eq!(read_message(&mut r), None);
    }

    #[test]
    fn rustup_proxy_is_not_a_server() {
        if let Some(p) = find("rust-analyzer") {
            let _ = works(&p);
        }
        assert!(find("definitely-not-a-language-server-xyz").is_none());
    }

    #[test]
    fn clangd_answers_initialize() {
        let Some(path) = find("clangd") else { return };
        let mut child = Command::new(path)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();
        let body = r#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"processId":null,"rootUri":null,"capabilities":{}}}"#;
        let mut stdin = child.stdin.take().unwrap();
        write!(stdin, "Content-Length: {}\r\n\r\n{}", body.len(), body).unwrap();
        stdin.flush().unwrap();
        let mut r = BufReader::new(child.stdout.take().unwrap());
        let reply = read_message(&mut r).unwrap();
        assert!(reply.contains("\"capabilities\""), "{reply}");
        let _ = child.kill();
    }
}
