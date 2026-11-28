use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;
use tauri::ipc::Channel;

static CANCEL: AtomicBool = AtomicBool::new(false);
static BUSY: AtomicBool = AtomicBool::new(false);
static REGISTRY: Mutex<Option<Value>> = Mutex::new(None);

fn registry_url() -> String {
    #[cfg(debug_assertions)]
    if let Ok(u) = std::env::var("COOPER_ACP_REGISTRY") {
        if !u.trim().is_empty() {
            return u.trim().to_string();
        }
    }
    "https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json".into()
}

fn safe_url(url: &str) -> bool {
    url.starts_with("https://") || (cfg!(debug_assertions) && url.starts_with("http://127.0.0.1:"))
}

fn root() -> Result<PathBuf, String> {
    crate::secrets::data("acp").ok_or_else(|| "The app data folder is not ready".to_string())
}

fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-') && !id.starts_with('-')
}

fn records() -> Map<String, Value> {
    root().ok().and_then(|r| fs::read_to_string(r.join("agents.json")).ok()).and_then(|t| serde_json::from_str::<Value>(&t).ok()).and_then(|v| v.as_object().cloned()).unwrap_or_default()
}

fn save_records(m: &Map<String, Value>) -> Result<(), String> {
    let r = root()?;
    fs::create_dir_all(&r).map_err(|e| e.to_string())?;
    fs::write(r.join("agents.json"), serde_json::to_string_pretty(&Value::Object(m.clone())).unwrap_or_default()).map_err(|e| e.to_string())
}

fn platform() -> Option<String> {
    let os = if cfg!(target_os = "linux") {
        "linux"
    } else if cfg!(target_os = "macos") {
        "darwin"
    } else if cfg!(windows) {
        "windows"
    } else {
        return None;
    };
    let arch = match std::env::consts::ARCH {
        "x86_64" => "x86_64",
        "aarch64" => "aarch64",
        _ => return None,
    };
    Some(format!("{os}-{arch}"))
}

fn get_text(url: &str) -> Result<String, String> {
    if !safe_url(url) {
        return Err("The agent registry must be on https".into());
    }
    let out = crate::fetch::command("curl")
        .args(["-fsSL", "--max-time", "30", "--max-filesize", "8388608", "-H", "user-agent: Cooper-Studio", url])
        .stdin(Stdio::null())
        .stderr(Stdio::piped())
        .output()
        .map_err(|e| format!("curl could not start: {e}"))?;
    if !out.status.success() {
        return Err(match out.status.code() {
            Some(6) | Some(7) | Some(28) => "Could not reach the agent registry: check the internet connection".to_string(),
            _ => format!("The agent registry did not answer ({})", String::from_utf8_lossy(&out.stderr).lines().last().unwrap_or("no details").trim()),
        });
    }
    Ok(String::from_utf8_lossy(&out.stdout).into_owned())
}

fn fetch_registry() -> Result<Value, String> {
    let v: Value = serde_json::from_str(&get_text(&registry_url())?).map_err(|_| "The agent registry sent an answer Cooper cannot read".to_string())?;
    if !v["agents"].is_array() {
        return Err("The agent registry has no list of agents".into());
    }
    *REGISTRY.lock().unwrap() = Some(v.clone());
    Ok(v)
}

fn strings(v: &Value) -> Vec<String> {
    v.as_array().into_iter().flatten().filter_map(|x| x.as_str().map(str::to_string)).collect()
}

fn text_map(v: &Value) -> Map<String, Value> {
    v.as_object().map(|o| o.iter().filter(|(_, v)| v.is_string()).map(|(k, v)| (k.clone(), v.clone())).collect()).unwrap_or_default()
}

fn ways(d: &Value, here: &Option<String>) -> Vec<&'static str> {
    let mut out = Vec::new();
    if here.as_ref().and_then(|p| d["binary"].get(p)).is_some_and(|b| b["archive"].is_string() && b["cmd"].is_string()) {
        out.push("binary");
    }
    if d["npx"]["package"].is_string() {
        out.push("npx");
    }
    if d["uvx"]["package"].is_string() {
        out.push("uvx");
    }
    out
}

