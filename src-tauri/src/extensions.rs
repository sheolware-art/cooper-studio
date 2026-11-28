use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use tauri::ipc::Channel;

const MANIFEST: &str = "cooper-extension.json";
const MAX_FILE: u64 = 4 * 1024 * 1024;
const MAX_TOTAL: u64 = 64 * 1024 * 1024;

#[derive(Serialize)]
pub struct Extension {
    id: String,
    path: String,
    manifest: serde_json::Value,
    files: HashMap<String, String>,
    error: String,
}

fn root() -> Result<PathBuf, String> {
    crate::secrets::data("extensions").ok_or_else(|| "The app data folder is not ready".to_string())
}

fn valid_name(name: &str) -> bool {
    !name.is_empty() && name.len() <= 64 && name.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' || c == '.') && !name.starts_with('.') && !name.contains("..")
}

fn inside(base: &Path, rel: &str) -> Option<PathBuf> {
    if rel.is_empty() || Path::new(rel).is_absolute() || rel.split(['/', '\\']).any(|p| p == "..") {
        return None;
    }
    let p = base.join(rel);
    let real = p.canonicalize().ok()?;
    let base = base.canonicalize().ok()?;
    real.starts_with(&base).then_some(real)
}

fn referenced(manifest: &serde_json::Value) -> Vec<String> {
    let mut out = Vec::new();
    let mut take = |list: &str, key: &str| {
        for item in manifest[list].as_array().into_iter().flatten() {
            if let Some(f) = item[key].as_str() {
                out.push(f.to_string());
            }
        }
    };
    take("languages", "grammar");
    take("languages", "configuration");
    take("grammars", "file");
    take("themes", "file");
    take("snippets", "file");
    take("iconThemes", "file");
    take("aiCommands", "file");
    for list in ["styles", "scripts"] {
        for item in manifest[list].as_array().into_iter().flatten() {
            if let Some(f) = item.as_str() {
                out.push(f.to_string());
            }
        }
    }
    if let Some(f) = manifest["aiInstructions"]["file"].as_str() {
        out.push(f.to_string());
    }
    out
}

pub(crate) const LISTS: [&str; 18] = ["languages", "grammars", "iconThemes", "languageServers", "themes", "snippets", "formatters", "debuggers", "testFrameworks", "notebookKernels", "tasks", "commands", "keybindings", "toolbar", "statusBar", "styles", "scripts", "aiCommands"];
pub(crate) const MAPS: [&str; 2] = ["settings", "mcpServers"];

pub(crate) fn check(manifest: &serde_json::Value) -> Result<String, String> {
    let name = manifest["name"].as_str().ok_or("cooper-extension.json has no \"name\"")?;
    if !valid_name(name) {
        return Err(format!("\"{name}\" is not a valid extension name: use lowercase letters, digits, dots and dashes"));
    }
    if manifest["version"].as_str().unwrap_or_default().is_empty() {
        return Err("cooper-extension.json has no \"version\"".into());
    }
    for p in LISTS {
        if !manifest[p].is_null() && !manifest[p].is_array() {
            return Err(format!("\"{p}\" must be a list"));
        }
    }
    for p in MAPS {
        if !manifest[p].is_null() && !manifest[p].is_object() {
            return Err(format!("\"{p}\" must be an object"));
        }
    }
    for p in ["hide"] {
        if !manifest[p].is_null() && !manifest[p].as_array().is_some_and(|a| a.iter().all(|v| v.is_string())) {
            return Err(format!("\"{p}\" must be a list of element ids"));
        }
    }
    let ai = &manifest["aiInstructions"];
    if !ai.is_null() && !ai.is_string() && !ai["file"].is_string() {
        return Err("\"aiInstructions\" must be text or { \"file\": \"path\" }".into());
    }
    for list in ["styles", "scripts"] {
        if manifest[list].as_array().is_some_and(|a| a.iter().any(|v| !v.is_string())) {
            return Err(format!("\"{list}\" must be a list of file paths"));
        }
    }
    let adds = LISTS.iter().any(|p| manifest[*p].as_array().is_some_and(|a| !a.is_empty()))
        || MAPS.iter().any(|p| manifest[*p].as_object().is_some_and(|o| !o.is_empty()))
        || manifest["hide"].as_array().is_some_and(|a| !a.is_empty())
        || ai.as_str().is_some_and(|t| !t.trim().is_empty())
        || ai["file"].is_string();
    if !adds {
        return Err(format!("The extension adds nothing: it needs at least one of {}, hide or aiInstructions", LISTS.iter().chain(MAPS.iter()).copied().collect::<Vec<_>>().join(", ")));
    }
    for s in manifest["languageServers"].as_array().into_iter().flatten() {
        if let Some(repo) = s["download"]["github"].as_str() {
            if !crate::tools::valid_repo(repo) {
                return Err(format!("\"{repo}\" is not a GitHub repository name (owner/name)"));
            }
        }
    }
    Ok(name.to_string())
}

