use base64::Engine;
use serde::{Deserialize, Serialize};
use std::sync::atomic::AtomicBool;
use tauri::ipc::Channel;
use tauri::{AppHandle, Url};
use tauri_plugin_updater::UpdaterExt;

#[derive(Serialize)]
pub struct UpdateInfo {
    version: String,
    current: String,
    notes: String,
    date: String,
    can_install: bool,
    page: String,
}

const PAGE: &str = "https://github.com/sheolware/cooper/releases/latest";

fn self_installable() -> bool {
    if cfg!(target_os = "linux") {
        return std::env::var_os("APPIMAGE").is_some();
    }
    true
}

fn updater(app: &AppHandle) -> Result<tauri_plugin_updater::Updater, String> {
    let mut builder = app.updater_builder();
    if let Ok(url) = std::env::var("COOPER_UPDATE_URL") {
        let url: Url = url.parse().map_err(|_| "COOPER_UPDATE_URL is not a valid address".to_string())?;
        builder = builder.endpoints(vec![url]).map_err(|e| e.to_string())?;
    }
    builder.build().map_err(|e| e.to_string())
}

fn friendly(e: impl std::fmt::Display) -> String {
    let text = e.to_string();
    if text.contains("did not respond with a successful status code") {
        return "No release of Cooper has been published yet".into();
    }
    format!("Could not check for updates: {text}")
}

// ---- Linux: the signed installer from the GitHub releases ----
//
// The Linux build is an installer script (install.sh, into /opt/cooper-studio), not something the Tauri
// updater can replace. So on Linux Cooper looks at the GitHub releases itself, downloads the newer
// installer with its .sig, checks the signature against the same key the updater uses, and runs it; the
// installer asks for the password in the system's own window (pkexec), and Cooper restarts.

static CANCEL: AtomicBool = AtomicBool::new(false);
const REPO: &str = "sheolware/cooper";

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    draft: bool,
    prerelease: bool,
    body: Option<String>,
    published_at: Option<String>,
    html_url: String,
    assets: Vec<Asset>,
}

#[derive(Deserialize, Clone)]
struct Asset {
    name: String,
    browser_download_url: String,
    size: u64,
}

struct Found {
    version: semver::Version,
    notes: String,
    date: String,
    page: String,
    installer: Asset,
    sig: Asset,
}

fn debug_env(name: &str) -> Option<String> {
    if cfg!(debug_assertions) { std::env::var(name).ok() } else { None }
}

fn api() -> String {
    debug_env("COOPER_RELEASES_API")
        .or_else(|| std::env::var("COOPER_GITHUB_API").ok())
        .unwrap_or_else(|| "https://api.github.com".into())
        .trim_end_matches('/')
        .to_string()
}

fn get(url: &str) -> Result<Vec<u8>, String> {
    let out = crate::fetch::command("curl")
        .args(["-fsSL", "--max-time", "30", "-H", "Accept: application/vnd.github+json", "-H", "User-Agent: Cooper-Studio", url])
        .stdin(std::process::Stdio::null())
        .output()
        .map_err(|e| format!("Could not run curl: {e}"))?;
    if !out.status.success() {
        return Err(format!("Could not reach {url}"));
    }
    Ok(out.stdout)
}

fn linux_latest(current: &semver::Version) -> Result<Option<Found>, String> {
    let list: Vec<Release> = serde_json::from_slice(&get(&format!("{}/repos/{REPO}/releases?per_page=30", api()))?).map_err(|e| e.to_string())?;
    let arch = std::env::consts::ARCH;
    let mut best: Option<Found> = None;
    for r in list {
        if r.draft || (r.prerelease && current.pre.is_empty()) {
            continue;
        }
        let Ok(version) = semver::Version::parse(r.tag_name.trim_start_matches('v')) else { continue };
        if version <= *current || best.as_ref().is_some_and(|b| b.version >= version) {
            continue;
        }
        let name = format!("cooper-studio-{version}-linux-{arch}.sh");
        let installer = r.assets.iter().find(|a| a.name == name).cloned();
        let sig = r.assets.iter().find(|a| a.name == format!("{name}.sig")).cloned();
        if let (Some(installer), Some(sig)) = (installer, sig) {
            best = Some(Found { version, notes: r.body.unwrap_or_default(), date: r.published_at.unwrap_or_default(), page: r.html_url, installer, sig });
        }
    }
    Ok(best)
}

// Installed by Cooper's own installer, so the next installer can replace it.
fn linux_self_updatable() -> bool {
    if debug_env("COOPER_UPDATE_SELF").is_some() {
        return true;
    }
    std::env::current_exe().map(|p| p.starts_with("/opt/cooper-studio")).unwrap_or(false)
}

fn public_key() -> Result<minisign_verify::PublicKey, String> {
    let encoded = match debug_env("COOPER_UPDATE_PUBKEY") {
        Some(k) => k,
        None => {
            let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).map_err(|e| e.to_string())?;
            conf["plugins"]["updater"]["pubkey"].as_str().ok_or("Cooper has no update key")?.to_string()
        }
    };
    let text = base64::engine::general_purpose::STANDARD.decode(encoded.trim()).map_err(|_| "The update key is damaged".to_string())?;
    minisign_verify::PublicKey::decode(&String::from_utf8_lossy(&text)).map_err(|e| format!("The update key is damaged: {e}"))
}

