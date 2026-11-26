use serde::Serialize;
use std::fs;
use std::path::PathBuf;

const MAX_CHARS: usize = 12000;

fn file(root: &str, scope: &str) -> Result<PathBuf, String> {
    let dir = crate::secrets::data("memory").ok_or("No data folder")?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    match scope {
        "global" => Ok(dir.join("global.md")),
        "project" if !root.is_empty() => Ok(dir.join(format!("{}.md", crate::chats::fnv(root)))),
        "summary" if !root.is_empty() => Ok(dir.join(format!("{}.summary.md", crate::chats::fnv(root)))),
        "project" | "summary" => Err("Open a folder first; project memory belongs to a project".into()),
        _ => Err("Unknown memory scope".into()),
    }
}

#[derive(Serialize)]
pub struct Memory {
    global: String,
    project: String,
    summary: String,
}

#[tauri::command]
pub fn ai_memory_get(root: String) -> Result<Memory, String> {
    let read = |scope: &str| file(&root, scope).ok().and_then(|f| fs::read_to_string(f).ok()).unwrap_or_default();
    let has_root = !root.is_empty();
    Ok(Memory {
        global: read("global"),
        project: if has_root { read("project") } else { String::new() },
        summary: if has_root { read("summary") } else { String::new() },
    })
}

#[tauri::command]
pub fn ai_memory_set(root: String, scope: String, text: String) -> Result<(), String> {
    let f = file(&root, &scope)?;
    let text: String = text.chars().take(MAX_CHARS).collect();
    if text.trim().is_empty() {
        let _ = fs::remove_file(f);
        return Ok(());
    }
    let tmp = f.with_extension("tmp");
    fs::write(&tmp, text.trim_end().to_string() + "\n").map_err(|e| e.to_string())?;
    fs::rename(&tmp, &f).map_err(|e| e.to_string())
}
