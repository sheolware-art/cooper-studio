use serde::{Deserialize, Serialize};
use std::process::{Command, Stdio};

#[derive(Clone, Serialize, Deserialize)]
pub struct Provider {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub base: String,
    pub needs_key: bool,
    pub account: String,
    pub check: String,
    pub page: String,
    pub custom: bool,
}

fn preset(id: &str, name: &str, kind: &str, base: &str, needs_key: bool, account: &str, check: &str, page: &str) -> Provider {
    Provider {
        id: id.into(),
        name: name.into(),
        kind: kind.into(),
        base: base.into(),
        needs_key,
        account: account.into(),
        check: check.into(),
        page: page.into(),
        custom: false,
    }
}

pub fn presets() -> Vec<Provider> {
    vec![
        preset("claude", "Claude", "anthropic", "https://api.anthropic.com", true, "anthropic", "/v1/models?limit=1", "https://platform.claude.com/"),
        preset("gemini", "Gemini", "gemini", "https://generativelanguage.googleapis.com", true, "gemini", "/v1beta/models?pageSize=1", "https://aistudio.google.com/apikey"),
        preset("openai", "OpenAI", "openai", "https://api.openai.com/v1", true, "openai", "/models", "https://platform.openai.com/api-keys"),
        preset("xai", "Grok (xAI)", "openai", "https://api.x.ai/v1", true, "xai", "/models", "https://console.x.ai/"),
        preset("deepseek", "DeepSeek", "openai", "https://api.deepseek.com/v1", true, "deepseek", "/models", "https://platform.deepseek.com/api_keys"),
        preset("mistral", "Mistral", "openai", "https://api.mistral.ai/v1", true, "mistral", "/models", "https://console.mistral.ai/api-keys"),
        preset("openrouter", "OpenRouter", "openai", "https://openrouter.ai/api/v1", true, "openrouter", "/key", "https://openrouter.ai/keys"),
        preset("groq", "Groq", "openai", "https://api.groq.com/openai/v1", true, "groq", "/models", "https://console.groq.com/keys"),
        preset("lmstudio", "LM Studio", "openai", "http://127.0.0.1:1234/v1", false, "lmstudio", "/models", "https://lmstudio.ai/"),
    ]
}

pub fn pages() -> Vec<(&'static str, &'static str)> {
    vec![
        ("ollama", "https://ollama.com/download"),
        ("ollama-library", "https://ollama.com/library"),
        ("claude-code", "https://code.claude.com/docs/en/overview"),
    ]
}

fn customs_path() -> Option<std::path::PathBuf> {
    crate::secrets::data("ai-providers.json")
}

pub fn customs() -> Vec<Provider> {
    customs_path()
        .and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|t| serde_json::from_str::<Vec<Provider>>(&t).ok())
        .unwrap_or_default()
        .into_iter()
        .map(|mut p| {
            p.custom = true;
            if !KINDS.contains(&p.kind.as_str()) {
                p.kind = "openai".into();
            }
            p.check = check_path(&p.kind).into();
            p.page = String::new();
            p
        })
        .collect()
}

pub const KINDS: [&str; 3] = ["openai", "anthropic", "gemini"];

fn check_path(kind: &str) -> &'static str {
    match kind {
        "anthropic" => "/v1/models?limit=1",
        "gemini" => "/v1beta/models?pageSize=1",
        _ => "/models",
    }
}

fn save_customs(list: &[Provider]) -> Result<(), String> {
    let path = customs_path().ok_or("No data folder")?;
    std::fs::write(path, serde_json::to_string_pretty(list).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}

pub fn find(id: &str) -> Option<Provider> {
    presets().into_iter().chain(customs()).find(|p| p.id == id)
}

pub fn rebase(base: &str) -> String {
    let base = base.trim_end_matches('/');
    let Ok(over) = std::env::var("COOPER_AI_BASE") else { return base.to_string() };
    let over = over.trim_end_matches('/');
    let rest = base.splitn(4, '/').nth(3).map(|r| format!("/{r}")).unwrap_or_default();
    format!("{over}{rest}")
}

pub fn valid_base(base: &str) -> bool {
    let b = base.trim();
    (b.starts_with("http://") || b.starts_with("https://"))
        && b.len() <= 300
        && b.chars().all(|c| c.is_ascii_alphanumeric() || "-_.:/[]%~".contains(c))
}

pub fn valid_key(key: &str) -> bool {
    !key.is_empty() && key.len() <= 400 && key.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c))
}

#[derive(Serialize)]
pub struct Listed {
    #[serde(flatten)]
    provider: Provider,
    has_key: bool,
    store: String,
}

fn listed(p: Provider) -> Listed {
    let has_key = crate::secrets::get(&p.account).is_some();
    let store = if has_key { crate::secrets::store_of(&p.account).to_string() } else { String::new() };
    Listed { provider: p, has_key, store }
}

#[tauri::command]
pub async fn ai_providers() -> Result<Vec<Listed>, String> {
    tauri::async_runtime::spawn_blocking(|| Ok(presets().into_iter().chain(customs()).map(listed).collect())).await.map_err(|e| e.to_string())?
}