fn verify(data: &[u8], sig_b64: &str) -> Result<(), String> {
    let key = public_key()?;
    let text = base64::engine::general_purpose::STANDARD.decode(sig_b64.trim()).map_err(|_| "The update's signature is damaged".to_string())?;
    let sig = minisign_verify::Signature::decode(&String::from_utf8_lossy(&text)).map_err(|e| format!("The update's signature is damaged: {e}"))?;
    key.verify(data, &sig, true).map_err(|_| "The update is not signed with Cooper's key, so it was not installed".to_string())
}

fn linux_install(current: &semver::Version, channel: &Channel<String>) -> Result<(), String> {
    use crate::fetch::{download, send};
    let found = linux_latest(current)?.ok_or("Cooper is already up to date")?;
    let dir = std::env::temp_dir().join(format!("cooper-update-{}", found.version));
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let file = dir.join(&found.installer.name);
    let _ = std::fs::remove_file(&file);
    CANCEL.store(false, std::sync::atomic::Ordering::SeqCst);
    download(&found.installer.browser_download_url, &file, found.installer.size, 1, 1, &CANCEL, channel)?;
    send(channel, serde_json::json!({ "phase": "verify" }));
    let sig = String::from_utf8(get(&found.sig.browser_download_url)?).map_err(|_| "The update's signature is damaged".to_string())?;
    let data = std::fs::read(&file).map_err(|e| e.to_string())?;
    if let Err(e) = verify(&data, &sig) {
        let _ = std::fs::remove_file(&file);
        return Err(e);
    }
    send(channel, serde_json::json!({ "phase": "install" }));
    let runner = debug_env("COOPER_UPDATE_RUNNER").unwrap_or_else(|| "bash".into());
    let out = crate::fetch::command(&runner).arg(&file).stdin(std::process::Stdio::null()).output().map_err(|e| format!("Could not start the installer: {e}"))?;
    if !out.status.success() {
        let text = String::from_utf8_lossy(&out.stdout).to_string() + &String::from_utf8_lossy(&out.stderr);
        let tail: Vec<&str> = text.lines().rev().take(4).collect::<Vec<_>>().into_iter().rev().collect();
        return Err(format!("The installer stopped ({}): {}", out.status, tail.join(" · ")));
    }
    let _ = std::fs::remove_file(&file);
    Ok(())
}

#[tauri::command]
pub async fn app_update_check(app: AppHandle, auto: Option<bool>) -> Result<Option<UpdateInfo>, String> {
    if auto.unwrap_or(false) && cfg!(debug_assertions) && std::env::var_os("COOPER_UPDATE_URL").is_none() && std::env::var_os("COOPER_UPDATE_SELF").is_none() {
        return Ok(None);
    }
    if cfg!(target_os = "linux") && std::env::var_os("APPIMAGE").is_none() {
        let current = app.package_info().version.clone();
        let found = tauri::async_runtime::spawn_blocking(move || linux_latest(&current)).await.map_err(|e| e.to_string())?;
        if let Ok(Some(f)) = found {
            return Ok(Some(UpdateInfo {
                version: f.version.to_string(),
                current: app.package_info().version.to_string(),
                notes: f.notes,
                date: f.date,
                can_install: linux_self_updatable(),
                page: f.page,
            }));
        }
    }
    let found = updater(&app)?.check().await.map_err(friendly)?;
    Ok(found.map(|u| UpdateInfo {
        version: u.version.clone(),
        current: u.current_version.clone(),
        notes: u.body.clone().unwrap_or_default(),
        date: u.date.map(|d| d.to_string()).unwrap_or_default(),
        can_install: self_installable(),
        page: PAGE.into(),
    }))
}

#[tauri::command]
pub async fn app_update_install(app: AppHandle, channel: Channel<String>) -> Result<(), String> {
    if cfg!(target_os = "linux") && std::env::var_os("APPIMAGE").is_none() && linux_self_updatable() {
        let current = app.package_info().version.clone();
        let found = { let c = current.clone(); tauri::async_runtime::spawn_blocking(move || linux_latest(&c)).await.map_err(|e| e.to_string())? };
        if let Ok(Some(_)) = found {
            tauri::async_runtime::spawn_blocking(move || linux_install(&current, &channel)).await.map_err(|e| e.to_string())??;
            if debug_env("COOPER_UPDATE_NO_RESTART").is_some() {
                return Ok(());
            }
            app.restart();
        }
    }
    if !self_installable() {
        return Err("This copy of Cooper was installed with a package; get the new version from the releases page".into());
    }
    let update = updater(&app)?.check().await.map_err(|e| e.to_string())?.ok_or("Cooper is already up to date")?;
    let mut got: u64 = 0;
    update
        .download_and_install(
            |chunk, total| {
                got += chunk as u64;
                let _ = channel.send(serde_json::json!({ "phase": "download", "done": got, "total": total.unwrap_or(0) }).to_string());
            },
            || {
                let _ = channel.send(serde_json::json!({ "phase": "install" }).to_string());
            },
        )
        .await
        .map_err(|e| format!("The update could not be installed: {e}"))?;
    app.restart();
}
