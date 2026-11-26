use serde::Serialize;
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

#[tauri::command]
pub async fn app_update_check(app: AppHandle, auto: Option<bool>) -> Result<Option<UpdateInfo>, String> {
    if auto.unwrap_or(false) && cfg!(debug_assertions) && std::env::var_os("COOPER_UPDATE_URL").is_none() {
        return Ok(None);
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
