use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{mpsc, Mutex};
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};

const BASH_RC: &str = include_str!("../shell/cooper.bash");
const ZSH_ENV: &str = include_str!("../shell/zsh/.zshenv");
const ZSH_PROFILE: &str = include_str!("../shell/zsh/.zprofile");
const ZSH_RC: &str = include_str!("../shell/zsh/.zshrc");
const ZSH_LOGIN: &str = include_str!("../shell/zsh/.zlogin");
const FISH_INIT: &str = include_str!("../shell/cooper.fish");
const PWSH_INIT: &str = include_str!("../shell/cooper.ps1");
const BASH_COMPLETE: &str = include_str!("../shell/complete.bash");
const ZSH_COMPLETE: &str = include_str!("../shell/complete.zsh");

const CMD_PROMPT: &str = "$E]633;P;Cwd=$P$E\\$E]633;A$E\\$P$G$E]633;B$E\\";

#[derive(Clone, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum PtyEvent {
    Data { data: String },
    Exit { code: Option<u32> },
    Mode { mode: Mode },
}

struct Session {
    master: Box<dyn MasterPty + Send>,
    input: mpsc::Sender<Vec<u8>>,
    child: Box<dyn Child + Send + Sync>,
    pid: Option<u32>,
}

#[derive(Default)]
pub struct Ptys {
    next: AtomicU32,
    map: Mutex<HashMap<u32, Session>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Spawned {
    id: u32,
    shell: String,
    kind: String,
    pid: Option<u32>,
}

#[derive(Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Mode {
    echo: bool,
    canonical: bool,
    busy: bool,
    program: Option<String>,
}

pub fn default_shell() -> String {
    if cfg!(windows) {
        return "powershell.exe".into();
    }
    std::env::var("SHELL")
        .ok()
        .filter(|s| !s.trim().is_empty() && Path::new(s).exists())
        .unwrap_or_else(|| "/bin/bash".into())
}

fn kind_of(shell: &str) -> String {
    let name = Path::new(shell)
        .file_name()
        .map(|n| n.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    let name = name.trim_end_matches(".exe");
    match name {
        "bash" | "zsh" | "fish" => name.to_string(),
        "pwsh" | "powershell" => "powershell".into(),
        "cmd" => "cmd".into(),
        "wsl" => "wsl".into(),
        _ => "other".into(),
    }
}

fn on_path(name: &str) -> Option<PathBuf> {
    let file = if cfg!(windows) && !name.ends_with(".exe") { format!("{name}.exe") } else { name.to_string() };
    std::env::var_os("PATH").and_then(|paths| std::env::split_paths(&paths).map(|p| p.join(&file)).find(|p| p.is_file()))
}

fn git_bash() -> Option<PathBuf> {
    let mut places: Vec<PathBuf> = Vec::new();
    for var in ["ProgramFiles", "ProgramFiles(x86)", "ProgramW6432"] {
        if let Some(base) = std::env::var_os(var) {
            places.push(PathBuf::from(base).join("Git").join("bin").join("bash.exe"));
        }
    }
    if let Some(local) = std::env::var_os("LOCALAPPDATA") {
        places.push(PathBuf::from(local).join("Programs").join("Git").join("bin").join("bash.exe"));
    }
    if let Some(git) = on_path("git") {
        if let Some(root) = git.parent().and_then(|p| p.parent()) {
            places.push(root.join("bin").join("bash.exe"));
        }
    }
    places.into_iter().find(|p| p.is_file())
}

fn wsl() -> Option<PathBuf> {
    let system = std::env::var_os("SystemRoot").map(|r| PathBuf::from(r).join("System32").join("wsl.exe"));
    system.filter(|p| p.is_file()).or_else(|| on_path("wsl"))
}

fn program_for(shell: &str) -> Result<String, String> {
    match shell {
        "gitbash" => git_bash().map(|p| p.to_string_lossy().to_string()).ok_or_else(|| "Git Bash was not found. Install Git for Windows from git-scm.com".to_string()),
        "wsl" => wsl().map(|p| p.to_string_lossy().to_string()).ok_or_else(|| "WSL is not installed. Run: wsl --install".to_string()),
        "pwsh" => on_path("pwsh").map(|p| p.to_string_lossy().to_string()).ok_or_else(|| "PowerShell 7 was not found. Install it with: winget install Microsoft.PowerShell".to_string()),
        other => Ok(other.to_string()),
    }
}

#[tauri::command]
pub fn pty_shells() -> Vec<String> {
    let mut out = Vec::new();
    if cfg!(windows) {
        out.push("powershell".to_string());
        if on_path("pwsh").is_some() {
            out.push("pwsh".into());
        }
        out.push("cmd".into());
        if git_bash().is_some() {
            out.push("gitbash".into());
        }
        if wsl().is_some() {
            out.push("wsl".into());
        }
    } else {
        for name in ["zsh", "bash", "fish", "sh"] {
            if on_path(name).is_some() || Path::new(&format!("/bin/{name}")).exists() {
                out.push(name.to_string());
            }
        }
    }
    out
}

fn write_if_changed(path: &Path, text: &str) -> std::io::Result<()> {
    if std::fs::read_to_string(path).map(|old| old == text).unwrap_or(false) {
        return Ok(());
    }
    std::fs::write(path, text)
}

pub(crate) fn integration_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_cache_dir()
        .map_err(|e| e.to_string())?
        .join("shell-integration");
    install_integration(&base)?;
    Ok(base)
}

