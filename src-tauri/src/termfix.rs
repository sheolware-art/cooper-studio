use serde::Serialize;
use std::collections::BTreeSet;
use std::time::Duration;

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct PortOwner {
    pub pid: u32,
    pub name: String,
    pub command: String,
}

fn short(text: &str) -> String {
    let t = text.trim();
    if t.chars().count() > 200 { t.chars().take(199).collect::<String>() + "…" } else { t.to_string() }
}

#[cfg(target_os = "linux")]
fn listen_inodes(port: u16) -> std::collections::HashSet<u64> {
    let mut out = std::collections::HashSet::new();
    for file in ["/proc/net/tcp", "/proc/net/tcp6"] {
        let Ok(text) = std::fs::read_to_string(file) else { continue };
        out.extend(parse_proc_net(&text, port));
    }
    out
}

#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn parse_proc_net(text: &str, port: u16) -> Vec<u64> {
    let mut out = Vec::new();
    for line in text.lines().skip(1) {
        let cols: Vec<&str> = line.split_whitespace().collect();
        if cols.len() < 10 || cols[3] != "0A" {
            continue;
        }
        let Some(hex) = cols[1].rsplit(':').next() else { continue };
        if u16::from_str_radix(hex, 16).ok() != Some(port) {
            continue;
        }
        if let Ok(inode) = cols[9].parse::<u64>() {
            if inode != 0 {
                out.push(inode);
            }
        }
    }
    out
}

#[cfg(target_os = "linux")]
fn owners(port: u16) -> Vec<PortOwner> {
    let inodes = listen_inodes(port);
    let mut found = Vec::new();
    if inodes.is_empty() {
        return found;
    }
    let me = std::process::id();
    let Ok(dir) = std::fs::read_dir("/proc") else { return found };
    for entry in dir.flatten() {
        let Some(pid) = entry.file_name().to_str().and_then(|s| s.parse::<u32>().ok()) else { continue };
        if pid == me {
            continue;
        }
        let Ok(fds) = std::fs::read_dir(format!("/proc/{pid}/fd")) else { continue };
        let holds = fds.flatten().any(|fd| {
            std::fs::read_link(fd.path())
                .ok()
                .and_then(|l| l.to_str().and_then(|s| s.strip_prefix("socket:[")).and_then(|s| s.strip_suffix(']')).and_then(|s| s.parse::<u64>().ok()))
                .is_some_and(|i| inodes.contains(&i))
        });
        if holds {
            let name = std::fs::read_to_string(format!("/proc/{pid}/comm")).unwrap_or_default();
            let command = String::from_utf8_lossy(&std::fs::read(format!("/proc/{pid}/cmdline")).unwrap_or_default()).replace('\0', " ");
            found.push(PortOwner { pid, name: short(&name), command: short(&command) });
        }
    }
    found
}

#[cfg(target_os = "macos")]
fn owners(port: u16) -> Vec<PortOwner> {
    let me = std::process::id();
    let Ok(out) = crate::fetch::command("lsof").args(["-nP", &format!("-iTCP:{port}"), "-sTCP:LISTEN", "-Fpc"]).output() else { return Vec::new() };
    let mut found: Vec<PortOwner> = Vec::new();
    for line in String::from_utf8_lossy(&out.stdout).lines() {
        if let Some(p) = line.strip_prefix('p') {
            if let Ok(pid) = p.parse::<u32>() {
                if pid != me && !found.iter().any(|o| o.pid == pid) {
                    found.push(PortOwner { pid, name: String::new(), command: String::new() });
                }
            }
        } else if let Some(c) = line.strip_prefix('c') {
            if let Some(last) = found.last_mut() {
                if last.name.is_empty() {
                    last.name = short(c);
                }
            }
        }
    }
    for o in &mut found {
        if let Ok(out) = crate::fetch::command("ps").args(["-o", "command=", "-p", &o.pid.to_string()]).output() {
            o.command = short(&String::from_utf8_lossy(&out.stdout));
        }
    }
    found
}

#[cfg_attr(not(windows), allow(dead_code))]
fn parse_netstat(text: &str, port: u16) -> Vec<u32> {
    let mut pids = Vec::new();
    for line in text.lines() {
        let cols: Vec<&str> = line.split_whitespace().collect();
        if cols.len() < 5 || !cols[0].eq_ignore_ascii_case("TCP") {
            continue;
        }
        let local_port = cols[1].rsplit(':').next().and_then(|p| p.parse::<u16>().ok());
        let remote_port = cols[2].rsplit(':').next();
        if local_port != Some(port) || remote_port != Some("0") {
            continue;
        }
        if let Ok(pid) = cols[cols.len() - 1].parse::<u32>() {
            if pid > 4 && !pids.contains(&pid) {
                pids.push(pid);
            }
        }
    }
    pids
}

#[cfg(windows)]
fn owners(port: u16) -> Vec<PortOwner> {
    let me = std::process::id();
    let Ok(out) = crate::fetch::command("netstat").args(["-ano"]).output() else { return Vec::new() };
    let mut found = Vec::new();
    for pid in parse_netstat(&String::from_utf8_lossy(&out.stdout), port) {
        if pid == me {
            continue;
        }
        let mut name = String::new();
        if let Ok(o) = crate::fetch::command("tasklist").args(["/FI", &format!("PID eq {pid}"), "/FO", "CSV", "/NH"]).output() {
            let text = String::from_utf8_lossy(&o.stdout).to_string();
            name = text.split(',').next().unwrap_or("").trim().trim_matches('"').to_string();
        }
        found.push(PortOwner { pid, name: short(&name), command: String::new() });
    }
    found
}

