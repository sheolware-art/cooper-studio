use serde::Serialize;
use std::collections::HashMap;
use std::io::Read;
use std::net::{TcpListener, TcpStream};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

struct Forward {
    child: Child,
    host: String,
    remote_port: u16,
    local_port: u16,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct ForwardInfo {
    id: u32,
    host: String,
    remote_port: u16,
    local_port: u16,
    url: String,
}

static FORWARDS: Mutex<Option<HashMap<u32, Forward>>> = Mutex::new(None);
static NEXT: AtomicU32 = AtomicU32::new(1);

fn host_ok(host: &str) -> bool {
    !host.is_empty() && !host.starts_with('-') && host.chars().all(|c| c.is_ascii_alphanumeric() || "@._-".contains(c))
}

fn free_port(wanted: u16) -> Option<u16> {
    if wanted != 0 && TcpListener::bind(("127.0.0.1", wanted)).is_ok() {
        return Some(wanted);
    }
    TcpListener::bind(("127.0.0.1", 0)).ok().and_then(|l| l.local_addr().ok()).map(|a| a.port())
}

fn info(id: u32, f: &Forward) -> ForwardInfo {
    ForwardInfo { id, host: f.host.clone(), remote_port: f.remote_port, local_port: f.local_port, url: format!("http://localhost:{}", f.local_port) }
}

fn prune(map: &mut HashMap<u32, Forward>) {
    map.retain(|_, f| matches!(f.child.try_wait(), Ok(None)));
}

pub fn start(ssh: &str, host: &str, remote_port: u16, local_port: u16) -> Result<ForwardInfo, String> {
    if !host_ok(host) {
        return Err("Give the server as user@host or a name from your ~/.ssh/config".into());
    }
    if remote_port == 0 {
        return Err("Give the port the server listens on".into());
    }
    {
        let mut guard = FORWARDS.lock().unwrap();
        let map = guard.get_or_insert_with(HashMap::new);
        prune(map);
        if let Some((id, f)) = map.iter().find(|(_, f)| f.host == host && f.remote_port == remote_port) {
            return Ok(info(*id, f));
        }
    }
    let local = free_port(if local_port == 0 { remote_port } else { local_port }).ok_or("No free port on this computer")?;
    let spec = format!("127.0.0.1:{local}:localhost:{remote_port}");
    let mut child = Command::new(ssh)
        .args(["-N", "-o", "BatchMode=yes", "-o", "ExitOnForwardFailure=yes", "-o", "ServerAliveInterval=15", "-o", "ConnectTimeout=15", "-L", &spec, host])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Could not start ssh: {e}"))?;
    let until = Instant::now() + Duration::from_secs(20);
    loop {
        if let Ok(Some(_)) = child.try_wait() {
            let mut err = String::new();
            if let Some(mut s) = child.stderr.take() {
                let _ = s.read_to_string(&mut err);
            }
            let last = err.trim().lines().last().unwrap_or("ssh stopped").to_string();
            return Err(format!("Could not forward port {remote_port} from {host}: {last}"));
        }
        if TcpStream::connect_timeout(&([127, 0, 0, 1], local).into(), Duration::from_millis(200)).is_ok() {
            break;
        }
        if Instant::now() > until {
            let _ = child.kill();
            let _ = child.wait();
            return Err(format!("{host} did not answer in time, so port {remote_port} was not forwarded"));
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    let id = NEXT.fetch_add(1, Ordering::SeqCst);
    let f = Forward { child, host: host.to_string(), remote_port, local_port: local };
    let out = info(id, &f);
    FORWARDS.lock().unwrap().get_or_insert_with(HashMap::new).insert(id, f);
    Ok(out)
}

pub fn list() -> Vec<ForwardInfo> {
    let mut guard = FORWARDS.lock().unwrap();
    let map = guard.get_or_insert_with(HashMap::new);
    prune(map);
    let mut out: Vec<ForwardInfo> = map.iter().map(|(id, f)| info(*id, f)).collect();
    out.sort_by_key(|f| f.id);
    out
}

pub fn stop(id: u32) -> bool {
    let taken = FORWARDS.lock().unwrap().get_or_insert_with(HashMap::new).remove(&id);
    match taken {
        Some(mut f) => {
            let _ = f.child.kill();
            let _ = f.child.wait();
            true
        }
        None => false,
    }
}

pub fn stop_all() {
    let all: Vec<Forward> = FORWARDS.lock().unwrap().get_or_insert_with(HashMap::new).drain().map(|(_, f)| f).collect();
    for mut f in all {
        let _ = f.child.kill();
        let _ = f.child.wait();
    }
}

pub fn parse_listening(text: &str) -> Vec<u16> {
    let mut ports: Vec<u16> = Vec::new();
    for line in text.lines() {
        let cols: Vec<&str> = line.split_whitespace().collect();
        let addr = cols.iter().find(|c| c.contains(':') && c.rsplit(':').next().map(|p| p.parse::<u16>().is_ok()).unwrap_or(false));
        let Some(addr) = addr else { continue };
        if !(line.contains("LISTEN") || cols.first().map(|c| c.parse::<u32>().is_err()).unwrap_or(false)) {
            continue;
        }
        let Ok(port) = addr.rsplit(':').next().unwrap_or("").parse::<u16>() else { continue };
        if port == 0 || port == 22 || ports.contains(&port) {
            continue;
        }
        ports.push(port);
    }
    ports.sort_unstable();
    ports
}

#[tauri::command]
pub async fn ports_forward(host: String, remote_port: u16, local_port: Option<u16>) -> Result<ForwardInfo, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let ssh = crate::lsp::find("ssh").ok_or("ssh was not found on this computer")?;
        start(&ssh.to_string_lossy(), &host, remote_port, local_port.unwrap_or(0))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn ports_list() -> Vec<ForwardInfo> {
    list()
}

#[tauri::command]
pub fn ports_stop(id: u32) -> bool {
    stop(id)
}

#[tauri::command]
pub async fn ports_listening(host: String) -> Result<Vec<u16>, String> {
    if !host_ok(&host) {
        return Err("Give the server as user@host".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let ssh = crate::lsp::find("ssh").ok_or("ssh was not found on this computer")?;
        let out = Command::new(ssh)
            .args(["-o", "BatchMode=yes", "-o", "ConnectTimeout=15", &host, "ss -ltnH 2>/dev/null || netstat -ltn 2>/dev/null"])
            .stdin(Stdio::null())
            .output()
            .map_err(|e| e.to_string())?;
        Ok(parse_listening(&String::from_utf8_lossy(&out.stdout)))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn ports_open(port: u16) -> Result<(), String> {
    let url = format!("http://localhost:{port}");
    #[cfg(target_os = "windows")]
    let mut cmd = Command::new("explorer");
    #[cfg(target_os = "macos")]
    let mut cmd = Command::new("open");
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    let mut cmd = Command::new("xdg-open");
    let mut child = cmd.arg(url).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn().map_err(|e| e.to_string())?;
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_listening_ports_from_ss_and_netstat() {
        let ss = "LISTEN 0      4096   127.0.0.1:5432      0.0.0.0:*\nLISTEN 0      511          *:3000            *:*\nLISTEN 0      128    0.0.0.0:22         0.0.0.0:*\nLISTEN 0      511       [::]:3000         [::]:*\n";
        assert_eq!(parse_listening(ss), vec![3000, 5432]);
        let netstat = "Active Internet connections (only servers)\nProto Recv-Q Send-Q Local Address           Foreign Address         State\ntcp        0      0 0.0.0.0:8080            0.0.0.0:*               LISTEN\ntcp6       0      0 :::5173                 :::*                    LISTEN\n";
        assert_eq!(parse_listening(netstat), vec![5173, 8080]);
    }

    #[test]
    fn refuses_odd_hosts() {
        assert!(!host_ok("-oProxyCommand=x"));
        assert!(!host_ok("a b"));
        assert!(host_ok("me@barn.local"));
    }
}