fn read_manifest(dir: &Path) -> Result<serde_json::Value, String> {
    let text = fs::read_to_string(dir.join(MANIFEST)).map_err(|_| format!("No {MANIFEST} in this folder"))?;
    serde_json::from_str(&text).map_err(|e| format!("{MANIFEST} is not valid JSON: {e}"))
}

fn load(dir: &Path) -> Extension {
    let id = dir.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    let mut ext = Extension { id, path: dir.to_string_lossy().into(), manifest: serde_json::Value::Null, files: HashMap::new(), error: String::new() };
    let manifest = match read_manifest(dir) {
        Ok(m) => m,
        Err(e) => {
            ext.error = e;
            return ext;
        }
    };
    if let Err(e) = check(&manifest) {
        ext.error = e;
    }
    for rel in referenced(&manifest) {
        match inside(dir, &rel) {
            Some(p) if fs::metadata(&p).map(|m| m.len() <= MAX_FILE).unwrap_or(false) => {
                if let Ok(text) = fs::read_to_string(&p) {
                    ext.files.insert(rel, text);
                }
            }
            _ => {
                if ext.error.is_empty() {
                    ext.error = format!("{rel} is missing or outside the extension folder");
                }
            }
        }
    }
    ext.manifest = manifest;
    ext
}

#[tauri::command]
pub async fn extensions_list() -> Vec<Extension> {
    tauri::async_runtime::spawn_blocking(|| {
        let Ok(root) = root() else { return vec![] };
        let mut dirs: Vec<PathBuf> = fs::read_dir(&root).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| p.is_dir() && !p.is_symlink()).collect();
        dirs.sort();
        dirs.iter().map(|d| load(d)).collect()
    })
    .await
    .unwrap_or_default()
}

