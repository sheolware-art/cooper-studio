use serde::Serialize;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Child, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use tauri::ipc::Channel;

use crate::fetch::{download, free_bytes, remote_size, send};

static SERVER: Mutex<Option<Child>> = Mutex::new(None);
static INSTALLING: AtomicBool = AtomicBool::new(false);
static CANCEL: AtomicBool = AtomicBool::new(false);

fn home() -> Result<PathBuf, String> {
    crate::secrets::data("ollama").ok_or_else(|| "The app data folder is not ready".to_string())
}

fn bin_in(dir: &Path) -> PathBuf {
    if cfg!(windows) { dir.join("ollama.exe") } else { dir.join("bin").join("ollama") }
}

fn local_bin() -> Option<PathBuf> {
    let bin = bin_in(&home().ok()?);
    bin.is_file().then_some(bin)
}

fn on_path(name: &str) -> Option<PathBuf> {
    let own = home().ok();
    std::env::var_os("PATH").and_then(|paths| {
        std::env::split_paths(&paths)
            .map(|p| p.join(crate::fetch::exe(name)))
            .find(|p| p.is_file() && own.as_ref().map_or(true, |h| !p.starts_with(h)))
    })
}

fn download_base() -> String {
    std::env::var("COOPER_OLLAMA_DOWNLOAD").unwrap_or_else(|_| "https://ollama.com/download".into()).trim_end_matches('/').to_string()
}

fn arch() -> Option<&'static str> {
    match std::env::consts::ARCH {
        "x86_64" => Some("amd64"),
        "aarch64" => Some("arm64"),
        _ => None,
    }
}

fn memory_mb() -> u64 {
    #[cfg(debug_assertions)]
    if let Some(mb) = std::env::var("COOPER_MEMORY_MB").ok().and_then(|v| v.trim().parse::<u64>().ok()) {
        return mb;
    }
    static FOUND: std::sync::OnceLock<u64> = std::sync::OnceLock::new();
    *FOUND.get_or_init(|| {
        #[cfg(target_os = "linux")]
        {
            fs::read_to_string("/proc/meminfo")
                .ok()
                .and_then(|t| t.lines().find(|l| l.starts_with("MemTotal:")).and_then(|l| l.split_whitespace().nth(1)).and_then(|k| k.parse::<u64>().ok()))
                .map(|kb| kb / 1024)
                .unwrap_or(0)
        }
        #[cfg(target_os = "macos")]
        {
            crate::fetch::command("sysctl")
                .args(["-n", "hw.memsize"])
                .stdin(Stdio::null())
                .stderr(Stdio::null())
                .output()
                .ok()
                .and_then(|o| String::from_utf8_lossy(&o.stdout).trim().parse::<u64>().ok())
                .map(|b| b / 1_048_576)
                .unwrap_or(0)
        }
        #[cfg(windows)]
        {
            crate::fetch::command("powershell")
                .args(["-NoProfile", "-NonInteractive", "-Command", "(Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory"])
                .stdin(Stdio::null())
                .stderr(Stdio::null())
                .output()
                .ok()
                .and_then(|o| String::from_utf8_lossy(&o.stdout).trim().parse::<u64>().ok())
                .map(|b| b / 1_048_576)
                .unwrap_or(0)
        }
        #[cfg(not(any(target_os = "linux", target_os = "macos", windows)))]
        {
            0
        }
    })
}

#[cfg(windows)]
fn gpu() -> &'static str {
    static FOUND: std::sync::OnceLock<&'static str> = std::sync::OnceLock::new();
    FOUND.get_or_init(|| {
        let out = crate::fetch::command("powershell")
            .args(["-NoProfile", "-NonInteractive", "-Command", "(Get-CimInstance Win32_VideoController).Name -join \"`n\""])
            .stdin(Stdio::null())
            .stderr(Stdio::null())
            .output();
        let names = out.map(|o| String::from_utf8_lossy(&o.stdout).to_lowercase()).unwrap_or_default();
        if names.contains("nvidia") { "nvidia" } else if names.contains("radeon") || names.contains("amd") { "amd" } else { "" }
    })
}