#[tauri::command]
pub async fn acp_registry() -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let v = fetch_registry()?;
        let here = platform();
        let installed = records();
        let agents: Vec<Value> = v["agents"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|a| {
                let id = a["id"].as_str().filter(|s| valid_id(s))?;
                Some(json!({
                    "id": id,
                    "name": a["name"].as_str().unwrap_or(id),
                    "version": a["version"].as_str().unwrap_or(""),
                    "description": a["description"].as_str().unwrap_or(""),
                    "license": a["license"].as_str().unwrap_or(""),
                    "repository": a["repository"].as_str().unwrap_or(""),
                    "website": a["website"].as_str().unwrap_or(""),
                    "authors": strings(&a["authors"]),
                    "ways": ways(&a["distribution"], &here),
                    "installed": installed.get(id).and_then(|r| r["version"].as_str()).unwrap_or(""),
                }))
            })
            .collect();
        Ok(json!({ "agents": agents, "platform": here }))
    })
    .await
    .map_err(|e| e.to_string())?
}

fn archive_ext(url: &str) -> &'static str {
    let low = url.split(['?', '#']).next().unwrap_or("").to_ascii_lowercase();
    if low.ends_with(".tar.gz") || low.ends_with(".tgz") {
        ".tar.gz"
    } else if low.ends_with(".tar.bz2") {
        ".tar.bz2"
    } else if low.ends_with(".tar.xz") {
        ".tar.xz"
    } else if low.ends_with(".zip") {
        ".zip"
    } else if low.ends_with(".exe") {
        ".exe"
    } else {
        ""
    }
}

fn inside(dir: &Path, rel: &str) -> Option<PathBuf> {
    let rel = rel.replace('\\', "/");
    let rel = rel.trim_start_matches("./");
    if rel.is_empty() || rel.starts_with('/') || rel.split('/').any(|p| p == "..") {
        return None;
    }
    Some(dir.join(rel))
}

fn install_binary(id: &str, version: &str, b: &Value, channel: &Channel<String>) -> Result<(PathBuf, PathBuf), String> {
    let url = b["archive"].as_str().unwrap_or_default();
    if !safe_url(url) {
        return Err("The agent's download is not on https".into());
    }
    let ext = archive_ext(url);
    if ext.is_empty() {
        return Err("Cooper does not know how to unpack this agent's download".into());
    }
    let base = root()?.join(id);
    fs::create_dir_all(&base).map_err(|e| e.to_string())?;
    let file = base.join(format!(".download{ext}"));
    let _ = fs::remove_file(&file);
    let total = crate::fetch::remote_size(url).unwrap_or(0);
    crate::fetch::download(url, &file, total, 1, 1, &CANCEL, channel)?;
    if let Some(want) = b["sha256"].as_str().map(|s| s.trim().to_ascii_lowercase()).filter(|s| !s.is_empty()) {
        crate::fetch::send(channel, json!({ "phase": "verify" }));
        if crate::fetch::sha256_of(&file).as_deref() != Some(want.as_str()) {
            let _ = fs::remove_file(&file);
            return Err("The download was damaged: its SHA-256 does not match the registry. Try again".into());
        }
    }
    crate::fetch::send(channel, json!({ "phase": "extract" }));
    let ver: String = version.chars().filter(|c| c.is_ascii_alphanumeric() || "-._".contains(*c)).collect();
    let dir = base.join(if ver.is_empty() { "current".to_string() } else { ver });
    let cmd_rel = b["cmd"].as_str().unwrap_or_default();
    let unpacked = if ext == ".exe" {
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let name = Path::new(cmd_rel.trim_start_matches("./")).file_name().map(|n| n.to_owned()).unwrap_or_else(|| "agent.exe".into());
        fs::rename(&file, dir.join(name)).map_err(|e| e.to_string())
    } else if ext == ".zip" && !cfg!(windows) && !cfg!(target_os = "macos") {
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let out = crate::fetch::command("unzip").arg("-qo").arg(&file).arg("-d").arg(&dir).stdin(Stdio::null()).output().map_err(|_| "Unpacking needs the unzip program".to_string())?;
        if out.status.success() { Ok(()) } else { Err("Unpacking failed".to_string()) }
    } else {
        crate::fetch::unpack(&file, &dir)
    };
    let _ = fs::remove_file(&file);
    unpacked?;
    let cmd = inside(&dir, cmd_rel).ok_or("The agent's command is not inside its download")?;
    if !cmd.is_file() {
        let _ = fs::remove_dir_all(&dir);
        return Err(format!("The download has no {cmd_rel}"));
    }
    crate::fetch::make_runnable(&cmd);
    for old in fs::read_dir(&base).into_iter().flatten().flatten() {
        if old.path() != dir && old.path().is_dir() {
            let _ = fs::remove_dir_all(old.path());
        }
    }
    Ok((dir, cmd))
}