pub(crate) fn install_integration(base: &Path) -> Result<(), String> {
    let zsh = base.join("zsh");
    std::fs::create_dir_all(&zsh).map_err(|e| e.to_string())?;
    let files = [
        (base.join("cooper.bash"), BASH_RC),
        (base.join("cooper.fish"), FISH_INIT),
        (base.join("cooper.ps1"), PWSH_INIT),
        (base.join("complete.bash"), BASH_COMPLETE),
        (base.join("complete.zsh"), ZSH_COMPLETE),
        (zsh.join(".zshenv"), ZSH_ENV),
        (zsh.join(".zprofile"), ZSH_PROFILE),
        (zsh.join(".zshrc"), ZSH_RC),
        (zsh.join(".zlogin"), ZSH_LOGIN),
    ];
    for (path, text) in files {
        write_if_changed(&path, text).map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn fish_quote(path: &Path) -> String {
    let raw = path.to_string_lossy();
    format!("'{}'", raw.replace('\\', "\\\\").replace('\'', "\\'"))
}

fn decode(carry: &mut Vec<u8>, chunk: &[u8]) -> String {
    carry.extend_from_slice(chunk);
    let mut out = String::new();
    let mut start = 0;
    loop {
        match std::str::from_utf8(&carry[start..]) {
            Ok(s) => {
                out.push_str(s);
                start = carry.len();
                break;
            }
            Err(e) => {
                let good = e.valid_up_to();
                out.push_str(std::str::from_utf8(&carry[start..start + good]).unwrap_or(""));
                start += good;
                match e.error_len() {
                    Some(n) => {
                        out.push('\u{FFFD}');
                        start += n;
                    }
                    None => break,
                }
            }
        }
    }
    carry.drain(..start);
    out
}

#[cfg(unix)]
fn signal_group(pgrp: i32, sig: i32) {
    if pgrp > 1 {
        unsafe {
            libc::kill(-pgrp, sig);
        }
    }
}

#[cfg(unix)]
fn signal_pid(pid: Option<u32>, sig: i32) {
    if let Some(pid) = pid.filter(|p| *p > 1) {
        unsafe {
            libc::kill(pid as i32, sig);
        }
    }
}

#[cfg(target_os = "linux")]
fn session_members(sid: u32) -> Vec<i32> {
    let mut out = Vec::new();
    let sid = sid as i32;
    if let Ok(dir) = std::fs::read_dir("/proc") {
        for entry in dir.flatten() {
            let Some(pid) = entry.file_name().to_str().and_then(|n| n.parse::<i32>().ok()) else {
                continue;
            };
            if pid != sid && unsafe { libc::getsid(pid) } == sid {
                out.push(pid);
            }
        }
    }
    out
}

#[cfg(all(unix, not(target_os = "linux")))]
fn session_members(_sid: u32) -> Vec<i32> {
    Vec::new()
}

#[cfg(unix)]
fn signal_session(pg: Option<i32>, pid: Option<u32>, sig: i32) {
    if let Some(pid) = pid {
        for member in session_members(pid) {
            unsafe {
                libc::kill(member, sig);
            }
        }
    }
    if let Some(pg) = pg {
        signal_group(pg, sig);
    }
    signal_pid(pid, sig);
}

#[tauri::command]
pub fn pty_default_shell() -> String {
    default_shell()
}

pub struct Opened {
    session: Session,
    reader: Box<dyn Read + Send>,
    kind: String,
    shell: String,
}

fn open(
    shell: Option<String>,
    cwd: Option<String>,
    cols: u16,
    rows: u16,
    env: Option<HashMap<String, String>>,
    dir: Option<&Path>,
    args: Option<Vec<String>>,
) -> Result<Opened, String> {
    let plain = args.is_some();
    let shell = if plain {
        let name = shell.clone().unwrap_or_default();
        crate::lsp::find(&name).map(|p| p.to_string_lossy().to_string()).ok_or_else(|| format!("{name} was not found"))?
    } else {
        program_for(&shell.filter(|s| !s.trim().is_empty()).unwrap_or_else(default_shell))?
    };
    let kind = if plain { "remote".to_string() } else { kind_of(&shell) };
    let env = env.unwrap_or_default();
    let home = env
        .get("HOME")
        .cloned()
        .or_else(|| std::env::var("HOME").ok())
        .unwrap_or_default();

    let mut cmd = CommandBuilder::new(&shell);
    if let Some(a) = &args {
        cmd.args(a);
    }
    match (kind.as_str(), if plain { None } else { dir }) {
        ("bash", Some(dir)) => {
            cmd.arg("--rcfile");
            cmd.arg(dir.join("cooper.bash"));
            cmd.arg("-i");
        }
        ("zsh", Some(dir)) => {
            let user = env
                .get("ZDOTDIR")
                .cloned()
                .or_else(|| std::env::var("ZDOTDIR").ok())
                .filter(|v| !v.is_empty())
                .unwrap_or_else(|| home.clone());
            cmd.env("COOPER_USER_ZDOTDIR", user);
            cmd.env("ZDOTDIR", dir.join("zsh"));
            cmd.args(["-l", "-i"]);
        }
        ("fish", Some(dir)) => {
            cmd.args(["-l", "-i", "-C"]);
            cmd.arg(format!("source {}", fish_quote(&dir.join("cooper.fish"))));
        }
        ("powershell", Some(dir)) => {
            let script = dir.join("cooper.ps1").to_string_lossy().replace('\'', "''");
            cmd.args(["-NoLogo", "-NoExit", "-ExecutionPolicy", "Bypass", "-Command"]);
            cmd.arg(format!(". '{script}'"));
        }
        ("cmd", _) => {
            cmd.env("PROMPT", CMD_PROMPT);
        }
        ("wsl", Some(dir)) => {
            let rc = dir.join("cooper.bash").to_string_lossy().replace('\'', "");
            cmd.args(["-e", "bash", "-c"]);
            cmd.arg(format!("exec bash --rcfile \"$(wslpath -a '{rc}')\" -i"));
        }
        ("powershell", None) | ("remote", _) => {}
        _ => {
            if cfg!(unix) {
                cmd.args(["-l", "-i"]);
            }
        }
    }

    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");
    cmd.env("TERM_PROGRAM", "CooperStudio");
    cmd.env("COOPER_TERMINAL", "1");
    cmd.env("POWERLEVEL9K_DISABLE_CONFIGURATION_WIZARD", "true");
    cmd.env("POWERLEVEL9K_INSTANT_PROMPT", "off");
    cmd.env("DISABLE_AUTO_UPDATE", "true");
    cmd.env("DISABLE_UPDATE_PROMPT", "true");
    if std::env::var_os("LESS").is_none() {
        cmd.env("LESS", "FR");
    }
    for (k, v) in &env {
        if k != "ZDOTDIR" {
            cmd.env(k, v);
        }
    }
    let extra = crate::tools::extra_path();
    if !extra.is_empty() {
        let base = cmd.get_env("PATH").map(|p| p.to_os_string()).or_else(|| std::env::var_os("PATH")).unwrap_or_default();
        let joined = std::env::split_paths(&base).chain(extra.iter().cloned()).collect::<Vec<_>>();
        if let Ok(p) = std::env::join_paths(joined) {
            cmd.env("PATH", p);
        }
        if let Ok(p) = std::env::join_paths(&extra) {
            cmd.env("COOPER_EXTRA_PATH", p);
        }
    }
    if let Some(dir) = cwd.filter(|d| Path::new(d).is_dir()) {
        cmd.cwd(dir);
    } else if !home.is_empty() {
        cmd.cwd(&home);
    }

    let pair = native_pty_system()
        .openpty(PtySize {
            rows: rows.max(2),
            cols: cols.max(10),
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| e.to_string())?;

    let child = pair.slave.spawn_command(cmd).map_err(|e| e.to_string())?;
    drop(pair.slave);

    let reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    let mut writer = pair.master.take_writer().map_err(|e| e.to_string())?;
    let pid = child.process_id();

    let (input, queue) = mpsc::channel::<Vec<u8>>();
    std::thread::spawn(move || {
        while let Ok(bytes) = queue.recv() {
            if writer.write_all(&bytes).and_then(|_| writer.flush()).is_err() {
                break;
            }
        }
    });

    Ok(Opened {
        session: Session {
            master: pair.master,
            input,
            child,
            pid,
        },
        reader,
        kind,
        shell,
    })
}

fn pump(mut reader: Box<dyn Read + Send>, mut sink: impl FnMut(PtyEvent) -> bool) -> bool {
    let mut buf = vec![0u8; 64 * 1024];
    let mut carry = Vec::new();
    loop {
        match reader.read(&mut buf) {
            Ok(0) | Err(_) => return true,
            Ok(n) => {
                let text = decode(&mut carry, &buf[..n]);
                if !text.is_empty() && !sink(PtyEvent::Data { data: text }) {
                    return false;
                }
            }
        }
    }
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub fn pty_spawn(
    app: AppHandle,
    state: State<Ptys>,
    shell: Option<String>,
    cwd: Option<String>,
    cols: u16,
    rows: u16,
    env: Option<HashMap<String, String>>,
    on_event: Channel<PtyEvent>,
    args: Option<Vec<String>>,
) -> Result<Spawned, String> {
    let dir = integration_dir(&app).ok();
    let opened = open(shell, cwd, cols, rows, env, dir.as_deref(), args)?;
    let pid = opened.session.pid;
    let id = state.next.fetch_add(1, Ordering::Relaxed) + 1;
    state.map.lock().unwrap().insert(id, opened.session);

    #[cfg(windows)]
    {
        let handle = app.clone();
        let events = on_event.clone();
        std::thread::spawn(move || loop {
            std::thread::sleep(std::time::Duration::from_millis(300));
            let state = handle.state::<Ptys>();
            let mut map = state.map.lock().unwrap();
            let Some(session) = map.get_mut(&id) else { return };
            if let Ok(Some(status)) = session.child.try_wait() {
                map.remove(&id);
                drop(map);
                let _ = events.send(PtyEvent::Exit { code: Some(status.exit_code()) });
                return;
            }
        });
    }

    watch_mode(app.clone(), id, on_event.clone());
    let handle = app.clone();
    let reader = opened.reader;
    std::thread::spawn(move || {
        let listening = pump(reader, |ev| on_event.send(ev).is_ok());
        let session = handle.state::<Ptys>().map.lock().unwrap().remove(&id);
        let Some(mut session) = session else { return };
        if !listening {
            shut(session);
            return;
        }
        let code = session.child.wait().ok().map(|st| st.exit_code());
        let _ = on_event.send(PtyEvent::Exit { code });
    });

    Ok(Spawned {
        id,
        shell: opened.shell,
        kind: opened.kind,
        pid,
    })
}

#[tauri::command]
pub fn pty_write(state: State<Ptys>, id: u32, data: String) -> Result<(), String> {
    let map = state.map.lock().unwrap();
    let s = map.get(&id).ok_or("no such terminal")?;
    s.input.send(data.into_bytes()).map_err(|_| "terminal is closed".to_string())
}

#[tauri::command]
pub fn pty_resize(state: State<Ptys>, id: u32, cols: u16, rows: u16) -> Result<(), String> {
    let map = state.map.lock().unwrap();
    let s = map.get(&id).ok_or("no such terminal")?;
    s.master
        .resize(PtySize {
            rows: rows.max(2),
            cols: cols.max(10),
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| e.to_string())
}

fn mode_of(s: &Session) -> Mode {
    #[cfg(unix)]
    {
        let mut echo = true;
        let mut canonical = true;
        if let Some(fd) = s.master.as_raw_fd() {
            let mut t: libc::termios = unsafe { std::mem::zeroed() };
            if unsafe { libc::tcgetattr(fd, &mut t) } == 0 {
                echo = t.c_lflag & libc::ECHO != 0;
                canonical = t.c_lflag & libc::ICANON != 0;
            }
        }
        let group = s.master.process_group_leader();
        let busy = match (group, s.pid) {
            (Some(pg), Some(pid)) => pg > 0 && pg as u32 != pid,
            _ => false,
        };
        let program = if busy {
            group
                .and_then(|pg| std::fs::read_to_string(format!("/proc/{pg}/comm")).ok())
                .map(|n| n.trim().to_string())
                .filter(|n| !n.is_empty())
        } else {
            None
        };
        Mode { echo, canonical, busy, program }
    }
    #[cfg(not(unix))]
    {
        let _ = s;
        Mode { echo: true, canonical: true, busy: false, program: None }
    }
}

#[tauri::command]
pub fn pty_mode(state: State<Ptys>, id: u32) -> Result<Mode, String> {
    let map = state.map.lock().unwrap();
    let s = map.get(&id).ok_or("no such terminal")?;
    Ok(mode_of(s))
}

fn watch_mode(app: AppHandle, id: u32, events: Channel<PtyEvent>) {
    if cfg!(not(unix)) {
        return;
    }
    std::thread::spawn(move || {
        let mut last: Option<Mode> = None;
        loop {
            std::thread::sleep(std::time::Duration::from_millis(80));
            let now = {
                let state = app.state::<Ptys>();
                let map = state.map.lock().unwrap();
                match map.get(&id) {
                    Some(s) => mode_of(s),
                    None => return,
                }
            };
            if last.as_ref() != Some(&now) {
                if events.send(PtyEvent::Mode { mode: now.clone() }).is_err() {
                    return;
                }
                last = Some(now);
            }
        }
    });
}

#[tauri::command]
pub fn pty_signal(state: State<Ptys>, id: u32, signal: String) -> Result<bool, String> {
    let map = state.map.lock().unwrap();
    let s = map.get(&id).ok_or("no such terminal")?;
    #[cfg(unix)]
    {
        let sig = match signal.as_str() {
            "INT" => libc::SIGINT,
            "TERM" => libc::SIGTERM,
            "KILL" => libc::SIGKILL,
            "HUP" => libc::SIGHUP,
            _ => return Err("unknown signal".into()),
        };
        match (s.master.process_group_leader(), s.pid) {
            (Some(pg), Some(pid)) if pg > 1 && pg as u32 != pid => {
                signal_group(pg, sig);
                Ok(true)
            }
            _ => Ok(false),
        }
    }
    #[cfg(not(unix))]
    {
        let _ = (s, signal);
        Ok(false)
    }
}

fn shut(mut s: Session) {
    #[cfg(unix)]
    {
        let pg = s.master.process_group_leader();
        let pid = s.pid;
        let members = pid.map(session_members).unwrap_or_default();
        signal_session(pg, pid, libc::SIGHUP);
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(600));
            for member in members {
                unsafe {
                    libc::kill(member, libc::SIGKILL);
                }
            }
            signal_session(pg, pid, libc::SIGKILL);
            let _ = s.child.kill();
            let _ = s.child.wait();
        });
    }
    #[cfg(not(unix))]
    {
        let _ = s.child.kill();
    }
}

#[tauri::command]
pub fn pty_kill(state: State<Ptys>, id: u32) -> Result<(), String> {
    let session = state.map.lock().unwrap().remove(&id);
    if let Some(s) = session {
        shut(s);
    }
    Ok(())
}

pub fn kill_all(app: &AppHandle) {
    let all: Vec<Session> = app
        .state::<Ptys>()
        .map
        .lock()
        .unwrap()
        .drain()
        .map(|(_, s)| s)
        .collect();
    if all.is_empty() {
        return;
    }
    #[cfg(unix)]
    {
        let groups: Vec<_> = all
            .iter()
            .map(|s| (s.master.process_group_leader(), s.pid, s.pid.map(session_members).unwrap_or_default()))
            .collect();
        for (pg, pid, _) in &groups {
            signal_session(*pg, *pid, libc::SIGHUP);
        }
        std::thread::sleep(std::time::Duration::from_millis(400));
        for (pg, pid, members) in &groups {
            for member in members {
                unsafe {
                    libc::kill(*member, libc::SIGKILL);
                }
            }
            signal_session(*pg, *pid, libc::SIGKILL);
        }
    }
    for mut s in all {
        let _ = s.child.kill();
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex as StdMutex};
    use std::time::{Duration, Instant};

    struct Probe {
        session: Session,
        out: Arc<StdMutex<String>>,
        exited: Arc<StdMutex<bool>>,
    }

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("cooper-pty-test-{}-{}", tag, std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("home")).unwrap();
        dir
    }

    fn start(shell: &str, tag: &str) -> Option<Probe> {
        if !Path::new(shell).exists() {
            return None;
        }
        let dir = temp_dir(tag);
        install_integration(&dir).unwrap();
        let mut env = HashMap::new();
        env.insert("HOME".to_string(), dir.join("home").to_string_lossy().to_string());
        let opened = open(Some(shell.into()), Some("/tmp".into()), 100, 30, Some(env), Some(&dir), None).unwrap();
        let out = Arc::new(StdMutex::new(String::new()));
        let exited = Arc::new(StdMutex::new(false));
        let (o, x, reader) = (out.clone(), exited.clone(), opened.reader);
        let answer = opened.session.input.clone();
        std::thread::spawn(move || {
            pump(reader, |ev| {
                if let PtyEvent::Data { data } = ev {
                    if data.contains("\x1b[c") || data.contains("\x1b[0c") {
                        let _ = answer.send(b"\x1b[?62;22c".to_vec());
                    }
                    o.lock().unwrap().push_str(&data);
                }
                true
            });
            *x.lock().unwrap() = true;
        });
        let probe = Probe { session: opened.session, out, exited };
        assert!(probe.wait_for("\x1b]633;A\x07", Duration::from_secs(10)), "{shell}: no first prompt");
        Some(probe)
    }

    impl Probe {
        fn text(&self) -> String {
            self.out.lock().unwrap().clone()
        }
        fn send(&self, s: &str) {
            self.session.input.send(s.as_bytes().to_vec()).unwrap();
        }
        fn wait_for(&self, needle: &str, limit: Duration) -> bool {
            let until = Instant::now() + limit;
            while Instant::now() < until {
                if self.text().contains(needle) {
                    return true;
                }
                std::thread::sleep(Duration::from_millis(20));
            }
            false
        }
        fn count(&self, needle: &str) -> usize {
            self.text().matches(needle).count()
        }
        fn run(&self, line: &str) -> String {
            let before = self.count("\x1b]633;D;");
            self.send(&format!("{line}\r"));
            let until = Instant::now() + Duration::from_secs(20);
            while Instant::now() < until && self.count("\x1b]633;D;") <= before {
                std::thread::sleep(Duration::from_millis(20));
            }
            let text = self.text();
            let at = text.rfind("\x1b]633;D;").expect("no end mark");
            text[at + 8..].split('\x07').next().unwrap().to_string()
        }
        fn mode(&self) -> (bool, bool, bool) {
            let fd = self.session.master.as_raw_fd().unwrap();
            let mut t: libc::termios = unsafe { std::mem::zeroed() };
            assert_eq!(unsafe { libc::tcgetattr(fd, &mut t) }, 0);
            let busy = match (self.session.master.process_group_leader(), self.session.pid) {
                (Some(pg), Some(pid)) => pg > 0 && pg as u32 != pid,
                _ => false,
            };
            (t.c_lflag & libc::ECHO != 0, t.c_lflag & libc::ICANON != 0, busy)
        }
        fn wait_mode(&self, want: impl Fn((bool, bool, bool)) -> bool) -> bool {
            let until = Instant::now() + Duration::from_secs(5);
            while Instant::now() < until {
                if want(self.mode()) {
                    return true;
                }
                std::thread::sleep(Duration::from_millis(30));
            }
            false
        }
    }

    fn exercise(shell: &str, tag: &str) {
        let Some(p) = start(shell, tag) else {
            eprintln!("skip: {shell} not installed");
            return;
        };

        assert_eq!(p.run("cd /usr"), "0", "{shell}: cd");
        assert!(p.wait_for("\x1b]633;P;Cwd=/usr\x07", Duration::from_secs(3)), "{shell}: cwd mark");
        assert_eq!(p.run("false"), "1", "{shell}: exit code");
        assert_eq!(p.run("echo cooper-42"), "0");
        assert!(p.text().contains("\x1b]633;C\x07"), "{shell}: start mark");
        assert!(p.text().contains("cooper-42"), "{shell}: output");
        let bad = if shell.ends_with("fish") { "echo )" } else { "fi" };
        assert_ne!(p.run(bad), "0", "{shell}: syntax error status");
        p.send("\x05\x15");
        assert_eq!(p.run("echo after-error"), "0", "{shell}: works after a syntax error");
        assert_eq!(p.run("export COOPER_KEEP=yes"), "0");
        p.run("echo keep=$COOPER_KEEP");
        assert!(p.text().contains("keep=yes"), "{shell}: environment persists");

        p.send("read -s secret; echo got-$secret\r");
        assert!(p.wait_mode(|(echo, canon, _)| !echo && (canon || shell.ends_with("fish"))), "{shell}: hidden input");
        p.send("hunter2\r");
        assert!(p.wait_for("got-hunter2", Duration::from_secs(5)), "{shell}: read");

        p.send("stty raw -echo; sleep 1; stty sane; sleep 1\r");
        assert!(p.wait_mode(|(_, canon, busy)| !canon && busy), "{shell}: raw mode");
        assert!(p.wait_mode(|(echo, canon, busy)| canon && echo && busy), "{shell}: back to canonical");
        p.wait_mode(|(_, _, busy)| !busy);

        let before = p.count("\x1b]633;D;");
        p.send("sleep 30\r");
        assert!(p.wait_mode(|(_, _, busy)| busy), "{shell}: busy while sleeping");
        p.send("\x03");
        let until = Instant::now() + Duration::from_secs(10);
        while Instant::now() < until && p.count("\x1b]633;D;") <= before {
            std::thread::sleep(Duration::from_millis(20));
        }
        assert!(p.count("\x1b]633;D;") > before, "{shell}: ctrl+c ends sleep");
        let alive = p.run("echo alive");
        assert_eq!(alive, "0", "{shell}: shell survives ctrl+c\n{:?}", &p.text()[p.text().len().saturating_sub(600)..]);

        p.send("printf '\\033[?1049h'; sleep 0.2; printf '\\033[?1049l'\r");
        assert!(p.wait_for("\x1b[?1049l", Duration::from_secs(5)), "{shell}: alt screen");

        p.send("sleep 300 &\r");
        std::thread::sleep(Duration::from_millis(300));
        let pid = p.session.pid.unwrap() as i32;
        let before = session_members(pid as u32);
        assert!(!before.is_empty(), "{shell}: background job not in the session");
        shut(p.session);
        let until = Instant::now() + Duration::from_secs(5);
        while Instant::now() < until && unsafe { libc::kill(pid, 0) } == 0 {
            std::thread::sleep(Duration::from_millis(50));
        }
        assert_ne!(unsafe { libc::kill(pid, 0) }, 0, "{shell}: shell still alive after kill");
        let until = Instant::now() + Duration::from_secs(3);
        while Instant::now() < until && before.iter().any(|m| unsafe { libc::kill(*m, 0) } == 0) {
            std::thread::sleep(Duration::from_millis(50));
        }
        assert!(before.iter().all(|m| unsafe { libc::kill(*m, 0) } != 0), "{shell}: session members survived");
        let until = Instant::now() + Duration::from_secs(5);
        while Instant::now() < until && !*p.exited.lock().unwrap() {
            std::thread::sleep(Duration::from_millis(50));
        }
        assert!(*p.exited.lock().unwrap(), "{shell}: reader did not finish");
    }

    #[test]
    fn bash_terminal() {
        exercise("/usr/bin/bash", "bash");
    }

    #[test]
    fn zsh_terminal() {
        exercise("/usr/bin/zsh", "zsh");
    }

    #[test]
    fn fish_terminal() {
        exercise("/usr/bin/fish", "fish");
    }

    #[test]
    fn utf8_split_across_reads() {
        let mut carry = Vec::new();
        let bytes = "ağ✓😀".as_bytes();
        let mut out = String::new();
        for b in bytes {
            out.push_str(&decode(&mut carry, std::slice::from_ref(b)));
        }
        assert_eq!(out, "ağ✓😀");
        assert!(carry.is_empty());
        assert_eq!(decode(&mut carry, &[b'x', 0xff, b'y']), "x\u{FFFD}y");
    }
}