#[cfg(not(windows))]
fn gpu() -> &'static str {
    let mut found = "";
    if let Ok(cards) = fs::read_dir("/sys/class/drm") {
        for card in cards.flatten() {
            let vendor = fs::read_to_string(card.path().join("device").join("vendor")).unwrap_or_default();
            match vendor.trim() {
                "0x10de" => return "nvidia",
                "0x1002" => found = "amd",
                _ => {}
            }
        }
    }
    found
}

fn package_manager() -> &'static str {
    if cfg!(windows) {
        return if on_path("winget").is_some() { "winget" } else { "" };
    }
    for (bin, name) in [("/usr/bin/pacman", "pacman"), ("/usr/bin/apt-get", "apt"), ("/usr/bin/dnf", "dnf"), ("/usr/bin/zypper", "zypper")] {
        if Path::new(bin).exists() {
            return name;
        }
    }
    ""
}

fn server_running() -> bool {
    let mut guard = SERVER.lock().unwrap();
    if let Some(child) = guard.as_mut() {
        if matches!(child.try_wait(), Ok(None)) {
            return true;
        }
        *guard = None;
    }
    false
}

fn version_of(bin: &Path) -> String {
    let out = crate::fetch::command(bin).arg("--version").stdin(Stdio::null()).stderr(Stdio::null()).output();
    let text = out.map(|o| String::from_utf8_lossy(&o.stdout).to_string()).unwrap_or_default();
    text.lines().filter_map(|l| l.split_whitespace().last()).find(|w| w.chars().next().map_or(false, |c| c.is_ascii_digit())).unwrap_or("").to_string()
}

pub(crate) fn models_dir() -> Option<PathBuf> {
    if let Ok(p) = std::env::var("OLLAMA_MODELS") {
        return Some(PathBuf::from(p));
    }
    std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).map(|h| PathBuf::from(h).join(".ollama").join("models"))
}

#[derive(Serialize)]
pub struct Status {
    system: Option<String>,
    local: Option<String>,
    version: String,
    managed: bool,
    installing: bool,
    supported: bool,
    zstd: bool,
    gpu: &'static str,
    memory_mb: u64,
    package_manager: &'static str,
    download_mb: u64,
    models_mb: u64,
    models_path: String,
    log_path: String,
}

fn parts() -> Vec<String> {
    let Some(a) = arch() else { return vec![] };
    let (os, ext) = match std::env::consts::OS {
        "linux" => ("linux", "tar.zst"),
        "windows" => ("windows", "zip"),
        _ => return vec![],
    };
    let mut list = vec![format!("ollama-{os}-{a}.{ext}")];
    if gpu() == "amd" {
        list.push(format!("ollama-{os}-{a}-rocm.{ext}"));
    }
    list
}

