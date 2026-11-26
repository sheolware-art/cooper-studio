use serde::Serialize;
use std::fs;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::{Duration, Instant};
use tauri::ipc::Channel;

use crate::fetch::{download, exe, find_dir_with, free_bytes, guarded, make_runnable, remote_size, send, sha256_header, sha256_of, unbase64, unpack};

static INSTALLING: AtomicBool = AtomicBool::new(false);
static CANCEL: AtomicBool = AtomicBool::new(false);
static SEQ: AtomicU64 = AtomicU64::new(0);

const MODELS: [(&str, u64); 3] = [("base", 148), ("small", 488), ("large-v3-turbo-q5_0", 574)];

fn home() -> Result<PathBuf, String> {
    crate::secrets::data("whisper").ok_or_else(|| "The app data folder is not ready".to_string())
}

fn bin() -> Option<PathBuf> {
    let b = home().ok()?.join("bin").join(exe("whisper-cli"));
    b.is_file().then_some(b)
}

fn valid_model(name: &str) -> bool {
    !name.is_empty() && name.len() <= 60 && !name.contains("..") && name.chars().next().is_some_and(|c| c.is_ascii_alphanumeric()) && name.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || "._-".contains(c))
}

fn model_file(name: &str) -> Result<PathBuf, String> {
    if !valid_model(name) {
        return Err("Unknown Whisper model".into());
    }
    Ok(home()?.join("models").join(format!("ggml-{name}.bin")))
}

fn asset_name() -> Option<&'static str> {
    match (std::env::consts::OS, std::env::consts::ARCH) {
        ("linux", "x86_64") => Some("whisper-bin-ubuntu-x64.tar.gz"),
        ("linux", "aarch64") => Some("whisper-bin-ubuntu-arm64.tar.gz"),
        ("windows", "x86_64") => Some("whisper-bin-x64.zip"),
        _ => None,
    }
}

fn test_base() -> Option<String> {
    std::env::var("COOPER_WHISPER_DOWNLOAD").ok().map(|b| b.trim_end_matches('/').to_string())
}

#[derive(Serialize)]
pub struct Model {
    name: String,
    mb: u64,
    installed: bool,
}

fn installed_models() -> Vec<(String, u64)> {
    let Ok(dir) = home().map(|h| h.join("models")) else { return vec![] };
    let mut out: Vec<(String, u64)> = fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| {
            let n = e.file_name().to_string_lossy().to_string();
            let name = n.strip_prefix("ggml-")?.strip_suffix(".bin")?.to_string();
            valid_model(&name).then(|| (name, e.metadata().map(|m| m.len() / 1_000_000).unwrap_or(0)))
        })
        .collect();
    out.sort();
    out
}

#[derive(Serialize)]
pub struct Status {
    installed: bool,
    version: String,
    installing: bool,
    supported: bool,
    models: Vec<Model>,
}

#[tauri::command]
pub fn whisper_status() -> Status {
    let version = home().ok().and_then(|h| fs::read_to_string(h.join("version.txt")).ok()).unwrap_or_default().trim().to_string();
    Status {
        installed: bin().is_some(),
        version,
        installing: INSTALLING.load(Ordering::SeqCst),
        supported: asset_name().is_some(),
        models: {
            let mut list: Vec<Model> = MODELS.iter().map(|(name, mb)| Model { name: name.to_string(), mb: *mb, installed: model_file(name).map(|f| f.is_file()).unwrap_or(false) }).collect();
            for (name, mb) in installed_models() {
                if !list.iter().any(|m| m.name == name) {
                    list.push(Model { name, mb, installed: true });
                }
            }
            list
        },
    }
}

fn latest_release(asset: &str) -> Result<(String, String), String> {
    if let Some(base) = test_base() {
        return Ok((format!("{base}/{asset}"), "test".into()));
    }
    let out = crate::fetch::command("curl")
        .args(["-fsSL", "--max-time", "30", "-H", "accept: application/vnd.github+json", "-H", "user-agent: Cooper-Studio", "https://api.github.com/repos/ggml-org/whisper.cpp/releases?per_page=15"])
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .map_err(|e| format!("curl could not start: {e}"))?;
    if !out.status.success() {
        return Err("Could not reach GitHub to find the latest Whisper build".into());
    }
    let list: serde_json::Value = serde_json::from_slice(&out.stdout).map_err(|_| "GitHub sent an unexpected answer".to_string())?;
    let want = asset.to_string();
    for release in list.as_array().into_iter().flatten() {
        if release["draft"].as_bool() == Some(true) || release["prerelease"].as_bool() == Some(true) {
            continue;
        }
        for a in release["assets"].as_array().into_iter().flatten() {
            if a["name"].as_str() == Some(want.as_str()) {
                let url = a["browser_download_url"].as_str().unwrap_or_default().to_string();
                if url.starts_with("https://github.com/ggml-org/whisper.cpp/releases/download/") {
                    return Ok((url, release["tag_name"].as_str().unwrap_or_default().to_string()));
                }
            }
        }
    }
    Err("No ready-made Whisper build for this computer was found on GitHub".into())
}

