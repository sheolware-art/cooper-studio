use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tauri::ipc::Channel;

pub fn command(program: impl AsRef<std::ffi::OsStr>) -> Command {
    #[allow(unused_mut)]
    let mut cmd = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    cmd
}

pub fn exe(name: &str) -> String {
    if cfg!(windows) { format!("{name}.exe") } else { name.to_string() }
}

pub fn free_bytes(dir: &Path) -> Option<u64> {
    #[cfg(unix)]
    {
        use std::os::unix::ffi::OsStrExt;
        let mut probe = dir.to_path_buf();
        while !probe.exists() {
            probe = probe.parent()?.to_path_buf();
        }
        let c = std::ffi::CString::new(probe.as_os_str().as_bytes()).ok()?;
        let mut stat: libc::statvfs = unsafe { std::mem::zeroed() };
        if unsafe { libc::statvfs(c.as_ptr(), &mut stat) } != 0 {
            return None;
        }
        Some(stat.f_bavail as u64 * stat.f_frsize as u64)
    }
    #[cfg(not(unix))]
    {
        let _ = dir;
        None
    }
}

pub fn remote_size(url: &str) -> Option<u64> {
    let out = command("curl").args(["-sIL", "--max-time", "20", url]).stdin(Stdio::null()).stderr(Stdio::null()).output().ok()?;
    let text = String::from_utf8_lossy(&out.stdout).to_string();
    text.lines()
        .filter_map(|l| {
            let (k, v) = l.split_once(':')?;
            k.trim().eq_ignore_ascii_case("content-length").then(|| v.trim().parse::<u64>().ok()).flatten()
        })
        .last()
}

pub fn send(channel: &Channel<String>, value: serde_json::Value) {
    let _ = channel.send(value.to_string());
}

pub fn download(url: &str, file: &Path, total: u64, part: usize, parts: usize, cancel: &AtomicBool, channel: &Channel<String>) -> Result<(), String> {
    if total > 0 && fs::metadata(file).map(|m| m.len()).unwrap_or(0) == total {
        return Ok(());
    }
    let mut cmd = command("curl");
    cmd.args(["-fL", "--retry", "3", "-C", "-", "-o"]).arg(file).arg(url).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::piped());
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
    }
    let mut child = cmd.spawn().map_err(|e| format!("curl could not start: {e}"))?;
    loop {
        if cancel.load(Ordering::SeqCst) {
            let _ = child.kill();
            let _ = child.wait();
            return Err("Cancelled".into());
        }
        let done = fs::metadata(file).map(|m| m.len()).unwrap_or(0);
        send(channel, serde_json::json!({ "phase": "download", "part": part, "parts": parts, "done": done, "total": total }));
        if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
            let done = fs::metadata(file).map(|m| m.len()).unwrap_or(0);
            if status.success() || (total > 0 && done == total) {
                return Ok(());
            }
            let mut err = String::new();
            if let Some(mut e) = child.stderr.take() {
                use std::io::Read;
                let _ = e.read_to_string(&mut err);
            }
            return Err(format!("The download failed ({})", err.lines().last().unwrap_or("no details").trim()));
        }
        std::thread::sleep(Duration::from_millis(300));
    }
}


pub fn sha256_header(url: &str) -> Option<String> {
    let out = command("curl").args(["-sIL", "--max-time", "20", url]).stdin(Stdio::null()).stderr(Stdio::null()).output().ok()?;
    String::from_utf8_lossy(&out.stdout)
        .lines()
        .filter_map(|l| {
            let (k, v) = l.split_once(':')?;
            k.trim().eq_ignore_ascii_case("x-linked-etag").then(|| v.trim().trim_matches('"').to_lowercase())
        })
        .find(|v| v.len() == 64 && v.chars().all(|c| c.is_ascii_hexdigit()))
}

#[cfg(windows)]
pub fn hash_of(file: &Path, algo: &str) -> Option<String> {
    let size = if algo == "SHA1" { 40 } else { 64 };
    let out = command("certutil").arg("-hashfile").arg(file).arg(algo).stdin(Stdio::null()).stderr(Stdio::null()).output().ok()?;
    String::from_utf8_lossy(&out.stdout).lines().map(|l| l.replace(' ', "").to_lowercase()).find(|l| l.len() == size && l.chars().all(|c| c.is_ascii_hexdigit()))
}

