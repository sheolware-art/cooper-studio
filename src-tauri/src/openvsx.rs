use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::ipc::Channel;

static CANCEL: AtomicBool = AtomicBool::new(false);
static BUSY: AtomicBool = AtomicBool::new(false);

fn base() -> String {
    #[cfg(debug_assertions)]
    if let Ok(b) = std::env::var("COOPER_OPENVSX") {
        if !b.trim().is_empty() {
            return b.trim().trim_end_matches('/').to_string();
        }
    }
    "https://open-vsx.org".to_string()
}

fn host() -> String {
    base().split("://").nth(1).unwrap_or_default().split('/').next().unwrap_or_default().to_string()
}

fn ours(url: &str) -> bool {
    url.starts_with(&(base() + "/"))
}

fn get(url: &str) -> Result<String, String> {
    if !ours(url) {
        return Err("Open VSX sent a link to another site, so Cooper did not follow it".into());
    }
    let out = crate::fetch::command("curl")
        .args(["-fsSL", "--max-time", "30", "--max-filesize", "8388608", "-H", "user-agent: Cooper-Studio", url])
        .stdin(Stdio::null())
        .stderr(Stdio::piped())
        .output()
        .map_err(|e| format!("curl could not start: {e}"))?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr).to_string();
        return Err(match out.status.code() {
            Some(6) | Some(7) | Some(28) => format!("Could not reach {}: check the internet connection", host()),
            _ if err.contains(" 404") => "Open VSX has no such extension".to_string(),
            _ => format!("Open VSX did not answer ({})", err.lines().last().unwrap_or("no details").trim()),
        });
    }
    Ok(String::from_utf8_lossy(&out.stdout).into_owned())
}

fn json_of(url: &str) -> Result<Value, String> {
    let v: Value = serde_json::from_str(&get(url)?).map_err(|_| "Open VSX sent an answer Cooper cannot read".to_string())?;
    match v["error"].as_str() {
        Some(e) => Err(format!("Open VSX: {e}")),
        None => Ok(v),
    }
}

fn enc(s: &str) -> String {
    s.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-._~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect()
}

fn valid(part: &str) -> bool {
    !part.is_empty() && part.len() <= 128 && !part.starts_with('.') && part.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c))
}

fn split_id(id: &str) -> Result<(String, String), String> {
    let bad = || format!("\"{id}\" is not an Open VSX id: use publisher.name, for example dracula-theme.theme-dracula");
    let (ns, name) = id.trim().split_once('.').ok_or_else(bad)?;
    if !valid(ns) || !valid(name) {
        return Err(bad());
    }
    Ok((ns.to_string(), name.to_string()))
}

fn meta(ns: &str, name: &str, version: &str) -> Result<Value, String> {
    let at = if version.is_empty() { "latest".to_string() } else if valid(version) { enc(version) } else { return Err(format!("\"{version}\" is not a version")) };
    json_of(&format!("{}/api/{}/{}/{}", base(), enc(ns), enc(name), at))
}

fn size_of(m: &Value) -> u64 {
    m["downloadSizes"]["universal"].as_u64().or_else(|| m["downloadSizes"].as_object().and_then(|o| o.values().find_map(Value::as_u64))).unwrap_or(0)
}

fn text(v: &Value, fallback: &str) -> String {
    v.as_str().map(str::trim).filter(|s| !s.is_empty()).unwrap_or(fallback).to_string()
}

