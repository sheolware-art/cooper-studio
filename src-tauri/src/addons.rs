use serde::Serialize;
use std::fs;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::ipc::Channel;

use crate::fetch::{command, dir_size, download, guarded, remote_size, send, sha256_of};

static INSTALLING: AtomicBool = AtomicBool::new(false);
static CANCEL: AtomicBool = AtomicBool::new(false);

fn home() -> Result<PathBuf, String> {
    crate::secrets::data("debugpy").ok_or_else(|| "The app data folder is not ready".to_string())
}

fn lib() -> Option<PathBuf> {
    let dir = home().ok()?.join("lib");
    dir.join("debugpy").join("__init__.py").is_file().then_some(dir)
}

#[derive(Serialize)]
pub struct Debugpy {
    installed: bool,
    path: String,
    version: String,
    installing: bool,
}

#[tauri::command]
pub fn debugpy_status() -> Debugpy {
    let version = home().ok().and_then(|h| fs::read_to_string(h.join("version.txt")).ok()).unwrap_or_default().trim().to_string();
    Debugpy {
        installed: lib().is_some(),
        path: lib().map(|p| p.to_string_lossy().to_string()).unwrap_or_default(),
        version,
        installing: INSTALLING.load(Ordering::SeqCst),
    }
}

fn wheel() -> Result<(String, String, String), String> {
    if let Ok(base) = std::env::var("COOPER_DEBUGPY_DOWNLOAD") {
        return Ok((format!("{}/debugpy-test-py2.py3-none-any.whl", base.trim_end_matches('/')), String::new(), "test".into()));
    }
    let out = command("curl")
        .args(["-fsSL", "--max-time", "30", "-H", "user-agent: Cooper-Studio", "https://pypi.org/pypi/debugpy/json"])
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .map_err(|e| format!("curl could not start: {e}"))?;
    if !out.status.success() {
        return Err("Could not reach PyPI to find debugpy".into());
    }
    let j: serde_json::Value = serde_json::from_slice(&out.stdout).map_err(|_| "PyPI sent an unexpected answer".to_string())?;
    let version = j["info"]["version"].as_str().unwrap_or_default().to_string();
    for u in j["urls"].as_array().into_iter().flatten() {
        let name = u["filename"].as_str().unwrap_or_default();
        let url = u["url"].as_str().unwrap_or_default();
        if name.ends_with("-py2.py3-none-any.whl") && url.starts_with("https://files.pythonhosted.org/") {
            return Ok((url.to_string(), u["digests"]["sha256"].as_str().unwrap_or_default().to_lowercase(), version));
        }
    }
    Err("PyPI has no ready-made debugpy package for every system".into())
}

fn unzip(python: &str, file: &std::path::Path, into: &std::path::Path) -> Result<(), String> {
    let _ = fs::remove_dir_all(into);
    fs::create_dir_all(into).map_err(|e| e.to_string())?;
    let out = command(python).args(["-m", "zipfile", "-e"]).arg(file).arg(into).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::piped()).output();
    match out {
        Ok(o) if o.status.success() => Ok(()),
        _ => crate::fetch::unpack(file, into),
    }
}

fn install(python: &str, channel: &Channel<String>) -> Result<String, String> {
    let home = home()?;
    fs::create_dir_all(&home).map_err(|e| e.to_string())?;
    send(channel, serde_json::json!({ "phase": "find" }));
    let (url, sha, version) = wheel()?;
    let total = remote_size(&url).unwrap_or(0);
    let file = home.join("debugpy.whl");
    download(&url, &file, total, 1, 1, &CANCEL, channel)?;
    if !sha.is_empty() {
        send(channel, serde_json::json!({ "phase": "verify" }));
        if sha256_of(&file).as_deref() != Some(sha.as_str()) {
            let _ = fs::remove_file(&file);
            return Err("The debugpy download was damaged; try again".into());
        }
    }
    send(channel, serde_json::json!({ "phase": "extract" }));
    let staging = home.join("staging");
    unzip(python, &file, &staging)?;
    if !staging.join("debugpy").join("__init__.py").is_file() {
        let _ = fs::remove_dir_all(&staging);
        return Err("The download did not contain debugpy".into());
    }
    let _ = fs::remove_dir_all(home.join("lib"));
    fs::rename(&staging, home.join("lib")).map_err(|e| e.to_string())?;
    let _ = fs::remove_file(&file);
    let _ = fs::write(home.join("version.txt"), &version);
    send(channel, serde_json::json!({ "phase": "done", "version": version }));
    Ok(version)
}

#[tauri::command]
pub async fn debugpy_install(python: Option<String>, channel: Channel<String>) -> Result<String, String> {
    let python = python.filter(|p| !p.trim().is_empty()).unwrap_or_else(|| if cfg!(windows) { "python".into() } else { "python3".into() });
    tauri::async_runtime::spawn_blocking(move || guarded(&INSTALLING, &CANCEL, "debugpy", || install(&python, &channel))).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn debugpy_latest() -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(|| wheel().map(|w| w.2)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn debugpy_cancel() {
    CANCEL.store(true, Ordering::SeqCst);
}

#[tauri::command]
pub fn debugpy_remove() -> Result<(), String> {
    if INSTALLING.load(Ordering::SeqCst) {
        return Err("Wait until the download has finished or cancel it".into());
    }
    let home = home()?;
    if home.exists() {
        fs::remove_dir_all(&home).map_err(|e| format!("Could not remove debugpy: {e}"))?;
    }
    Ok(())
}

#[tauri::command]
pub fn debug_build_dir() -> Result<String, String> {
    let dir = std::env::temp_dir().join("cooper-debug");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.to_string_lossy().to_string())
}

#[derive(Serialize)]
pub struct Usage {
    ollama: u64,
    ollama_models: u64,
    whisper: u64,
    piper: u64,
    debugpy: u64,
    lsp: u64,
}

#[tauri::command]
pub async fn addons_usage() -> Usage {
    tauri::async_runtime::spawn_blocking(|| {
        let size = |name: &str| crate::secrets::data(name).map(|p| dir_size(&p)).unwrap_or(0);
        Usage {
            ollama: size("ollama"),
            ollama_models: crate::ollama::models_dir().map(|d| dir_size(&d)).unwrap_or(0),
            whisper: size("whisper"),
            piper: size("piper"),
            debugpy: size("debugpy"),
            lsp: size("tools"),
        }
    })
    .await
    .unwrap_or(Usage { ollama: 0, ollama_models: 0, whisper: 0, piper: 0, debugpy: 0, lsp: 0 })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore]
    fn real_debugpy() {
        let dir = std::env::temp_dir().join(format!("cooper-real-debugpy-{}", std::process::id()));
        crate::secrets::init_at(dir.clone());
        let channel: Channel<String> = Channel::new(|_| Ok(()));
        let version = install("python3", &channel).unwrap();
        let lib = lib().unwrap();
        println!("debugpy {version} {} adapter={}", lib.display(), lib.join("debugpy").join("adapter").join("__main__.py").is_file());
        assert!(lib.join("debugpy").join("adapter").join("__main__.py").is_file());
        let _ = fs::remove_dir_all(&dir);
    }
}