fn install(channel: &Channel<String>) -> Result<String, String> {
    let asset = asset_name().ok_or("Cooper can install Whisper on 64-bit Linux and Windows only")?;
    let home = home()?;
    fs::create_dir_all(&home).map_err(|e| e.to_string())?;
    send(channel, serde_json::json!({ "phase": "find" }));
    let (url, tag) = latest_release(asset)?;
    let total = remote_size(&url).unwrap_or(0);
    if let Some(free) = free_bytes(&home) {
        if total > 0 && free < total * 4 {
            return Err("Not enough free disk space for Whisper".into());
        }
    }
    let file = home.join(if asset.ends_with(".zip") { "whisper.zip" } else { "whisper.tar.gz" });
    download(&url, &file, total, 1, 1, &CANCEL, channel)?;
    send(channel, serde_json::json!({ "phase": "extract", "part": 1, "parts": 1 }));
    let staging = home.join("staging");
    unpack(&file, &staging)?;
    let Some(source) = find_dir_with(&staging, &exe("whisper-cli"), 3) else {
        let _ = fs::remove_dir_all(&staging);
        return Err("The download did not contain whisper-cli".into());
    };
    let _ = fs::remove_dir_all(home.join("bin"));
    fs::rename(&source, home.join("bin")).map_err(|e| e.to_string())?;
    let _ = fs::remove_dir_all(&staging);
    let _ = fs::remove_file(&file);
    make_runnable(&home.join("bin").join(exe("whisper-cli")));
    let _ = fs::write(home.join("version.txt"), &tag);
    send(channel, serde_json::json!({ "phase": "done", "version": tag }));
    Ok(tag)
}

#[tauri::command]
pub async fn whisper_install(channel: Channel<String>) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || guarded(&INSTALLING, &CANCEL, "Whisper", || install(&channel))).await.map_err(|e| e.to_string())?
}

fn fetch_model(name: &str, channel: &Channel<String>) -> Result<(), String> {
    let target = model_file(name)?;
    if target.is_file() {
        return Ok(());
    }
    let dir = target.parent().ok_or("Bad model path")?.to_path_buf();
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let url = match test_base() {
        Some(base) => format!("{base}/ggml-{name}.bin"),
        None => format!("https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-{name}.bin"),
    };
    let total = remote_size(&url).unwrap_or(0);
    if let Some(free) = free_bytes(&dir) {
        if total > 0 && free < total + 200_000_000 {
            return Err("Not enough free disk space for this model".into());
        }
    }
    let part = dir.join(format!("ggml-{name}.bin.part"));
    download(&url, &part, total, 1, 1, &CANCEL, channel)?;
    if let Some(want) = sha256_header(&url) {
        send(channel, serde_json::json!({ "phase": "verify" }));
        if sha256_of(&part).as_deref() != Some(want.as_str()) {
            let _ = fs::remove_file(&part);
            return Err("The model download was damaged; try again".into());
        }
    }
    fs::rename(&part, &target).map_err(|e| e.to_string())?;
    send(channel, serde_json::json!({ "phase": "done" }));
    Ok(())
}

fn catalog() -> Result<Vec<Model>, String> {
    let url = match test_base() {
        Some(base) => format!("{base}/tree.json"),
        None => "https://huggingface.co/api/models/ggerganov/whisper.cpp/tree/main".to_string(),
    };
    let out = crate::fetch::command("curl").args(["-fsSL", "--max-time", "30", "-H", "user-agent: Cooper-Studio", &url]).stdin(Stdio::null()).stderr(Stdio::null()).output().map_err(|e| format!("curl could not start: {e}"))?;
    if !out.status.success() {
        return Err("Could not reach Hugging Face to list the Whisper models".into());
    }
    let list: serde_json::Value = serde_json::from_slice(&out.stdout).map_err(|_| "Hugging Face sent an unexpected answer".to_string())?;
    let have = installed_models();
    let mut models: Vec<Model> = list
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|f| {
            let path = f["path"].as_str()?;
            let name = path.strip_prefix("ggml-")?.strip_suffix(".bin")?.to_string();
            if !valid_model(&name) || name.contains("encoder") {
                return None;
            }
            let bytes = f["lfs"]["size"].as_u64().or_else(|| f["size"].as_u64()).unwrap_or(0);
            let installed = have.iter().any(|(n, _)| *n == name);
            Some(Model { name, mb: bytes / 1_000_000, installed })
        })
        .collect();
    models.sort_by(|a, b| a.mb.cmp(&b.mb).then(a.name.cmp(&b.name)));
    Ok(models)
}