#[cfg(not(any(target_os = "linux", target_os = "macos", windows)))]
fn owners(_port: u16) -> Vec<PortOwner> {
    Vec::new()
}

fn stop(pid: u32, force: bool) -> Result<(), String> {
    if pid <= 1 || pid == std::process::id() {
        return Err("Cooper does not stop this program".into());
    }
    #[cfg(unix)]
    {
        let sig = if force { libc::SIGKILL } else { libc::SIGTERM };
        if unsafe { libc::kill(pid as i32, sig) } != 0 {
            return Err(std::io::Error::last_os_error().to_string());
        }
        Ok(())
    }
    #[cfg(windows)]
    {
        let _ = force;
        let out = crate::fetch::command("taskkill").args(["/PID", &pid.to_string(), "/T", "/F"]).output().map_err(|e| e.to_string())?;
        if out.status.success() { Ok(()) } else { Err(String::from_utf8_lossy(&out.stderr).trim().to_string()) }
    }
}

#[tauri::command]
pub async fn port_owners(port: u16) -> Result<Vec<PortOwner>, String> {
    if port == 0 {
        return Err("Give a port number".into());
    }
    tauri::async_runtime::spawn_blocking(move || owners(port)).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn port_stop(port: u16, pid: u32) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        if !owners(port).iter().any(|o| o.pid == pid) {
            return Err(format!("That program no longer uses port {port}"));
        }
        let gone = || !owners(port).iter().any(|o| o.pid == pid);
        stop(pid, false)?;
        for _ in 0..30 {
            std::thread::sleep(Duration::from_millis(100));
            if gone() {
                return Ok(());
            }
        }
        stop(pid, true)?;
        for _ in 0..20 {
            std::thread::sleep(Duration::from_millis(100));
            if gone() {
                return Ok(());
            }
        }
        Err(format!("The program {pid} still uses port {port}"))
    })
    .await
    .map_err(|e| e.to_string())?
}

fn program_names(dirs: impl Iterator<Item = std::path::PathBuf>) -> Vec<String> {
    let mut names = BTreeSet::new();
    #[cfg(windows)]
    let exts: Vec<String> = std::env::var("PATHEXT").unwrap_or_else(|_| ".EXE;.CMD;.BAT;.COM".into()).split(';').map(|e| e.trim().to_ascii_lowercase()).filter(|e| !e.is_empty()).collect();
    for dir in dirs {
        let Ok(list) = std::fs::read_dir(&dir) else { continue };
        for entry in list.flatten() {
            let Some(name) = entry.file_name().to_str().map(|s| s.to_string()) else { continue };
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let Ok(meta) = std::fs::metadata(entry.path()) else { continue };
                if !meta.is_file() || meta.permissions().mode() & 0o111 == 0 {
                    continue;
                }
                names.insert(name);
            }
            #[cfg(windows)]
            {
                let lower = name.to_ascii_lowercase();
                if let Some(ext) = exts.iter().find(|e| lower.ends_with(e.as_str())) {
                    names.insert(name[..name.len() - ext.len()].to_string());
                }
            }
            if names.len() >= 40000 {
                return names.into_iter().collect();
            }
        }
    }
    names.into_iter().collect()
}

#[tauri::command]
pub async fn path_programs() -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let base = std::env::var_os("PATH").unwrap_or_default();
        let dirs: Vec<std::path::PathBuf> = std::env::split_paths(&base).chain(crate::tools::extra_path()).collect();
        program_names(dirs.into_iter())
    })
    .await
    .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_listening_sockets_of_a_port() {
        let text = "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n   0: 00000000:0BB8 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 4242 1 0000000000000000 100 0 0 10 0\n   1: 0100007F:0BB8 0100007F:9C40 01 00000000:00000000 00:00000000 00000000  1000        0 4343 1 0000000000000000 20 4 30 10 -1\n   2: 00000000:1F90 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 4444 1 0000000000000000 100 0 0 10 0\n";
        assert_eq!(parse_proc_net(text, 3000), vec![4242]);
        assert_eq!(parse_proc_net(text, 8080), vec![4444]);
        assert!(parse_proc_net(text, 5173).is_empty());
    }

    #[test]
    fn reads_listening_pids_from_netstat() {
        let text = "\r\nActive Connections\r\n\r\n  Proto  Local Address          Foreign Address        State           PID\r\n  TCP    0.0.0.0:3000           0.0.0.0:0              LISTENING       7312\r\n  TCP    [::]:3000              [::]:0                 LISTENING       7312\r\n  TCP    127.0.0.1:3000         127.0.0.1:51000        ESTABLISHED     7312\r\n  TCP    0.0.0.0:135            0.0.0.0:0              LISTENING       4\r\n";
        assert_eq!(parse_netstat(text, 3000), vec![7312]);
        assert!(parse_netstat(text, 135).is_empty());
    }

    #[test]
    fn finds_and_stops_the_program_that_holds_a_port() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        drop(listener);
        let mut child = std::process::Command::new("python3")
            .args(["-c", &format!("import socket,time\ns=socket.socket()\ns.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)\ns.bind(('127.0.0.1',{port}))\ns.listen()\ntime.sleep(30)")])
            .spawn();
        let Ok(child) = child.as_mut() else { return };
        let mut seen = Vec::new();
        for _ in 0..50 {
            seen = owners(port);
            if !seen.is_empty() {
                break;
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        assert_eq!(seen.iter().map(|o| o.pid).collect::<Vec<_>>(), vec![child.id()]);
        assert!(seen[0].command.contains("socket"), "{seen:?}");
        let pid = child.id();
        tauri::async_runtime::block_on(port_stop(port, pid)).unwrap();
        let _ = child.wait();
        assert!(owners(port).is_empty());
    }
}