fn latest() -> Result<String, String> {
    if let Ok(v) = std::env::var("COOPER_OLLAMA_LATEST") {
        return Ok(v);
    }
    let out = crate::fetch::command("curl")
        .args(["-fsSL", "--max-time", "20", "-H", "accept: application/vnd.github+json", "-H", "user-agent: Cooper-Studio", "https://api.github.com/repos/ollama/ollama/releases/latest"])
        .stdin(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .output()
        .map_err(|e| format!("curl could not start: {e}"))?;
    if !out.status.success() {
        return Err("Could not reach GitHub to check for a newer Ollama".into());
    }
    let v: serde_json::Value = serde_json::from_slice(&out.stdout).map_err(|_| "GitHub sent an unexpected answer".to_string())?;
    Ok(v["tag_name"].as_str().unwrap_or_default().trim_start_matches('v').to_string())
}

#[tauri::command]
pub async fn ollama_latest() -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(latest).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn ollama_status() -> Status {
    tauri::async_runtime::spawn_blocking(status_now).await.unwrap_or_else(|_| status_now())
}

fn status_now() -> Status {
    let local = local_bin();
    let system = on_path("ollama");
    let version = local.as_ref().or(system.as_ref()).map(|b| version_of(b)).unwrap_or_default();
    let estimate = if gpu() == "amd" { 2600 } else { 1500 };
    Status {
        system: system.map(|p| p.to_string_lossy().into()),
        local: local.map(|p| p.to_string_lossy().into()),
        version,
        managed: server_running(),
        installing: INSTALLING.load(Ordering::SeqCst),
        supported: !parts().is_empty(),
        zstd: cfg!(windows) || on_path("zstd").is_some(),
        gpu: gpu(),
        memory_mb: memory_mb(),
        package_manager: package_manager(),
        download_mb: estimate,
        models_mb: models_dir().map(|d| crate::fetch::dir_size(&d) / 1_048_576).unwrap_or(0),
        models_path: models_dir().map(|d| d.to_string_lossy().to_string()).unwrap_or_default(),
        log_path: home().map(|h| h.join("server.log").to_string_lossy().to_string()).unwrap_or_default(),
    }
}

fn extract(file: &Path, into: &Path) -> Result<(), String> {
    fs::create_dir_all(into).map_err(|e| e.to_string())?;
    let mut cmd = crate::fetch::command("tar");
    if !cfg!(windows) {
        cmd.args(["-I", "zstd"]);
    }
    let out = cmd
        .arg("-xf")
        .arg(file)
        .arg("-C")
        .arg(into)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .output()
        .map_err(|e| format!("tar could not start: {e}"))?;
    if out.status.success() {
        Ok(())
    } else {
        Err(format!("Unpacking failed: {}", String::from_utf8_lossy(&out.stderr).lines().last().unwrap_or("").trim()))
    }
}

fn install(channel: &Channel<String>) -> Result<String, String> {
    let list = parts();
    if list.is_empty() {
        return Err("Cooper can install Ollama on 64-bit Linux and Windows only; use ollama.com on this system".into());
    }
    if !cfg!(windows) && on_path("zstd").is_none() {
        return Err("Ollama's download is packed with zstd, which is missing. Install it first (for example: sudo pacman -S zstd)".into());
    }
    let home = home()?;
    fs::create_dir_all(&home).map_err(|e| e.to_string())?;
    let base = download_base();
    let mut sizes = Vec::new();
    for name in &list {
        sizes.push(remote_size(&format!("{base}/{name}")).unwrap_or(0));
    }
    let need: u64 = sizes.iter().sum::<u64>() * 3;
    if let Some(free) = free_bytes(&home) {
        if need > 0 && free < need {
            return Err(format!("Not enough free disk space: about {} GB is needed, {} GB is free", need / 1_000_000_000 + 1, free / 1_000_000_000));
        }
    }
    let staging = home.join("staging");
    let _ = fs::remove_dir_all(&staging);
    for (i, name) in list.iter().enumerate() {
        let file = home.join(name);
        download(&format!("{base}/{name}"), &file, sizes[i], i + 1, list.len(), &CANCEL, channel)?;
        send(channel, serde_json::json!({ "phase": "extract", "part": i + 1, "parts": list.len() }));
        extract(&file, &staging)?;
    }
    if !bin_in(&staging).is_file() {
        let _ = fs::remove_dir_all(&staging);
        return Err("The download did not contain the ollama program".into());
    }
    stop();
    let moves: &[&str] = if cfg!(windows) { &["ollama.exe", "lib"] } else { &["bin", "lib"] };
    for sub in moves {
        let target = home.join(sub);
        if target.is_dir() { let _ = fs::remove_dir_all(&target); } else { let _ = fs::remove_file(&target); }
        if staging.join(sub).exists() {
            fs::rename(staging.join(sub), &target).map_err(|e| e.to_string())?;
        }
    }
    let _ = fs::remove_dir_all(&staging);
    for name in &list {
        let _ = fs::remove_file(home.join(name));
    }
    let bin = bin_in(&home);
    crate::fetch::make_runnable(&bin);
    let version = version_of(&bin);
    send(channel, serde_json::json!({ "phase": "done", "version": version }));
    Ok(version)
}

#[tauri::command]
pub async fn ollama_install(channel: Channel<String>) -> Result<String, String> {
    if INSTALLING.swap(true, Ordering::SeqCst) {
        return Err("Ollama is already being installed".into());
    }
    CANCEL.store(false, Ordering::SeqCst);
    let result = tauri::async_runtime::spawn_blocking(move || install(&channel)).await.map_err(|e| e.to_string());
    INSTALLING.store(false, Ordering::SeqCst);
    result?
}

#[tauri::command]
pub fn ollama_cancel() {
    CANCEL.store(true, Ordering::SeqCst);
}

fn host_of(base: &str) -> String {
    base.trim_start_matches("http://").trim_start_matches("https://").trim_end_matches('/').to_string()
}

#[tauri::command]
pub fn ollama_start(base: Option<String>) -> Result<bool, String> {
    if server_running() {
        return Ok(true);
    }
    let base = crate::ai::ollama_base(base)?;
    let host = host_of(&base);
    if !(host.starts_with("127.0.0.1") || host.starts_with("localhost") || host.starts_with("[::1]")) {
        return Err("Cooper only starts Ollama for an address on this computer".into());
    }
    let bin = local_bin().or_else(|| on_path("ollama")).ok_or("Ollama is not installed")?;
    let home = home()?;
    fs::create_dir_all(&home).map_err(|e| e.to_string())?;
    let log = fs::File::create(home.join("server.log")).map_err(|e| e.to_string())?;
    let mut cmd = crate::fetch::command(&bin);
    cmd.arg("serve").env("OLLAMA_HOST", &host).stdin(Stdio::null()).stdout(log.try_clone().map_err(|e| e.to_string())?).stderr(log);
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
    }
    let child = cmd.spawn().map_err(|e| format!("Ollama could not start: {e}"))?;
    *SERVER.lock().unwrap() = Some(child);
    Ok(true)
}

