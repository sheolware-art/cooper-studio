use std::path::PathBuf;
use std::process::{Command, Stdio};

fn as_folder(raw: &str) -> Option<String> {
    let p = PathBuf::from(raw);
    p.is_dir().then(|| p.canonicalize().unwrap_or(p).to_string_lossy().to_string())
}

#[tauri::command]
pub fn launch_folder() -> Option<String> {
    if let Some(f) = std::env::var("COOPER_OPEN_FOLDER").ok().and_then(|f| as_folder(&f)) {
        return Some(f);
    }
    std::env::args().skip(1).filter(|a| !a.starts_with('-')).find_map(|a| as_folder(&a))
}

#[tauri::command]
pub fn new_window(folder: Option<String>) -> Result<(), String> {
    if let Some(f) = &folder {
        if !PathBuf::from(f).is_dir() {
            return Err(format!("{f} is not a folder"));
        }
    }
    if let Ok(log) = std::env::var("COOPER_NEW_WINDOW_LOG") {
        use std::io::Write;
        let mut file = std::fs::OpenOptions::new().create(true).append(true).open(log).map_err(|e| e.to_string())?;
        writeln!(file, "{}", folder.unwrap_or_default()).map_err(|e| e.to_string())?;
        return Ok(());
    }
    let exe = std::env::var_os("APPIMAGE").map(PathBuf::from).or_else(|| std::env::current_exe().ok()).ok_or("Cooper could not find its own program file")?;
    let mut cmd = Command::new(exe);
    cmd.env_remove("COOPER_OPEN_FOLDER").env_remove("WEBKIT_INSPECTOR_HTTP_SERVER").stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    if let Some(f) = folder {
        cmd.env("COOPER_OPEN_FOLDER", f);
    }
    cmd.spawn().map_err(|e| format!("Could not open a new window: {e}"))?;
    Ok(())
}