fn copy_tree(from: &Path, to: &Path, total: &mut u64) -> Result<(), String> {
    fs::create_dir_all(to).map_err(|e| e.to_string())?;
    for entry in fs::read_dir(from).map_err(|e| e.to_string())?.flatten() {
        let path = entry.path();
        let meta = fs::symlink_metadata(&path).map_err(|e| e.to_string())?;
        let name = entry.file_name();
        if meta.file_type().is_symlink() || name.to_string_lossy().starts_with(".git") || name == "node_modules" {
            continue;
        }
        if meta.is_dir() {
            copy_tree(&path, &to.join(&name), total)?;
        } else if meta.is_file() {
            *total += meta.len();
            if *total > MAX_TOTAL {
                return Err("The extension folder is larger than 64 MB".into());
            }
            fs::copy(&path, to.join(&name)).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn extension_peek(path: String) -> Result<Extension, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let p = PathBuf::from(&path);
        let dir = if p.is_file() { p.parent().map(Path::to_path_buf).unwrap_or(p) } else { p };
        let ext = load(&dir);
        if !ext.error.is_empty() {
            return Err(ext.error);
        }
        Ok(ext)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn extension_add(path: String) -> Result<Extension, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let p = PathBuf::from(&path);
        let dir = if p.is_file() { p.parent().map(Path::to_path_buf).unwrap_or(p) } else { p };
        let manifest = read_manifest(&dir)?;
        let name = check(&manifest)?;
        let root = root()?;
        fs::create_dir_all(&root).map_err(|e| e.to_string())?;
        let target = root.join(&name);
        if dir.canonicalize().ok() == target.canonicalize().ok() {
            return Ok(load(&target));
        }
        let staging = root.join(format!(".{name}-adding"));
        let _ = fs::remove_dir_all(&staging);
        let mut total = 0;
        if let Err(e) = copy_tree(&dir, &staging, &mut total) {
            let _ = fs::remove_dir_all(&staging);
            return Err(e);
        }
        let _ = fs::remove_dir_all(&target);
        fs::rename(&staging, &target).map_err(|e| e.to_string())?;
        let ext = load(&target);
        if !ext.error.is_empty() {
            let _ = fs::remove_dir_all(&target);
            return Err(ext.error);
        }
        Ok(ext)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn safe_rel(rel: &str) -> bool {
    !rel.is_empty() && rel.len() <= 200 && !rel.starts_with('/') && !rel.contains('\\') && !rel.contains(':') && rel.split('/').all(|p| !p.is_empty() && p != "." && p != ".." && !p.starts_with(".git"))
}

#[tauri::command]
pub async fn extension_write(name: String, files: HashMap<String, String>) -> Result<Extension, String> {
    tauri::async_runtime::spawn_blocking(move || install(&name, &files, 200, MAX_FILE * 2)).await.map_err(|e| e.to_string())?
}

pub(crate) fn install(name: &str, files: &HashMap<String, String>, max_files: usize, max_total: u64) -> Result<Extension, String> {
    if !valid_name(name) {
        return Err(format!("\"{name}\" is not a valid extension name: use lowercase letters, digits, dots and dashes"));
    }
    if files.len() > max_files {
        return Err(format!("An extension written this way can have at most {max_files} files"));
    }
    let total: usize = files.values().map(|v| v.len()).sum();
    if total as u64 > max_total {
        return Err(format!("The extension files are larger than {} MB together", max_total / 1024 / 1024));
    }
    if let Some(bad) = files.keys().find(|k| !safe_rel(k)) {
        return Err(format!("\"{bad}\" is not a safe file path inside the extension"));
    }
    let manifest: serde_json::Value = serde_json::from_str(files.get(MANIFEST).ok_or(format!("The files must include {MANIFEST}"))?).map_err(|e| format!("{MANIFEST} is not valid JSON: {e}"))?;
    let declared = check(&manifest)?;
    if declared != name {
        return Err(format!("The name in {MANIFEST} is \"{declared}\", not \"{name}\""));
    }
    let root = root()?;
    fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    let staging = root.join(format!(".{name}-writing"));
    let _ = fs::remove_dir_all(&staging);
    for (rel, text) in files {
        let path = staging.join(rel);
        if let Some(dir) = path.parent() {
            fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        }
        fs::write(&path, text).map_err(|e| e.to_string())?;
        if rel.starts_with("bin/") || text.starts_with("#!") {
            crate::fetch::make_runnable(&path);
        }
    }
    let ext = load(&staging);
    if !ext.error.is_empty() {
        let _ = fs::remove_dir_all(&staging);
        return Err(ext.error);
    }
    let target = root.join(name);
    let _ = fs::remove_dir_all(&target);
    fs::rename(&staging, &target).map_err(|e| e.to_string())?;
    Ok(load(&target))
}

#[tauri::command]
pub async fn extension_file(id: String, path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if !valid_name(&id) {
            return Err("Unknown extension".to_string());
        }
        let dir = root()?.join(&id);
        let file = inside(&dir, &path).ok_or("The file is not inside the extension")?;
        if fs::metadata(&file).map(|m| m.len()).unwrap_or(0) > 32 * 1024 * 1024 {
            return Err("The file is larger than 32 MB".into());
        }
        fs::read_to_string(&file).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn extension_guide() -> String {
    include_str!("../../EXTENSIONS.md").to_string()
}

#[tauri::command]
pub fn extension_remove(id: String) -> Result<(), String> {
    if !valid_name(&id) {
        return Err("Unknown extension".into());
    }
    let dir = root()?.join(&id);
    crate::tools::forget_extension(&id);
    if dir.exists() {
        fs::remove_dir_all(&dir).map_err(|e| format!("Could not remove {id}: {e}"))?;
    }
    Ok(())
}

#[tauri::command]
pub async fn extension_download(id: String, server: usize, channel: Channel<String>) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if !valid_name(&id) {
            return Err("Unknown extension".to_string());
        }
        let dir = root()?.join(&id);
        let manifest = read_manifest(&dir)?;
        let s = manifest["languageServers"].get(server).ok_or("The extension has no such language server")?;
        let cmd = s["command"].as_str().filter(|c| !c.is_empty() && c.chars().all(|ch| ch.is_ascii_alphanumeric() || "-_.".contains(ch))).ok_or("The language server needs a plain command name to be downloaded")?;
        let repo = s["download"]["github"].as_str().ok_or("The language server has no download")?;
        let bin = s["download"]["bin"].as_str().unwrap_or(cmd);
        crate::tools::install_for_extension(&id, cmd, repo, bin, &dir.join("bin"), &channel)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn extensions_folder() -> Result<String, String> {
    let r = root()?;
    fs::create_dir_all(&r).map_err(|e| e.to_string())?;
    Ok(r.to_string_lossy().into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn manifest_rules() {
        let ok = serde_json::json!({ "name": "hen-lang", "version": "1.0.0", "languages": [{ "id": "hen" }] });
        assert_eq!(check(&ok).unwrap(), "hen-lang");
        assert!(check(&serde_json::json!({ "name": "Hen Lang", "version": "1", "languages": [{}] })).is_err());
        assert!(check(&serde_json::json!({ "name": "../x", "version": "1", "languages": [{}] })).is_err());
        assert!(check(&serde_json::json!({ "name": "x", "languages": [{}] })).is_err());
        assert!(check(&serde_json::json!({ "name": "x", "version": "1" })).is_err());
        assert!(check(&serde_json::json!({ "name": "x", "version": "1", "themes": {} })).is_err());
        assert!(check(&serde_json::json!({ "name": "x", "version": "1", "languageServers": [{ "command": "a", "download": { "github": "../../etc" } }] })).is_err());
        assert!(check(&serde_json::json!({ "name": "x", "version": "1", "tasks": [{ "label": "a", "command": "make" }] })).is_ok());
        assert!(check(&serde_json::json!({ "name": "x", "version": "1", "settings": { "fontSize": 15 } })).is_ok());
        assert!(check(&serde_json::json!({ "name": "x", "version": "1", "settings": {} })).is_err());
        assert!(check(&serde_json::json!({ "name": "x", "version": "1", "settings": [] })).is_err());
        assert!(check(&serde_json::json!({ "name": "x", "version": "1", "hide": ["btn-git"] })).is_ok());
        assert!(check(&serde_json::json!({ "name": "x", "version": "1", "hide": [1] })).is_err());
        assert!(check(&serde_json::json!({ "name": "x", "version": "1", "aiInstructions": "Answer in haiku." })).is_ok());
        assert!(check(&serde_json::json!({ "name": "x", "version": "1", "aiInstructions": 3 })).is_err());
        assert!(check(&serde_json::json!({ "name": "x", "version": "1", "scripts": [{ "file": "a.js" }] })).is_err());
    }

    #[test]
    fn written_paths_are_checked() {
        for ok in ["cooper-extension.json", "syntaxes/a.json", "bin/run"] {
            assert!(safe_rel(ok), "{ok}");
        }
        for bad in ["", "/etc/x", "../x", "a/../b", "a//b", "C:/x", "a\\b", ".git/config", "./a"] {
            assert!(!safe_rel(bad), "{bad}");
        }
    }

    #[test]
    fn referenced_files_stay_inside() {
        let dir = std::env::temp_dir().join(format!("cooper-ext-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("ext")).unwrap();
        fs::write(dir.join("ext/g.json"), "{}").unwrap();
        fs::write(dir.join("secret.json"), "{}").unwrap();
        assert!(inside(&dir.join("ext"), "g.json").is_some());
        assert!(inside(&dir.join("ext"), "../secret.json").is_none());
        assert!(inside(&dir.join("ext"), "/etc/passwd").is_none());
        assert!(inside(&dir.join("ext"), "missing.json").is_none());
        let _ = fs::remove_dir_all(&dir);
    }
}

#[tauri::command]
pub fn official_file(app: tauri::AppHandle, path: String) -> Result<String, String> {
    let ok = path.starts_with("official/")
        && !path.contains("..")
        && !path.contains('\\')
        && path.split('/').all(|p| !p.is_empty() && p.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.'));
    if !ok {
        return Err(format!("{path} is not an official extension file"));
    }
    let asset = app.asset_resolver().get(path.clone()).ok_or_else(|| format!("{path} is missing from Cooper"))?;
    String::from_utf8(asset.bytes().to_vec()).map_err(|_| format!("{path} is not text"))
}