#[cfg(windows)]
pub fn sha256_of(file: &Path) -> Option<String> {
    hash_of(file, "SHA256")
}

#[cfg(not(windows))]
pub fn hash_of(file: &Path, algo: &str) -> Option<String> {
    let tool = if algo == "SHA1" { "sha1sum" } else { "sha256sum" };
    let out = command(tool).arg(file).stdin(Stdio::null()).stderr(Stdio::null()).output().ok()?;
    String::from_utf8_lossy(&out.stdout).split_whitespace().next().map(|s| s.to_lowercase())
}

#[cfg(not(windows))]
pub fn sha256_of(file: &Path) -> Option<String> {
    hash_of(file, "SHA256")
}

pub fn base64(bytes: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len() * 4 / 3 + 4);
    for chunk in bytes.chunks(3) {
        let b = [chunk[0], *chunk.get(1).unwrap_or(&0), *chunk.get(2).unwrap_or(&0)];
        let n = ((b[0] as u32) << 16) | ((b[1] as u32) << 8) | b[2] as u32;
        out.push(T[(n >> 18) as usize & 63] as char);
        out.push(T[(n >> 12) as usize & 63] as char);
        out.push(if chunk.len() > 1 { T[(n >> 6) as usize & 63] as char } else { '=' });
        out.push(if chunk.len() > 2 { T[n as usize & 63] as char } else { '=' });
    }
    out
}

pub fn unbase64(text: &str) -> Result<Vec<u8>, String> {
    let mut map = [255u8; 256];
    for (i, c) in b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/".iter().enumerate() {
        map[*c as usize] = i as u8;
    }
    let mut out = Vec::with_capacity(text.len() * 3 / 4);
    let mut acc = 0u32;
    let mut bits = 0;
    for b in text.bytes() {
        if b == b'=' || b.is_ascii_whitespace() {
            continue;
        }
        let v = map[b as usize];
        if v == 255 {
            return Err("Bad audio data".into());
        }
        acc = (acc << 6) | v as u32;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((acc >> bits) as u8);
        }
    }
    Ok(out)
}

pub fn guarded<T>(busy: &AtomicBool, cancel: &AtomicBool, what: &str, run: impl FnOnce() -> Result<T, String>) -> Result<T, String> {
    if busy.swap(true, Ordering::SeqCst) {
        return Err(format!("{what} is already downloading something"));
    }
    cancel.store(false, Ordering::SeqCst);
    let r = run();
    busy.store(false, Ordering::SeqCst);
    r
}

pub fn unpack(file: &Path, into: &Path) -> Result<(), String> {
    let _ = fs::remove_dir_all(into);
    fs::create_dir_all(into).map_err(|e| e.to_string())?;
    let out = command("tar").arg("-xf").arg(file).arg("-C").arg(into).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::piped()).output().map_err(|e| format!("tar could not start: {e}"))?;
    if out.status.success() {
        Ok(())
    } else {
        let _ = fs::remove_file(file);
        Err(format!("Unpacking failed: {}", String::from_utf8_lossy(&out.stderr).lines().last().unwrap_or("").trim()))
    }
}

pub fn find_dir_with(root: &Path, file: &str, depth: usize) -> Option<PathBuf> {
    if root.join(file).is_file() {
        return Some(root.to_path_buf());
    }
    if depth == 0 {
        return None;
    }
    let mut dirs: Vec<PathBuf> = fs::read_dir(root).ok()?.flatten().map(|e| e.path()).filter(|p| p.is_dir()).collect();
    dirs.sort();
    dirs.into_iter().find_map(|d| find_dir_with(&d, file, depth - 1))
}

pub fn make_runnable(path: &Path) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(path, fs::Permissions::from_mode(0o755));
    }
    #[cfg(not(unix))]
    let _ = path;
}

pub fn on_path(name: &str) -> Option<PathBuf> {
    let file = exe(name);
    std::env::var_os("PATH").and_then(|paths| std::env::split_paths(&paths).map(|p| p.join(&file)).find(|p| p.is_file()))
}

pub fn dir_size(path: &Path) -> u64 {
    let Ok(meta) = fs::symlink_metadata(path) else { return 0 };
    if meta.is_file() {
        return meta.len();
    }
    if !meta.is_dir() {
        return 0;
    }
    fs::read_dir(path).map(|d| d.flatten().map(|e| dir_size(&e.path())).sum()).unwrap_or(0)
}
