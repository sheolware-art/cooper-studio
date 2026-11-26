//! The built-in code search model: a small static embedding model (Model2Vec potion-base-8M, about 30 MB)
//! downloaded once into Cooper's data folder. The front end reads its files and computes the vectors itself,
//! so code search works without Ollama, an account or the internet after the first download.

use crate::fetch::{download, remote_size, send};
use serde::Serialize;
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::ipc::Channel;

static CANCEL: AtomicBool = AtomicBool::new(false);
static BUSY: AtomicBool = AtomicBool::new(false);

const NAME: &str = "potion-base-8M";
const FILES: [&str; 3] = ["config.json", "tokenizer.json", "model.safetensors"];

fn dir() -> Result<PathBuf, String> {
    Ok(crate::secrets::data("models").ok_or("The app data folder is not ready")?.join(NAME))
}

fn base() -> String {
    std::env::var("COOPER_STATIC_MODEL_BASE")
        .map(|b| b.trim_end_matches('/').to_string())
        .unwrap_or_else(|_| format!("https://huggingface.co/minishlab/{NAME}/resolve/main"))
}

#[derive(Serialize)]
pub struct Status {
    ready: bool,
    dir: String,
    name: String,
    busy: bool,
}

fn ready(d: &std::path::Path) -> bool {
    FILES.iter().all(|f| d.join(f).is_file())
}

#[tauri::command]
pub fn static_model_status() -> Result<Status, String> {
    let d = dir()?;
    Ok(Status { ready: ready(&d), dir: d.display().to_string(), name: NAME.into(), busy: BUSY.load(Ordering::SeqCst) })
}

fn fetch(channel: &Channel<String>) -> Result<String, String> {
    let d = dir()?;
    fs::create_dir_all(&d).map_err(|e| e.to_string())?;
    let b = base();
    for (i, f) in FILES.iter().enumerate() {
        let target = d.join(f);
        if target.is_file() {
            continue;
        }
        let url = format!("{b}/{f}");
        let total = remote_size(&url).unwrap_or(0);
        let part = d.join(format!("{f}.part"));
        download(&url, &part, total, i + 1, FILES.len(), &CANCEL, channel)?;
        fs::rename(&part, &target).map_err(|e| e.to_string())?;
    }
    send(channel, serde_json::json!({ "phase": "done" }));
    Ok(d.display().to_string())
}

#[tauri::command]
pub async fn static_model_get(channel: Channel<String>) -> Result<String, String> {
    if BUSY.swap(true, Ordering::SeqCst) {
        return Err("The code search model is already downloading".into());
    }
    CANCEL.store(false, Ordering::SeqCst);
    let r = tauri::async_runtime::spawn_blocking(move || fetch(&channel)).await.map_err(|e| e.to_string());
    BUSY.store(false, Ordering::SeqCst);
    r?
}

#[tauri::command]
pub fn static_model_cancel() {
    CANCEL.store(true, Ordering::SeqCst);
}

#[tauri::command]
pub fn static_model_remove() -> Result<(), String> {
    let d = dir()?;
    if d.exists() {
        fs::remove_dir_all(&d).map_err(|e| e.to_string())?;
    }
    Ok(())
}