pub fn stop() {
    if let Some(mut child) = SERVER.lock().unwrap().take() {
        #[cfg(unix)]
        unsafe {
            libc::kill(-(child.id() as i32), libc::SIGTERM);
        }
        #[cfg(not(unix))]
        {
            let _ = child.kill();
        }
        for _ in 0..30 {
            if matches!(child.try_wait(), Ok(Some(_))) {
                return;
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        let _ = child.kill();
        let _ = child.wait();
    }
}

#[tauri::command]
pub fn ollama_stop() {
    stop();
}

#[tauri::command]
pub fn ollama_remove() -> Result<String, String> {
    if INSTALLING.load(Ordering::SeqCst) {
        return Err("Wait until the installation has finished or cancel it".into());
    }
    stop();
    let home = home()?;
    if home.exists() {
        fs::remove_dir_all(&home).map_err(|e| format!("Could not remove Ollama: {e}"))?;
    }
    Ok(models_dir().map(|d| d.to_string_lossy().to_string()).unwrap_or_default())
}

#[tauri::command]
pub async fn ollama_delete_model(base: Option<String>, name: String) -> Result<(), String> {
    if name.is_empty() || !name.chars().all(|c| c.is_ascii_alphanumeric() || "-_.:/".contains(c)) {
        return Err("Bad model name".into());
    }
    let url = format!("{}/api/delete", crate::ai::ollama_base(base)?);
    tauri::async_runtime::spawn_blocking(move || {
        let body = serde_json::json!({ "model": name }).to_string();
        let out = crate::fetch::command("curl")
            .args(["-s", "-o", "/dev/null", "-w", "%{http_code}", "-X", "DELETE", "-H", "content-type: application/json", "--data-binary", &body, "--max-time", "30", &url])
            .stdin(Stdio::null())
            .output()
            .map_err(|e| e.to_string())?;
        let code = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if code == "200" { Ok(()) } else { Err(format!("Ollama could not delete the model (error {code})")) }
    })
    .await
    .map_err(|e| e.to_string())?
}

static IMPORT: Mutex<Option<u32>> = Mutex::new(None);

fn clean_line(raw: &str) -> String {
    let mut out = String::new();
    let mut chars = raw.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\u{1b}' {
            if chars.peek() == Some(&'[') {
                chars.next();
                while let Some(n) = chars.next() {
                    if n.is_ascii_alphabetic() {
                        break;
                    }
                }
            }
            continue;
        }
        if !c.is_control() {
            out.push(c);
        }
    }
    out.trim().to_string()
}