fn install(id: &str, channel: &Channel<String>) -> Result<Value, String> {
    if !valid_id(id) {
        return Err("Unknown agent".into());
    }
    let cached = REGISTRY.lock().unwrap().clone();
    let reg = match cached {
        Some(v) => v,
        None => fetch_registry()?,
    };
    let a = reg["agents"].as_array().into_iter().flatten().find(|a| a["id"].as_str() == Some(id)).cloned().ok_or("The agent registry has no such agent")?;
    let d = &a["distribution"];
    let here = platform();
    let version = a["version"].as_str().unwrap_or("").to_string();
    let can = ways(d, &here);
    let mut rec = json!({ "id": id, "name": a["name"].as_str().unwrap_or(id), "version": version, "description": a["description"].as_str().unwrap_or(""), "source": "registry" });
    let use_npx = can.contains(&"npx") && (crate::tools::npx_ready().is_some() || !can.contains(&"binary"));
    if use_npx {
        crate::tools::npx_install(channel)?;
        rec["kind"] = json!("npx");
        rec["package"] = d["npx"]["package"].clone();
        rec["args"] = json!(strings(&d["npx"]["args"]));
        rec["env"] = Value::Object(text_map(&d["npx"]["env"]));
    } else if can.contains(&"binary") {
        let b = here.as_ref().map(|p| d["binary"][p.as_str()].clone()).unwrap_or(Value::Null);
        let (dir, cmd) = install_binary(id, &version, &b, channel)?;
        rec["kind"] = json!("binary");
        rec["command"] = json!(cmd.to_string_lossy());
        rec["dir"] = json!(dir.to_string_lossy());
        rec["args"] = json!(strings(&b["args"]));
        rec["env"] = Value::Object(text_map(&b["env"]));
    } else if can.contains(&"uvx") {
        if crate::fetch::on_path("uvx").is_none() {
            return Err("This agent runs with uv (uvx), which is not installed. Install uv from astral.sh, then press Install again".into());
        }
        rec["kind"] = json!("uvx");
        rec["package"] = d["uvx"]["package"].clone();
        rec["args"] = json!(strings(&d["uvx"]["args"]));
        rec["env"] = Value::Object(text_map(&d["uvx"]["env"]));
    } else {
        return Err("This agent has no build for this computer".into());
    }
    let mut all = records();
    all.insert(id.to_string(), rec.clone());
    save_records(&all)?;
    Ok(rec)
}

#[tauri::command]
pub async fn acp_install(id: String, channel: Channel<String>) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || crate::fetch::guarded(&BUSY, &CANCEL, "The agent installer", || install(&id, &channel)))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn acp_cancel() {
    CANCEL.store(true, Ordering::SeqCst);
}

#[tauri::command]
pub fn acp_agents() -> Vec<Value> {
    let mut list: Vec<Value> = records().into_values().collect();
    list.sort_by(|a, b| a["name"].as_str().unwrap_or("").to_lowercase().cmp(&b["name"].as_str().unwrap_or("").to_lowercase()));
    list
}

#[tauri::command]
pub fn acp_add_custom(id: String, name: String, command: String, args: Vec<String>, env: Option<HashMap<String, String>>) -> Result<Value, String> {
    if !valid_id(&id) {
        return Err("Use lowercase letters, digits and dashes for the agent's id".into());
    }
    if command.trim().is_empty() {
        return Err("The agent needs a command".into());
    }
    let rec = json!({ "id": id, "name": if name.trim().is_empty() { id.clone() } else { name.trim().to_string() }, "version": "", "description": "", "source": "custom", "kind": "custom", "command": command.trim(), "args": args, "env": env.unwrap_or_default() });
    let mut all = records();
    all.insert(id, rec.clone());
    save_records(&all)?;
    Ok(rec)
}