fn verify(p: &Provider) -> Result<(), String> {
    let r = crate::ai::fetch(&p.id, None, &p.check, 20)?;
    match r.status {
        200 => Ok(()),
        401 | 403 => Err(format!("{} did not accept this key", p.name)),
        400 if r.body.contains("API_KEY_INVALID") || r.body.to_lowercase().contains("api key not valid") => Err(format!("{} did not accept this key", p.name)),
        404 if p.custom => Ok(()),
        code => {
            let message = serde_json::from_str::<serde_json::Value>(&r.body)
                .ok()
                .and_then(|v| {
                    v.pointer("/error/message")
                        .or_else(|| v.pointer("/message"))
                        .or_else(|| v.pointer("/error"))
                        .and_then(|m| m.as_str().map(String::from))
                })
                .unwrap_or_default();
            Err(format!("{} answered with error {} {}", p.name, code, message).trim().to_string())
        }
    }
}

#[tauri::command]
pub async fn ai_set_key(provider: String, key: String) -> Result<Listed, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let p = find(&provider).ok_or("Unknown provider")?;
        let key = key.trim().to_string();
        if !valid_key(&key) {
            return Err("That does not look like an API key".into());
        }
        let label = format!("Cooper Studio · {}", p.name);
        let previous = crate::secrets::get(&p.account);
        crate::secrets::set(&p.account, &label, &key).ok_or("Could not store the key")?;
        if let Err(e) = verify(&p) {
            match previous {
                Some(old) => {
                    let _ = crate::secrets::set(&p.account, &label, &old);
                }
                None => crate::secrets::clear(&p.account),
            }
            return Err(e);
        }
        Ok(listed(p))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn ai_clear_key(provider: String) -> Result<Listed, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let p = find(&provider).ok_or("Unknown provider")?;
        crate::secrets::clear(&p.account);
        Ok(listed(p))
    })
    .await
    .map_err(|e| e.to_string())?
}

fn slug(name: &str) -> String {
    let s: String = name.to_lowercase().chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect();
    let s = s.split('-').filter(|x| !x.is_empty()).collect::<Vec<_>>().join("-");
    if s.is_empty() { "custom".into() } else { s.chars().take(30).collect() }
}

#[tauri::command]
pub async fn ai_add_custom(name: String, base: String, key: Option<String>, kind: Option<String>) -> Result<Listed, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let kind = kind.unwrap_or_else(|| "openai".into());
        if !KINDS.contains(&kind.as_str()) {
            return Err(format!("{kind} is not an API format Cooper knows: use openai, anthropic or gemini"));
        }
        let name = name.trim().to_string();
        let base = base.trim().trim_end_matches('/').to_string();
        if name.is_empty() || name.chars().count() > 40 {
            return Err("Give the connection a short name".into());
        }
        if !valid_base(&base) {
            return Err("The address should look like https://example.com/v1".into());
        }
        let key = key.map(|k| k.trim().to_string()).filter(|k| !k.is_empty());
        if let Some(k) = &key {
            if !valid_key(k) {
                return Err("That does not look like an API key".into());
            }
        }
        let mut list = customs();
        let root = format!("custom-{}", slug(&name));
        let mut id = root.clone();
        let mut n = 2;
        while list.iter().any(|p| p.id == id) {
            id = format!("{root}-{n}");
            n += 1;
        }
        let p = Provider {
            id: id.clone(),
            name,
            check: check_path(&kind).into(),
            kind,
            base,
            needs_key: key.is_some(),
            account: id.clone(),
            page: String::new(),
            custom: true,
        };
        list.push(p.clone());
        save_customs(&list)?;
        if let Some(k) = &key {
            crate::secrets::set(&p.account, &format!("Cooper Studio · {}", p.name), k).ok_or("Could not store the key")?;
        }
        if let Err(e) = verify(&p) {
            crate::secrets::clear(&p.account);
            let rest: Vec<Provider> = customs().into_iter().filter(|x| x.id != id).collect();
            let _ = save_customs(&rest);
            return Err(e);
        }
        Ok(listed(p))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn ai_remove_custom(id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let list = customs();
        let Some(p) = list.iter().find(|p| p.id == id).cloned() else { return Err("Unknown connection".into()) };
        crate::secrets::clear(&p.account);
        let rest: Vec<Provider> = list.into_iter().filter(|x| x.id != id).collect();
        save_customs(&rest)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn ai_open_page(provider: String) -> Result<(), String> {
    let url = presets()
        .into_iter()
        .find(|p| p.id == provider)
        .map(|p| p.page)
        .or_else(|| pages().into_iter().find(|(id, _)| *id == provider).map(|(_, u)| u.to_string()))
        .filter(|u| !u.is_empty())
        .ok_or("No page for this provider")?;
    #[cfg(target_os = "windows")]
    let mut cmd = Command::new("explorer");
    #[cfg(target_os = "macos")]
    let mut cmd = Command::new("open");
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    let mut cmd = Command::new("xdg-open");
    let mut child = cmd.arg(&url).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn().map_err(|e| e.to_string())?;
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rebase_keeps_the_path() {
        std::env::set_var("COOPER_AI_BASE", "http://127.0.0.1:9999");
        assert_eq!(rebase("https://api.groq.com/openai/v1"), "http://127.0.0.1:9999/openai/v1");
        assert_eq!(rebase("https://api.anthropic.com"), "http://127.0.0.1:9999");
        std::env::remove_var("COOPER_AI_BASE");
        assert_eq!(rebase("https://api.openai.com/v1/"), "https://api.openai.com/v1");
    }

    #[test]
    fn names_and_addresses_are_checked() {
        assert_eq!(slug("My Server!"), "my-server");
        assert!(valid_base("https://example.com/v1"));
        assert!(!valid_base("file:///etc"));
        assert!(!valid_base("https://x.com/\"\nurl=evil"));
        assert!(valid_key("AIzaSy-abc_123"));
        assert!(!valid_key("a b"));
    }
}