#[tauri::command]
pub async fn whisper_catalog() -> Result<Vec<Model>, String> {
    tauri::async_runtime::spawn_blocking(catalog).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn whisper_latest() -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let asset = asset_name().ok_or("Cooper can install Whisper on 64-bit Linux and Windows only")?;
        latest_release(asset).map(|(_, tag)| tag)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn whisper_get_model(name: String, channel: Channel<String>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || guarded(&INSTALLING, &CANCEL, "Whisper", || fetch_model(&name, &channel))).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn whisper_cancel() {
    CANCEL.store(true, Ordering::SeqCst);
}

#[tauri::command]
pub fn whisper_delete_model(name: String) -> Result<(), String> {
    let f = model_file(&name)?;
    if f.exists() {
        fs::remove_file(f).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn whisper_remove() -> Result<(), String> {
    if INSTALLING.load(Ordering::SeqCst) {
        return Err("Wait until the download has finished or cancel it".into());
    }
    let home = home()?;
    if home.exists() {
        fs::remove_dir_all(&home).map_err(|e| format!("Could not remove Whisper: {e}"))?;
    }
    Ok(())
}

fn transcribe(audio: &str, lang: &str, model: &str) -> Result<String, String> {
    let cli = bin().ok_or("Whisper is not installed")?;
    let file = model_file(model)?;
    if !file.is_file() {
        return Err(format!("The Whisper model {model} is not downloaded"));
    }
    let lang = if lang.is_empty() || !lang.chars().all(|c| c.is_ascii_lowercase()) || lang.len() > 3 { "auto" } else { lang };
    let wav = unbase64(audio)?;
    let tmp = home()?.join(format!("rec-{}-{}.wav", std::process::id(), SEQ.fetch_add(1, Ordering::SeqCst)));
    fs::write(&tmp, &wav).map_err(|e| e.to_string())?;
    let threads = std::thread::available_parallelism().map(|n| n.get().clamp(1, 8)).unwrap_or(4).to_string();
    let lib = cli.parent().map(|p| p.to_path_buf()).unwrap_or_default();
    let log = home()?.join("last.log");
    let err = fs::File::create(&log).map_err(|e| e.to_string())?;
    let mut cmd = crate::fetch::command(&cli);
    cmd.args(["-m"]).arg(&file).args(["-f"]).arg(&tmp).args(["-l", lang, "-t", &threads, "-nt", "-np"]).env("LD_LIBRARY_PATH", &lib).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(err);
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
    }
    let child = cmd.spawn();
    let result = match child {
        Err(e) => Err(format!("Whisper could not start: {e}")),
        Ok(mut child) => {
            let start = Instant::now();
            let mut stdout = child.stdout.take();
            let reader = std::thread::spawn(move || {
                let mut text = String::new();
                if let Some(s) = stdout.as_mut() {
                    use std::io::Read;
                    let _ = s.read_to_string(&mut text);
                }
                text
            });
            loop {
                match child.try_wait() {
                    Ok(Some(_)) => break,
                    Ok(None) if start.elapsed() > Duration::from_secs(180) => {
                        let _ = child.kill();
                        let _ = child.wait();
                        let _ = fs::remove_file(&tmp);
                        return Err("Whisper took too long; try a smaller model".into());
                    }
                    Ok(None) => std::thread::sleep(Duration::from_millis(50)),
                    Err(e) => return Err(e.to_string()),
                }
            }
            let status = child.wait().map_err(|e| e.to_string())?;
            let stdout = reader.join().unwrap_or_default();
            if status.success() {
                let text = stdout.lines().map(str::trim).filter(|l| !l.is_empty()).collect::<Vec<_>>().join(" ");
                Ok(text.replace("[BLANK_AUDIO]", "").trim().to_string())
            } else {
                let errors = fs::read_to_string(&log).unwrap_or_default();
                Err(format!("Whisper failed: {}", errors.lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("no details").trim()))
            }
        }
    };
    let _ = fs::remove_file(&tmp);
    result
}

#[tauri::command]
pub async fn whisper_transcribe(audio: String, lang: String, model: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || transcribe(&audio, &lang, &model)).await.map_err(|e| e.to_string())?
}