#[tauri::command]
pub fn acp_remove(id: String) -> Result<(), String> {
    if !valid_id(&id) {
        return Err("Unknown agent".into());
    }
    let mut all = records();
    all.remove(&id);
    save_records(&all)?;
    let _ = fs::remove_dir_all(root()?.join(&id));
    Ok(())
}

#[tauri::command]
pub fn acp_launch(id: String) -> Result<Value, String> {
    let all = records();
    let r = all.get(&id).ok_or("This agent is not installed")?;
    let args = strings(&r["args"]);
    let env = r["env"].clone();
    match r["kind"].as_str().unwrap_or("") {
        "npx" => {
            let (node, npx) = crate::tools::npx_ready().ok_or("Node.js is missing; press Install on the agent's card again to set it up")?;
            let mut all_args = vec![npx.to_string_lossy().to_string(), "-y".to_string(), r["package"].as_str().unwrap_or_default().to_string()];
            all_args.extend(args);
            Ok(json!({ "command": node.to_string_lossy(), "args": all_args, "env": env }))
        }
        "uvx" => {
            let uvx = crate::fetch::on_path("uvx").ok_or("uv (uvx) is not installed")?;
            let mut all_args = vec![r["package"].as_str().unwrap_or_default().to_string()];
            all_args.extend(args);
            Ok(json!({ "command": uvx.to_string_lossy(), "args": all_args, "env": env }))
        }
        "binary" | "custom" => Ok(json!({ "command": r["command"], "args": args, "env": env })),
        _ => Err("This agent's install is broken; remove it and add it again".into()),
    }
}

struct Term {
    child: Arc<Mutex<Child>>,
    out: Arc<Mutex<(String, bool)>>,
    exit: Arc<Mutex<Option<Value>>>,
}

static NEXT: AtomicU32 = AtomicU32::new(0);

fn terms() -> &'static Mutex<HashMap<u32, Term>> {
    static T: OnceLock<Mutex<HashMap<u32, Term>>> = OnceLock::new();
    T.get_or_init(|| Mutex::new(HashMap::new()))
}

fn keep(buf: &Arc<Mutex<(String, bool)>>, limit: usize, chunk: &str) {
    let mut b = buf.lock().unwrap();
    b.0.push_str(chunk);
    if limit > 0 && b.0.len() > limit {
        let cut = b.0.len() - limit;
        let at = (cut..b.0.len()).find(|i| b.0.is_char_boundary(*i)).unwrap_or(b.0.len());
        b.0.drain(..at);
        b.1 = true;
    }
}

fn exit_value(status: std::process::ExitStatus) -> Value {
    #[cfg(unix)]
    let signal = {
        use std::os::unix::process::ExitStatusExt;
        status.signal().map(|s| match s {
            1 => "SIGHUP".to_string(),
            2 => "SIGINT".to_string(),
            9 => "SIGKILL".to_string(),
            15 => "SIGTERM".to_string(),
            n => format!("SIG{n}"),
        })
    };
    #[cfg(not(unix))]
    let signal: Option<String> = None;
    json!({ "exitCode": status.code(), "signal": signal })
}

