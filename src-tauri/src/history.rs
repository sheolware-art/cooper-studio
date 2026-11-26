use serde::Serialize;
use std::fs;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

const KEEP: usize = 50;
const MAX_TEXT: usize = 2 * 1024 * 1024;

#[derive(Serialize)]
pub struct Version {
    id: String,
    time: u64,
    size: u64,
}

fn dir_of(path: &str) -> Result<PathBuf, String> {
    let root = crate::secrets::data("history").ok_or("The app data folder is not ready")?;
    Ok(root.join(crate::chats::fnv(path)))
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn ids(dir: &PathBuf) -> Vec<u64> {
    let mut out: Vec<u64> = fs::read_dir(dir).into_iter().flatten().flatten().filter_map(|e| e.file_name().to_str()?.strip_suffix(".txt")?.parse().ok()).collect();
    out.sort_unstable();
    out
}

fn write(dir: &PathBuf, time: u64, text: &str) -> Result<(), String> {
    fs::write(dir.join(format!("{time}.txt")), text).map_err(|e| e.to_string())
}

pub(crate) fn save(path: &str, text: &str, before: Option<&str>) -> Result<bool, String> {
    if text.len() > MAX_TEXT || path.is_empty() {
        return Ok(false);
    }
    let dir = dir_of(path)?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let _ = fs::write(dir.join("path"), path);
    let mut list = ids(&dir);
    let mut t = now_ms();
    if list.is_empty() {
        if let Some(b) = before.filter(|b| *b != text && b.len() <= MAX_TEXT) {
            write(&dir, t.saturating_sub(1), b)?;
            list.push(t.saturating_sub(1));
        }
    }
    if let Some(last) = list.last() {
        if fs::read_to_string(dir.join(format!("{last}.txt"))).ok().as_deref() == Some(text) {
            return Ok(false);
        }
        if t <= *last {
            t = last + 1;
        }
    }
    write(&dir, t, text)?;
    list.push(t);
    while list.len() > KEEP {
        let old = list.remove(0);
        let _ = fs::remove_file(dir.join(format!("{old}.txt")));
    }
    Ok(true)
}

#[tauri::command]
pub async fn history_save(path: String, text: String, before: Option<String>) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || save(&path, &text, before.as_deref())).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn history_list(path: String) -> Result<Vec<Version>, String> {
    let dir = dir_of(&path)?;
    Ok(ids(&dir).into_iter().rev().map(|t| Version { id: t.to_string(), time: t, size: fs::metadata(dir.join(format!("{t}.txt"))).map(|m| m.len()).unwrap_or(0) }).collect())
}

#[tauri::command]
pub fn history_read(path: String, id: String) -> Result<String, String> {
    if id.is_empty() || !id.chars().all(|c| c.is_ascii_digit()) {
        return Err("Unknown version".into());
    }
    fs::read_to_string(dir_of(&path)?.join(format!("{id}.txt"))).map_err(|_| "That version is gone".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_versions_newest_last_without_duplicates() {
        let dir = std::env::temp_dir().join(format!("cooper-history-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        for (i, t) in [(5u64, "a"), (6, "b")] {
            write(&dir, i, t).unwrap();
        }
        assert_eq!(ids(&dir), vec![5, 6]);
        let _ = fs::remove_dir_all(&dir);
    }
}
