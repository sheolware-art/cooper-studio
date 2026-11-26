//! The AI assistant's own browser: a Chrome, Chromium, Edge or Brave that Cooper starts with a profile of
//! its own (none of the user's logins or cookies) and drives over the DevTools protocol from the front end.
//! Only Cooper's window may connect to it (`--remote-allow-origins`), and it is closed when Cooper exits.

use serde::Serialize;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::Manager;

static CHROME: Mutex<Option<Child>> = Mutex::new(None);

#[derive(Serialize)]
pub struct Started {
    port: u16,
    path: String,
    browser: String,
}

fn on_path(names: &[&str]) -> Vec<PathBuf> {
    let mut out = Vec::new();
    let Some(paths) = std::env::var_os("PATH") else { return out };
    for dir in std::env::split_paths(&paths) {
        for name in names {
            let p = dir.join(name);
            if p.is_file() {
                out.push(p);
            }
            #[cfg(windows)]
            {
                let p = dir.join(format!("{name}.exe"));
                if p.is_file() {
                    out.push(p);
                }
            }
        }
    }
    out
}

fn candidates(custom: Option<String>) -> Vec<PathBuf> {
    let mut out = Vec::new();
    if let Some(c) = custom.filter(|c| !c.trim().is_empty()) {
        out.push(PathBuf::from(c.trim()));
    }
    if let Ok(c) = std::env::var("COOPER_BROWSER") {
        out.push(PathBuf::from(c));
    }
    #[cfg(target_os = "macos")]
    {
        for app in [
            "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
            "/Applications/Chromium.app/Contents/MacOS/Chromium",
            "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
            "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
        ] {
            out.push(PathBuf::from(app));
        }
    }
    #[cfg(windows)]
    {
        for var in ["ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"] {
            if let Ok(base) = std::env::var(var) {
                let base = PathBuf::from(base);
                out.push(base.join("Google\\Chrome\\Application\\chrome.exe"));
                out.push(base.join("Microsoft\\Edge\\Application\\msedge.exe"));
                out.push(base.join("BraveSoftware\\Brave-Browser\\Application\\brave.exe"));
                out.push(base.join("Chromium\\Application\\chrome.exe"));
            }
        }
    }
    out.extend(on_path(&[
        "google-chrome-stable",
        "google-chrome",
        "chromium",
        "chromium-browser",
        "microsoft-edge-stable",
        "microsoft-edge",
        "brave-browser",
        "brave",
        "chrome",
        "msedge",
    ]));
    out
}

pub fn stop() {
    if let Ok(mut guard) = CHROME.lock() {
        if let Some(mut child) = guard.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

fn start(app: &tauri::AppHandle, origin: &str, headless: bool, custom: Option<String>) -> Result<Started, String> {
    stop();
    let exe = candidates(custom)
        .into_iter()
        .find(|p| p.is_file())
        .ok_or("No Chrome, Chromium, Edge or Brave was found on this computer. Install one of them, or set its path in Settings → AI.")?;
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("browser-profile");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let port_file = dir.join("DevToolsActivePort");
    let _ = std::fs::remove_file(&port_file);
    let mut cmd = Command::new(&exe);
    cmd.arg("--remote-debugging-port=0")
        .arg(format!("--remote-allow-origins={origin}"))
        .arg(format!("--user-data-dir={}", dir.display()))
        .args([
            "--no-first-run",
            "--no-default-browser-check",
            "--disable-sync",
            "--disable-background-networking",
            "--disable-component-update",
            "--disable-domain-reliability",
            "--no-pings",
            "--disable-features=Translate,MediaRouter",
            "--window-size=1280,900",
        ]);
    if headless {
        cmd.arg("--headless=new");
    }
    cmd.arg("about:blank").stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    let child = cmd.spawn().map_err(|e| format!("Could not start {}: {e}", exe.display()))?;
    *CHROME.lock().map_err(|e| e.to_string())? = Some(child);
    let until = Instant::now() + Duration::from_secs(20);
    loop {
        if let Ok(text) = std::fs::read_to_string(&port_file) {
            let mut lines = text.lines();
            if let (Some(p), Some(w)) = (lines.next(), lines.next()) {
                if let Ok(port) = p.trim().parse::<u16>() {
                    return Ok(Started { port, path: w.trim().to_string(), browser: exe.display().to_string() });
                }
            }
        }
        if let Ok(mut guard) = CHROME.lock() {
            if let Some(child) = guard.as_mut() {
                if let Ok(Some(status)) = child.try_wait() {
                    guard.take();
                    return Err(format!("The browser closed right away ({status}). If it is already open with the same profile, close it and try again."));
                }
            }
        }
        if Instant::now() > until {
            stop();
            return Err("The browser did not start in time".into());
        }
        std::thread::sleep(Duration::from_millis(100));
    }
}

#[tauri::command]
pub async fn browser_start(app: tauri::AppHandle, origin: String, headless: bool, path: Option<String>) -> Result<Started, String> {
    if !(origin.starts_with("tauri://") || origin.starts_with("http://tauri.localhost") || origin.starts_with("https://tauri.localhost") || origin.starts_with("http://localhost")) {
        return Err("Unexpected origin".into());
    }
    tauri::async_runtime::spawn_blocking(move || start(&app, &origin, headless, path)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn browser_stop() {
    stop();
}

#[tauri::command]
pub fn browser_running() -> bool {
    CHROME
        .lock()
        .map(|mut g| g.as_mut().map(|c| matches!(c.try_wait(), Ok(None))).unwrap_or(false))
        .unwrap_or(false)
}
