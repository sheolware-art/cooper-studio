use std::io::{Read, Write};
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::OnceLock;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};

static DATA: OnceLock<PathBuf> = OnceLock::new();

pub fn init(app: &AppHandle) {
    if let Ok(dir) = app.path().app_data_dir() {
        let _ = std::fs::create_dir_all(&dir);
        let _ = DATA.set(dir);
    }
}

#[cfg(test)]
pub fn init_at(dir: PathBuf) {
    let _ = std::fs::create_dir_all(&dir);
    let _ = DATA.set(dir);
}

pub fn data(name: &str) -> Option<PathBuf> {
    DATA.get().map(|d| d.join(name))
}

fn file_only() -> bool {
    std::env::var("COOPER_TOKEN_STORE").map(|v| v == "file").unwrap_or(false)
}

pub struct Output {
    pub ok: bool,
    pub stdout: String,
}

pub fn exec(program: &str, args: &[&str], input: Option<&str>, limit: Duration) -> Option<Output> {
    let mut cmd = Command::new(program);
    cmd.args(args)
        .stdin(if input.is_some() { Stdio::piped() } else { Stdio::null() })
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    let mut child = cmd.spawn().ok()?;
    if let (Some(text), Some(mut stdin)) = (input, child.stdin.take()) {
        let text = text.to_string();
        std::thread::spawn(move || {
            let _ = stdin.write_all(text.as_bytes());
        });
    }
    let mut out = child.stdout.take()?;
    let reader = std::thread::spawn(move || {
        let mut b = Vec::new();
        let _ = out.read_to_end(&mut b);
        b
    });
    let until = Instant::now() + limit;
    let status = loop {
        match child.try_wait() {
            Ok(Some(st)) => break st,
            Ok(None) if Instant::now() < until => std::thread::sleep(Duration::from_millis(10)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    };
    Some(Output { ok: status.success(), stdout: String::from_utf8_lossy(&reader.join().unwrap_or_default()).into_owned() })
}

#[cfg(not(windows))]
fn attrs(account: &str) -> [&str; 4] {
    ["service", "cooper-studio", "account", account]
}

#[cfg(not(windows))]
fn keyring_get(account: &str) -> Option<String> {
    if file_only() {
        return None;
    }
    let mut args = vec!["lookup"];
    args.extend(attrs(account));
    let out = exec("secret-tool", &args, None, Duration::from_secs(60))?;
    let token = out.stdout.trim().to_string();
    (out.ok && !token.is_empty()).then_some(token)
}

#[cfg(not(windows))]
fn keyring_set(account: &str, label: &str, token: &str) -> bool {
    if file_only() {
        return false;
    }
    let label = format!("--label={label}");
    let mut args = vec!["store", label.as_str()];
    args.extend(attrs(account));
    exec("secret-tool", &args, Some(token), Duration::from_secs(60)).map(|o| o.ok).unwrap_or(false)
}

#[cfg(not(windows))]
fn keyring_clear(account: &str) {
    if file_only() {
        return;
    }
    let mut args = vec!["clear"];
    args.extend(attrs(account));
    let _ = exec("secret-tool", &args, None, Duration::from_secs(30));
}

#[cfg(windows)]
static VAULT: std::sync::Mutex<Option<std::collections::HashMap<String, String>>> = std::sync::Mutex::new(None);

#[cfg(windows)]
const PROTECT: &str = "$t = [Console]::In.ReadToEnd(); ConvertFrom-SecureString -SecureString (ConvertTo-SecureString -String $t -AsPlainText -Force)";

#[cfg(windows)]
const UNPROTECT: &str = "$e = ([Console]::In.ReadToEnd()).Trim(); $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR((ConvertTo-SecureString -String $e)); try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) }";

#[cfg(windows)]
fn vault_file(account: &str) -> Option<PathBuf> {
    data(&format!("{account}-dpapi"))
}

#[cfg(windows)]
fn powershell(script: &str, input: &str) -> Option<String> {
    let out = exec("powershell", &["-NoProfile", "-NonInteractive", "-Command", script], Some(input), Duration::from_secs(30))?;
    let text = out.stdout.trim().to_string();
    (out.ok && !text.is_empty()).then_some(text)
}

#[cfg(windows)]
fn keyring_get(account: &str) -> Option<String> {
    if file_only() {
        return None;
    }
    if let Some(v) = VAULT.lock().unwrap().as_ref().and_then(|m| m.get(account).cloned()) {
        return Some(v);
    }
    let blob = std::fs::read_to_string(vault_file(account)?).ok()?;
    let token = powershell(UNPROTECT, blob.trim())?;
    VAULT.lock().unwrap().get_or_insert_with(Default::default).insert(account.to_string(), token.clone());
    Some(token)
}

#[cfg(windows)]
fn keyring_set(account: &str, _label: &str, token: &str) -> bool {
    if file_only() {
        return false;
    }
    let Some(path) = vault_file(account) else { return false };
    let Some(blob) = powershell(PROTECT, token) else { return false };
    if std::fs::write(&path, blob).is_err() {
        return false;
    }
    VAULT.lock().unwrap().get_or_insert_with(Default::default).insert(account.to_string(), token.to_string());
    true
}

#[cfg(windows)]
fn keyring_clear(account: &str) {
    if let Some(m) = VAULT.lock().unwrap().as_mut() {
        m.remove(account);
    }
    if let Some(path) = vault_file(account) {
        let _ = std::fs::remove_file(path);
    }
}

fn file_name(account: &str) -> String {
    format!("{account}-token")
}

fn file_get(account: &str) -> Option<String> {
    let token = std::fs::read_to_string(data(&file_name(account))?).ok()?;
    let token = token.trim().to_string();
    (!token.is_empty()).then_some(token)
}

fn file_set(account: &str, token: &str) -> bool {
    let Some(path) = data(&file_name(account)) else { return false };
    let mut opts = std::fs::OpenOptions::new();
    opts.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    opts.open(&path).and_then(|mut f| f.write_all(token.as_bytes())).is_ok()
}

fn file_clear(account: &str) {
    if let Some(path) = data(&file_name(account)) {
        let _ = std::fs::remove_file(path);
    }
}

pub fn get(account: &str) -> Option<String> {
    keyring_get(account).or_else(|| file_get(account))
}

pub fn set(account: &str, label: &str, token: &str) -> Option<&'static str> {
    if keyring_set(account, label, token) {
        file_clear(account);
        Some("keyring")
    } else if file_set(account, token) {
        Some("file")
    } else {
        None
    }
}

pub fn clear(account: &str) {
    keyring_clear(account);
    file_clear(account);
}

pub fn store_of(account: &str) -> &'static str {
    if file_get(account).is_some() {
        "file"
    } else {
        "keyring"
    }
}