#[tauri::command]
pub async fn openvsx_search(query: String, category: Option<String>, offset: Option<u32>) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let q: String = query.trim().chars().take(200).collect();
        let at = offset.unwrap_or(0);
        let mut url = format!("{}/api/-/search?size=20&offset={at}&query={}", base(), enc(&q));
        if let Some(c) = category.as_deref().map(str::trim).filter(|c| !c.is_empty()) {
            url.push_str(&format!("&category={}", enc(c)));
        }
        url.push_str(if q.is_empty() { "&sortBy=downloadCount&sortOrder=desc" } else { "&sortBy=relevance" });
        let j = json_of(&url)?;
        let items: Vec<Value> = j["extensions"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|e| {
                let ns = e["namespace"].as_str().filter(|s| valid(s))?;
                let name = e["name"].as_str().filter(|s| valid(s))?;
                Some(json!({
                    "id": format!("{ns}.{name}"),
                    "cooper": crate::vsix::ext_name(ns, name),
                    "namespace": ns,
                    "name": name,
                    "version": text(&e["version"], ""),
                    "displayName": text(&e["displayName"], name),
                    "description": text(&e["description"], ""),
                    "downloads": e["downloadCount"].as_u64().unwrap_or(0),
                    "rating": e["averageRating"],
                    "verified": e["verified"].as_bool().unwrap_or(false),
                    "deprecated": e["deprecated"].as_bool().unwrap_or(false),
                }))
            })
            .collect();
        Ok(json!({ "total": j["totalSize"].as_u64().unwrap_or(items.len() as u64), "offset": at, "items": items, "host": host() }))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn openvsx_preview(id: String) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (ns, name) = split_id(&id)?;
        let m = meta(&ns, &name, "")?;
        let display = text(&m["displayName"], &name);
        let manifest = m["files"]["manifest"].as_str().ok_or("Open VSX lists no package.json for this extension")?;
        let pkg = crate::vsix::jsonc(&get(manifest)?).map_err(|e| format!("Its package.json could not be read: {e}"))?;
        let mut out = json!({
            "id": format!("{ns}.{name}"),
            "cooper": crate::vsix::ext_name(&ns, &name),
            "version": text(&m["version"], ""),
            "displayName": display,
            "publisher": text(&m["namespaceDisplayName"], &ns),
            "description": text(&m["description"], ""),
            "license": text(&m["license"], ""),
            "verified": m["verified"].as_bool().unwrap_or(false),
            "deprecated": m["deprecated"].as_bool().unwrap_or(false),
            "size": size_of(&m),
            "host": host(),
        });
        match crate::vsix::plan(&pkg, &display) {
            Ok(adds) => {
                out["canAdd"] = Value::Bool(true);
                out["adds"] = adds;
            }
            Err(why) => {
                out["canAdd"] = Value::Bool(false);
                out["reason"] = Value::String(why);
            }
        }
        Ok(out)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn install(id: &str, version: &str, channel: &Channel<String>) -> Result<crate::extensions::Extension, String> {
    let (ns, name) = split_id(id)?;
    let m = meta(&ns, &name, version)?;
    let url = m["files"]["download"].as_str().filter(|u| ours(u)).ok_or("Open VSX sent no download for this extension")?;
    let sha = m["files"]["sha256"].as_str().filter(|u| ours(u)).ok_or("Open VSX lists no SHA-256 for this extension, so Cooper cannot check the download")?;
    let ver: String = text(&m["version"], version).chars().filter(|c| c.is_ascii_alphanumeric() || "-._".contains(*c)).collect();
    let dir = crate::secrets::data("openvsx").ok_or("The app data folder is not ready")?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let file = dir.join(format!("{ns}.{name}-{ver}.vsix"));
    let _ = fs::remove_file(&file);
    let result = (|| {
        crate::fetch::download(url, &file, size_of(&m), 1, 1, &CANCEL, channel)?;
        crate::fetch::send(channel, json!({ "phase": "verify" }));
        let want = get(sha)?.split_whitespace().next().unwrap_or_default().to_lowercase();
        let got = crate::fetch::sha256_of(&file).unwrap_or_default();
        if want.len() != 64 || got != want {
            return Err("The download was damaged: its SHA-256 does not match the one Open VSX lists. Try again".to_string());
        }
        let mut c = crate::vsix::convert(&file)?;
        c.manifest["vscode"]["registry"] = Value::String(host());
        let mut files: HashMap<String, String> = c.files.into_iter().collect();
        files.insert("cooper-extension.json".into(), serde_json::to_string_pretty(&c.manifest).unwrap_or_default());
        crate::extensions::install(&c.name, &files, crate::vsix::MAX_FILES, crate::vsix::MAX_TOTAL)
    })();
    let _ = fs::remove_file(&file);
    result
}

#[tauri::command]
pub async fn openvsx_install(id: String, version: Option<String>, channel: Channel<String>) -> Result<crate::extensions::Extension, String> {
    tauri::async_runtime::spawn_blocking(move || crate::fetch::guarded(&BUSY, &CANCEL, "Open VSX", || install(&id, version.as_deref().unwrap_or(""), &channel)))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn openvsx_cancel() {
    CANCEL.store(true, Ordering::SeqCst);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_and_query() {
        assert_eq!(split_id("dracula-theme.theme-dracula").unwrap(), ("dracula-theme".to_string(), "theme-dracula".to_string()));
        assert_eq!(split_id("ms-python.python.extra").unwrap().1, "python.extra");
        assert!(split_id("noname").is_err());
        assert!(split_id("../etc.passwd").is_err());
        assert!(split_id("a.b/c").is_err());
        assert_eq!(enc("dark theme & co/2"), "dark%20theme%20%26%20co%2F2");
        assert_eq!(enc("ü"), "%C3%BC");
    }
}
