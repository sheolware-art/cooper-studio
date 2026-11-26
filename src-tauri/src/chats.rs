use serde::Serialize;
use serde_json::Value;
use std::path::PathBuf;

const KEEP: usize = 60;
const MAX_BYTES: usize = 25 * 1024 * 1024;

pub(crate) fn fnv(text: &str) -> String {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in text.as_bytes() {
        h ^= *b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    format!("{h:016x}")
}

fn dir_for(root: &str) -> Result<PathBuf, String> {
    let key = if root.is_empty() { "no-folder".to_string() } else { fnv(root) };
    let dir = crate::secrets::data("chats").ok_or("No data folder")?.join(key);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

#[derive(Serialize)]
pub struct Summary {
    id: String,
    title: String,
    provider: String,
    model: String,
    created: f64,
    updated: f64,
    count: u64,
}

fn summary(v: &Value) -> Option<Summary> {
    let s = |k: &str| v.get(k).and_then(Value::as_str).unwrap_or("").to_string();
    let id = s("id");
    if !valid_id(&id) {
        return None;
    }
    Some(Summary {
        id,
        title: s("title"),
        provider: s("provider"),
        model: s("model"),
        created: v.get("created").and_then(Value::as_f64).unwrap_or(0.0),
        updated: v.get("updated").and_then(Value::as_f64).unwrap_or(0.0),
        count: v.get("messages").and_then(Value::as_array).map(|a| a.len() as u64).unwrap_or(0),
    })
}

fn list(root: &str) -> Result<Vec<Summary>, String> {
    let dir = dir_for(root)?;
    let mut out = Vec::new();
    for entry in std::fs::read_dir(&dir).map_err(|e| e.to_string())?.flatten() {
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) != Some("json") {
            continue;
        }
        let Ok(text) = std::fs::read_to_string(&path) else { continue };
        let Ok(v) = serde_json::from_str::<Value>(&text) else { continue };
        if let Some(s) = summary(&v) {
            out.push(s);
        }
    }
    out.sort_by(|a, b| b.updated.partial_cmp(&a.updated).unwrap_or(std::cmp::Ordering::Equal));
    Ok(out)
}

#[tauri::command]
pub async fn ai_chat_list(root: String) -> Result<Vec<Summary>, String> {
    tauri::async_runtime::spawn_blocking(move || list(&root)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn ai_chat_save(root: String, chat: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        if chat.len() > MAX_BYTES {
            return Err("This chat is too large to save".into());
        }
        let v: Value = serde_json::from_str(&chat).map_err(|e| e.to_string())?;
        let s = summary(&v).ok_or("The chat has no valid id")?;
        let dir = dir_for(&root)?;
        let tmp = dir.join(format!("{}.json.tmp", s.id));
        std::fs::write(&tmp, chat.as_bytes()).map_err(|e| e.to_string())?;
        std::fs::rename(&tmp, dir.join(format!("{}.json", s.id))).map_err(|e| e.to_string())?;
        let all = list(&root)?;
        for old in all.iter().skip(KEEP) {
            let _ = std::fs::remove_file(dir.join(format!("{}.json", old.id)));
        }
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn ai_chat_load(root: String, id: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if !valid_id(&id) {
            return Err("Bad chat id".into());
        }
        std::fs::read_to_string(dir_for(&root)?.join(format!("{id}.json"))).map_err(|_| "This chat no longer exists".to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn ai_chat_delete(root: String, id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        if !valid_id(&id) {
            return Err("Bad chat id".into());
        }
        let _ = std::fs::remove_file(dir_for(&root)?.join(format!("{id}.json")));
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_and_keys_are_stable() {
        assert_eq!(fnv("/home/a/project"), fnv("/home/a/project"));
        assert_ne!(fnv("/home/a/project"), fnv("/home/a/other"));
        assert!(valid_id("c-abc_123"));
        assert!(!valid_id("../evil"));
        assert!(!valid_id(""));
    }
}
