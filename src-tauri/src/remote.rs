use serde::{Deserialize, Serialize};
use std::sync::Mutex;

#[derive(Clone, Serialize, Deserialize, Debug, PartialEq)]
pub struct Target {
    pub kind: String,
    pub name: String,
    pub local_root: String,
    pub remote_root: String,
    #[serde(default)]
    pub engine: String,
}

static TARGET: Mutex<Option<Target>> = Mutex::new(None);

pub fn current() -> Option<Target> {
    TARGET.lock().unwrap().clone()
}

fn sh_quote(s: &str) -> String {
    if !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || "/._-+=:@%".contains(c)) {
        return s.to_string();
    }
    format!("'{}'", s.replace('\'', "'\\''"))
}

fn trim(p: &str) -> &str {
    let t = p.trim_end_matches(['/', '\\']);
    if t.is_empty() { p } else { t }
}

fn under(path: &str, root: &str) -> Option<String> {
    let (path, root) = (path.replace('\\', "/"), trim(root).replace('\\', "/"));
    if path == root {
        return Some(String::new());
    }
    path.strip_prefix(&(root.clone() + "/")).map(|r| r.to_string())
}

pub fn map_path(t: &Target, local: &str) -> Option<String> {
    let rel = under(local, &t.local_root)?;
    let base = trim(&t.remote_root).to_string();
    Some(if rel.is_empty() { base } else { format!("{base}/{rel}") })
}

fn map_text(t: &Target, text: &str) -> String {
    let from = trim(&t.local_root);
    let to = trim(&t.remote_root);
    let mut out = text.replace(from, to);
    if from.contains('\\') {
        out = out.replace(&from.replace('\\', "/"), to);
    }
    out
}

pub fn wrap(t: &Target, line: &str, cwd: &str) -> Option<(String, Vec<String>)> {
    let dir = map_path(t, cwd).or_else(|| map_path(t, &t.local_root))?;
    let inner = map_text(t, line);
    match t.kind.as_str() {
        "ssh" => Some(("ssh".into(), vec!["-o".into(), "BatchMode=yes".into(), t.name.clone(), format!("bash -lc {}", sh_quote(&format!("cd {} && {}", sh_quote(&dir), inner)))])),
        "docker" => Some((if t.engine.is_empty() { "docker".into() } else { t.engine.clone() }, vec!["exec".into(), "-w".into(), dir, t.name.clone(), "sh".into(), "-lc".into(), inner])),
        "wsl" => Some(("wsl.exe".into(), vec!["-d".into(), t.name.clone(), "--cd".into(), dir, "--".into(), "bash".into(), "-lc".into(), inner])),
        _ => None,
    }
}

pub fn terminal(t: &Target, cwd: &str) -> Option<(String, Vec<String>)> {
    let dir = map_path(t, cwd).or_else(|| map_path(t, &t.local_root))?;
    match t.kind.as_str() {
        "ssh" => Some(("ssh".into(), vec!["-t".into(), t.name.clone(), format!("cd {} && exec \"$SHELL\" -l", sh_quote(&dir))])),
        "docker" => Some((if t.engine.is_empty() { "docker".into() } else { t.engine.clone() }, vec!["exec".into(), "-it".into(), "-w".into(), dir, t.name.clone(), "sh".into(), "-c".into(), "exec bash -l 2>/dev/null || exec sh -l".into()])),
        "wsl" => Some(("wsl.exe".into(), vec!["-d".into(), t.name.clone(), "--cd".into(), dir])),
        _ => None,
    }
}

#[tauri::command]
pub fn remote_set(target: Option<Target>) -> Result<(), String> {
    if let Some(t) = &target {
        if !["ssh", "docker", "wsl"].contains(&t.kind.as_str()) {
            return Err("Unknown remote kind".into());
        }
        if t.name.is_empty() || t.name.starts_with('-') || t.name.contains(char::is_whitespace) {
            return Err("The remote name is not valid".into());
        }
        if t.local_root.is_empty() || t.remote_root.is_empty() {
            return Err("The remote folder is missing".into());
        }
    }
    *TARGET.lock().unwrap() = target;
    Ok(())
}

#[tauri::command]
pub fn remote_mount_dir(name: String) -> Result<String, String> {
    let safe: String = name.chars().map(|c| if c.is_ascii_alphanumeric() || "-_.".contains(c) { c } else { '-' }).collect();
    if safe.trim_matches(['-', '.']).is_empty() {
        return Err("The remote name is not valid".into());
    }
    let dir = crate::secrets::data("remote").ok_or("The app data folder is not ready")?.join(safe);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.to_string_lossy().into())
}

#[tauri::command]
pub fn remote_get() -> Option<Target> {
    current()
}

#[derive(Serialize)]
pub struct Wrapped {
    program: String,
    args: Vec<String>,
}

#[tauri::command]
pub fn remote_wrap(line: String, cwd: String) -> Option<Wrapped> {
    let t = current()?;
    wrap(&t, &line, &cwd).map(|(program, args)| Wrapped { program, args })
}

#[tauri::command]
pub fn remote_terminal(cwd: String) -> Option<Wrapped> {
    let t = current()?;
    terminal(&t, &cwd).map(|(program, args)| Wrapped { program, args })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn t(kind: &str) -> Target {
        Target { kind: kind.into(), name: if kind == "wsl" { "Ubuntu".into() } else { "box".into() }, local_root: "/home/me/mnt/app".into(), remote_root: "/srv/app".into(), engine: String::new() }
    }

    #[test]
    fn paths_and_commands_are_mapped() {
        assert_eq!(map_path(&t("ssh"), "/home/me/mnt/app/src").as_deref(), Some("/srv/app/src"));
        assert_eq!(map_path(&t("ssh"), "/home/me/mnt/app").as_deref(), Some("/srv/app"));
        assert_eq!(map_path(&t("ssh"), "/home/me/mnt/apple"), None);
        let (p, a) = wrap(&t("ssh"), "python3 '/home/me/mnt/app/x y.py'", "/home/me/mnt/app/src").unwrap();
        assert_eq!(p, "ssh");
        assert_eq!(a[2], "box");
        assert_eq!(a[3], "bash -lc 'cd /srv/app/src && python3 '\\''/srv/app/x y.py'\\'''");
        let (p, a) = wrap(&t("docker"), "make test", "/home/me/mnt/app").unwrap();
        assert_eq!((p.as_str(), a), ("docker", vec!["exec".to_string(), "-w".into(), "/srv/app".into(), "box".into(), "sh".into(), "-lc".into(), "make test".into()]));
        let (p, a) = wrap(&t("wsl"), "ls", "/elsewhere").unwrap();
        assert_eq!(p, "wsl.exe");
        assert_eq!(a[3], "/srv/app");
        let (p, a) = terminal(&t("ssh"), "/home/me/mnt/app/src").unwrap();
        assert_eq!((p.as_str(), a[2].as_str()), ("ssh", "cd /srv/app/src && exec \"$SHELL\" -l"));
    }

    #[test]
    fn windows_wsl_paths() {
        let w = Target { kind: "wsl".into(), name: "Ubuntu".into(), local_root: "\\\\wsl.localhost\\Ubuntu\\home\\me\\app".into(), remote_root: "/home/me/app".into(), engine: String::new() };
        assert_eq!(map_path(&w, "\\\\wsl.localhost\\Ubuntu\\home\\me\\app\\src").as_deref(), Some("/home/me/app/src"));
    }
}