fn import(path: &str, name: &str, base: Option<String>, channel: &Channel<String>) -> Result<(), String> {
    let file = PathBuf::from(path);
    if !file.is_file() || !path.to_lowercase().ends_with(".gguf") {
        return Err("Pick a .gguf model file".into());
    }
    let ok_name = !name.is_empty()
        && name.len() <= 80
        && name.chars().next().map_or(false, |c| c.is_ascii_alphanumeric())
        && name.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || "._-:".contains(c))
        && name.matches(':').count() <= 1;
    if !ok_name {
        return Err("Use a name with small letters, digits, dots and dashes, like qwen-local".into());
    }
    let base = crate::ai::ollama_base(base)?;
    let bin = local_bin().or_else(|| on_path("ollama")).ok_or("Ollama is not installed")?;
    let work = home()?.join(format!("import-{}", std::process::id()));
    let _ = fs::remove_dir_all(&work);
    fs::create_dir_all(&work).map_err(|e| e.to_string())?;
    let link = work.join("model.gguf");
    #[cfg(unix)]
    std::os::unix::fs::symlink(&file, &link).map_err(|e| e.to_string())?;
    #[cfg(not(unix))]
    if fs::hard_link(&file, &link).is_err() {
        fs::copy(&file, &link).map_err(|e| e.to_string())?;
    }
    let modelfile = work.join("Modelfile");
    fs::write(&modelfile, format!("FROM {}\n", link.to_string_lossy())).map_err(|e| e.to_string())?;
    let mut cmd = crate::fetch::command(&bin);
    cmd.arg("create").arg(name).arg("-f").arg(&modelfile).current_dir(&work).env("OLLAMA_HOST", host_of(&base)).env("NO_COLOR", "1").stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
    }
    let mut child = cmd.spawn().map_err(|e| format!("Ollama could not start: {e}"))?;
    *IMPORT.lock().unwrap() = Some(child.id());
    let last = std::sync::Arc::new(Mutex::new(String::new()));
    let mut readers = Vec::new();
    for stream in [child.stdout.take().map(|s| Box::new(s) as Box<dyn std::io::Read + Send>), child.stderr.take().map(|s| Box::new(s) as Box<dyn std::io::Read + Send>)].into_iter().flatten() {
        let channel = channel.clone();
        let last = last.clone();
        readers.push(std::thread::spawn(move || {
            let mut stream = stream;
            let mut buf = [0u8; 4096];
            let mut pending = String::new();
            loop {
                let n = match stream.read(&mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => n,
                };
                pending.push_str(&String::from_utf8_lossy(&buf[..n]));
                while let Some(i) = pending.find(|c| c == '\n' || c == '\r') {
                    let line = clean_line(&pending[..i]);
                    pending.drain(..=i);
                    if line.is_empty() {
                        continue;
                    }
                    let pct = line.split_whitespace().filter_map(|w| w.strip_suffix('%')).filter_map(|w| w.parse::<f64>().ok()).last();
                    send(&channel, serde_json::json!({ "phase": "import", "line": line, "pct": pct }));
                    *last.lock().unwrap() = line;
                }
            }
            let line = clean_line(&pending);
            if !line.is_empty() {
                *last.lock().unwrap() = line;
            }
        }));
    }
    let status = child.wait().map_err(|e| e.to_string());
    for r in readers {
        let _ = r.join();
    }
    *IMPORT.lock().unwrap() = None;
    let _ = fs::remove_dir_all(&work);
    let status = status?;
    if status.success() {
        Ok(())
    } else if CANCEL.load(Ordering::SeqCst) {
        Err("Cancelled".into())
    } else {
        let last = last.lock().unwrap().clone();
        Err(format!("Ollama could not import the file: {}", last.trim_start_matches("Error:").trim()))
    }
}

#[tauri::command]
pub async fn ollama_import(path: String, name: String, base: Option<String>, channel: Channel<String>) -> Result<(), String> {
    if IMPORT.lock().unwrap().is_some() {
        return Err("Another import is running".into());
    }
    CANCEL.store(false, Ordering::SeqCst);
    tauri::async_runtime::spawn_blocking(move || import(&path, &name, base, &channel)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn ollama_import_cancel() {
    if let Some(pid) = *IMPORT.lock().unwrap() {
        CANCEL.store(true, Ordering::SeqCst);
        #[cfg(unix)]
        unsafe {
            libc::kill(-(pid as i32), libc::SIGTERM);
        }
        #[cfg(windows)]
        {
            let _ = crate::fetch::command("taskkill").args(["/PID", &pid.to_string(), "/T", "/F"]).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).status();
        }
    }
}
