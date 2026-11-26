use serde::Serialize;
use std::io::{Read, Seek, SeekFrom};
use tauri::{AppHandle, Manager};

pub const LOG_NAME: &str = "cooper";

#[derive(Serialize)]
pub struct LogTail {
    path: String,
    text: String,
}

#[derive(Serialize)]
pub struct Details {
    os: String,
    arch: String,
    kernel: String,
    desktop: String,
    session: String,
}

fn log_file(app: &AppHandle) -> Option<std::path::PathBuf> {
    app.path().app_log_dir().ok().map(|d| d.join(format!("{LOG_NAME}.log")))
}

#[tauri::command]
pub fn app_log_tail(app: AppHandle, lines: Option<usize>) -> Result<LogTail, String> {
    let path = log_file(&app).ok_or("Cooper has no log folder")?;
    let want = lines.unwrap_or(200).clamp(1, 2000);
    let mut text = String::new();
    if let Ok(mut f) = std::fs::File::open(&path) {
        let len = f.metadata().map(|m| m.len()).unwrap_or(0);
        let start = len.saturating_sub(256 * 1024);
        let _ = f.seek(SeekFrom::Start(start));
        let mut buf = Vec::new();
        let _ = f.read_to_end(&mut buf);
        let all = String::from_utf8_lossy(&buf).to_string();
        let kept: Vec<&str> = all.lines().collect();
        text = kept[kept.len().saturating_sub(want)..].join("\n");
    }
    Ok(LogTail { path: path.to_string_lossy().to_string(), text })
}

#[tauri::command]
pub fn app_log_write(level: String, message: String) {
    let message: String = message.chars().take(4000).collect();
    match level.as_str() {
        "error" => log::error!(target: "page", "{message}"),
        "warn" => log::warn!(target: "page", "{message}"),
        _ => log::info!(target: "page", "{message}"),
    }
}

#[tauri::command]
pub fn app_log_folder(app: AppHandle) -> Result<String, String> {
    let dir = app.path().app_log_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.to_string_lossy().to_string())
}

fn os_name() -> String {
    if cfg!(target_os = "linux") {
        if let Ok(text) = std::fs::read_to_string("/etc/os-release") {
            if let Some(line) = text.lines().find(|l| l.starts_with("PRETTY_NAME=")) {
                return line.trim_start_matches("PRETTY_NAME=").trim_matches('"').to_string();
            }
        }
        return "Linux".into();
    }
    if cfg!(target_os = "macos") {
        let v = std::process::Command::new("sw_vers").arg("-productVersion").output().ok().map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string()).unwrap_or_default();
        return format!("macOS {v}").trim().to_string();
    }
    if cfg!(windows) {
        return "Windows".into();
    }
    std::env::consts::OS.into()
}

fn kernel() -> String {
    if cfg!(unix) {
        return std::process::Command::new("uname").arg("-r").output().ok().map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string()).unwrap_or_default();
    }
    String::new()
}

#[tauri::command]
pub fn app_details() -> Details {
    Details {
        os: os_name(),
        arch: std::env::consts::ARCH.into(),
        kernel: kernel(),
        desktop: std::env::var("XDG_CURRENT_DESKTOP").unwrap_or_default(),
        session: std::env::var("XDG_SESSION_TYPE").unwrap_or_default(),
    }
}