#[tauri::command]
pub fn acp_term_create(command: String, args: Vec<String>, env: Option<HashMap<String, String>>, cwd: Option<String>, limit: Option<usize>) -> Result<u32, String> {
    let mut cmd = Command::new(crate::fetch::on_path(&command).unwrap_or_else(|| PathBuf::from(&command)));
    cmd.args(&args).env("PATH", crate::lsp::path_for_children()).envs(env.unwrap_or_default()).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    if let Some(dir) = cwd.filter(|d| Path::new(d).is_dir()) {
        cmd.current_dir(dir);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    let mut child = cmd.spawn().map_err(|e| format!("{command} could not start: {e}"))?;
    let limit = limit.unwrap_or(1_000_000).min(16_000_000);
    let out = Arc::new(Mutex::new((String::new(), false)));
    for stream in [child.stdout.take().map(|s| Box::new(s) as Box<dyn Read + Send>), child.stderr.take().map(|s| Box::new(s) as Box<dyn Read + Send>)].into_iter().flatten() {
        let out = out.clone();
        std::thread::spawn(move || {
            let mut stream = stream;
            let mut buf = [0u8; 8192];
            let mut rest: Vec<u8> = Vec::new();
            while let Ok(n) = stream.read(&mut buf) {
                if n == 0 {
                    break;
                }
                rest.extend_from_slice(&buf[..n]);
                let valid = match std::str::from_utf8(&rest) {
                    Ok(_) => rest.len(),
                    Err(e) => e.valid_up_to(),
                };
                let text = String::from_utf8_lossy(&rest[..valid]).into_owned();
                rest.drain(..valid);
                keep(&out, limit, &text);
            }
            if !rest.is_empty() {
                keep(&out, limit, &String::from_utf8_lossy(&rest));
            }
        });
    }
    let child = Arc::new(Mutex::new(child));
    let exit = Arc::new(Mutex::new(None));
    {
        let child = child.clone();
        let exit = exit.clone();
        std::thread::spawn(move || loop {
            let done = child.lock().unwrap().try_wait();
            match done {
                Ok(Some(status)) => {
                    *exit.lock().unwrap() = Some(exit_value(status));
                    break;
                }
                Ok(None) => std::thread::sleep(Duration::from_millis(40)),
                Err(_) => {
                    *exit.lock().unwrap() = Some(json!({ "exitCode": null, "signal": null }));
                    break;
                }
            }
        });
    }
    let id = NEXT.fetch_add(1, Ordering::Relaxed) + 1;
    terms().lock().unwrap().insert(id, Term { child, out, exit });
    Ok(id)
}

#[tauri::command]
pub fn acp_term_output(id: u32) -> Result<Value, String> {
    let map = terms().lock().unwrap();
    let t = map.get(&id).ok_or("No such terminal")?;
    let (text, truncated) = t.out.lock().unwrap().clone();
    let mut v = json!({ "output": text, "truncated": truncated });
    if let Some(e) = t.exit.lock().unwrap().clone() {
        v["exitStatus"] = e;
    }
    Ok(v)
}

#[tauri::command]
pub async fn acp_term_wait(id: u32) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || loop {
        let exit = {
            let map = terms().lock().unwrap();
            let t = map.get(&id).ok_or("No such terminal")?;
            let e = t.exit.lock().unwrap().clone();
            e
        };
        if let Some(e) = exit {
            std::thread::sleep(Duration::from_millis(60));
            return Ok(e);
        }
        std::thread::sleep(Duration::from_millis(50));
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn acp_term_kill(id: u32) -> Result<(), String> {
    let map = terms().lock().unwrap();
    let t = map.get(&id).ok_or("No such terminal")?;
    let _ = t.child.lock().unwrap().kill();
    Ok(())
}

#[tauri::command]
pub fn acp_term_release(id: u32) -> Result<(), String> {
    if let Some(t) = terms().lock().unwrap().remove(&id) {
        let _ = t.child.lock().unwrap().kill();
    }
    Ok(())
}

pub fn stop_all() {
    for (_, t) in terms().lock().unwrap().drain() {
        let _ = t.child.lock().unwrap().kill();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_paths_and_archives() {
        assert!(valid_id("claude-acp"));
        assert!(!valid_id("Claude"));
        assert!(!valid_id("../x"));
        assert_eq!(archive_ext("https://x/a-1.0.tar.gz"), ".tar.gz");
        assert_eq!(archive_ext("https://x/a.ZIP?raw=1"), ".zip");
        assert_eq!(archive_ext("https://x/a"), "");
        assert_eq!(inside(Path::new("/d"), "./bin/agent"), Some(PathBuf::from("/d/bin/agent")));
        assert_eq!(inside(Path::new("/d"), ".\\dist\\agent.cmd"), Some(PathBuf::from("/d/dist/agent.cmd")));
        assert_eq!(inside(Path::new("/d"), "../evil"), None);
        assert_eq!(inside(Path::new("/d"), "/abs"), None);
    }
}
