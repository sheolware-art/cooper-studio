use serde::Serialize;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};
use tauri::AppHandle;

const MARK: &str = "\u{1e}";
const LIMIT: usize = 500;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Candidate {
    text: String,
    desc: String,
}

fn run(mut cmd: Command, limit: Duration) -> Option<String> {
    cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    let mut child = cmd.spawn().ok()?;
    let mut stdout = child.stdout.take()?;
    let reader = std::thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = stdout.read_to_end(&mut buf);
        buf
    });
    let until = Instant::now() + limit;
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) if Instant::now() < until => std::thread::sleep(Duration::from_millis(10)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
    let bytes = reader.join().ok()?;
    Some(String::from_utf8_lossy(&bytes).into_owned())
}

fn after_mark(text: &str) -> &str {
    text.rfind(MARK).map(|i| &text[i + MARK.len()..]).unwrap_or(text)
}

fn prepare(cmd: &mut Command, line: &str, cwd: Option<&str>, path: Option<&str>) {
    cmd.env("COOPER_LINE", line);
    if let Some(p) = path.filter(|p| !p.is_empty()) {
        cmd.env("PATH", p);
    }
    if let Some(dir) = cwd.filter(|d| Path::new(d).is_dir()) {
        cmd.current_dir(dir);
    }
}

fn complete_with(kind: &str, line: &str, cwd: Option<&str>, path: Option<&str>, dir: Option<&Path>) -> Vec<Candidate> {
    let limit = Duration::from_secs(8);
    let out = match kind {
        "fish" => {
            let mut cmd = Command::new("fish");
            cmd.args(["-c", "printf '\\x1e'; complete --do-complete=$COOPER_LINE"]);
            prepare(&mut cmd, line, cwd, path);
            run(cmd, limit)
        }
        "bash" => {
            let Some(dir) = dir else { return Vec::new() };
            let mut cmd = Command::new("bash");
            cmd.arg("--norc").arg("--noprofile").arg(dir.join("complete.bash"));
            prepare(&mut cmd, line, cwd, path);
            run(cmd, limit)
        }
        "zsh" => {
            let Some(dir) = dir else { return Vec::new() };
            let mut cmd = Command::new("zsh");
            cmd.arg("-f").arg(dir.join("complete.zsh"));
            cmd.env("COOPER_ZCOMPDUMP", dir.join("zcompdump"));
            prepare(&mut cmd, line, cwd, path);
            run(cmd, limit)
        }
        "powershell" => {
            let mut cmd = Command::new(if cfg!(windows) { "powershell.exe" } else { "pwsh" });
            cmd.args([
                "-NoLogo", "-NoProfile", "-NonInteractive", "-Command",
                "[Console]::OutputEncoding=[Text.Encoding]::UTF8; \
                 $l=$env:COOPER_LINE; Write-Output ([char]0x1e); \
                 (TabExpansion2 -inputScript $l -cursorColumn $l.Length).CompletionMatches | \
                 ForEach-Object { $_.CompletionText + \"`t\" + ($_.ToolTip -replace '\\s+',' ') }",
            ]);
            prepare(&mut cmd, line, cwd, None);
            run(cmd, Duration::from_secs(8))
        }
        _ => None,
    };
    parse(kind, after_mark(&out.unwrap_or_default()))
}

fn parse(kind: &str, text: &str) -> Vec<Candidate> {
    let mut seen = std::collections::HashSet::new();
    let mut list = Vec::new();
    for raw in text.lines() {
        let raw = raw.trim_end_matches('\r');
        if raw.trim().is_empty() {
            continue;
        }
        let (text, desc) = match kind {
            "zsh" => match raw.split_once(" -- ") {
                Some((t, d)) => (t, d),
                None => (raw, ""),
            },
            _ => match raw.split_once('\t') {
                Some((t, d)) => (t, d),
                None => (raw, ""),
            },
        };
        let text = text.trim_end();
        if text.is_empty() {
            continue;
        }
        let desc = if desc.trim() == text { "" } else { desc.trim() };
        if seen.insert(text.to_string()) {
            list.push(Candidate { text: text.to_string(), desc: desc.to_string() });
        }
        if list.len() >= LIMIT {
            break;
        }
    }
    list
}

#[tauri::command]
pub async fn pty_complete(
    app: AppHandle,
    kind: String,
    line: String,
    cwd: Option<String>,
    path: Option<String>,
) -> Result<Vec<Candidate>, String> {
    let dir = crate::pty::integration_dir(&app).ok();
    tauri::async_runtime::spawn_blocking(move || {
        complete_with(&kind, &line, cwd.as_deref(), path.as_deref(), dir.as_deref())
    })
    .await
    .map_err(|e| e.to_string())
}

fn home() -> PathBuf {
    std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
        .unwrap_or_default()
}

fn read_bytes(path: &Path) -> Vec<u8> {
    std::fs::read(path).unwrap_or_default()
}

fn fish_history() -> Vec<String> {
    let base = std::env::var_os("XDG_DATA_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| home().join(".local/share"));
    let text = String::from_utf8_lossy(&read_bytes(&base.join("fish/fish_history"))).into_owned();
    text.lines()
        .filter_map(|l| l.strip_prefix("- cmd: "))
        .map(|c| {
            let mut out = String::new();
            let mut chars = c.chars();
            while let Some(ch) = chars.next() {
                if ch == '\\' {
                    match chars.next() {
                        Some('n') => out.push('\n'),
                        Some('\\') => out.push('\\'),
                        Some(o) => { out.push('\\'); out.push(o); }
                        None => out.push('\\'),
                    }
                } else {
                    out.push(ch);
                }
            }
            out
        })
        .collect()
}

fn unmetafy(bytes: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == 0x83 && i + 1 < bytes.len() {
            out.push(bytes[i + 1] ^ 32);
            i += 2;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    out
}

fn zsh_history() -> Vec<String> {
    let file = std::env::var_os("HISTFILE")
        .map(PathBuf::from)
        .filter(|p| p.to_string_lossy().contains("zsh"))
        .unwrap_or_else(|| home().join(".zsh_history"));
    let text = String::from_utf8_lossy(&unmetafy(&read_bytes(&file))).into_owned();
    let mut out: Vec<String> = Vec::new();
    let mut joining = false;
    for line in text.lines() {
        let entry = if joining {
            None
        } else if let Some(rest) = line.strip_prefix(": ") {
            rest.split_once(';').map(|(_, cmd)| cmd.to_string())
        } else {
            Some(line.to_string())
        };
        let piece = entry.unwrap_or_else(|| line.to_string());
        let continues = piece.ends_with('\\');
        let piece = piece.trim_end_matches('\\').to_string();
        if joining {
            if let Some(last) = out.last_mut() {
                last.push('\n');
                last.push_str(&piece);
            }
        } else {
            out.push(piece);
        }
        joining = continues;
    }
    out
}

fn bash_history() -> Vec<String> {
    let file = std::env::var_os("HISTFILE")
        .map(PathBuf::from)
        .filter(|p| p.to_string_lossy().contains("bash"))
        .unwrap_or_else(|| home().join(".bash_history"));
    String::from_utf8_lossy(&read_bytes(&file))
        .lines()
        .filter(|l| !(l.starts_with('#') && l[1..].chars().all(|c| c.is_ascii_digit())))
        .map(str::to_string)
        .collect()
}

fn powershell_history() -> Vec<String> {
    let base = std::env::var_os("APPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(|| home().join(".local/share"));
    let file = if cfg!(windows) {
        base.join("Microsoft/Windows/PowerShell/PSReadLine/ConsoleHost_history.txt")
    } else {
        home().join(".local/share/powershell/PSReadLine/ConsoleHost_history.txt")
    };
    String::from_utf8_lossy(&read_bytes(&file)).lines().map(str::to_string).collect()
}

pub fn history_of(kind: &str) -> Vec<String> {
    let all = match kind {
        "fish" => fish_history(),
        "zsh" => zsh_history(),
        "bash" => bash_history(),
        "powershell" => powershell_history(),
        _ => Vec::new(),
    };
    let mut seen = std::collections::HashSet::new();
    let mut out: Vec<String> = all
        .into_iter()
        .rev()
        .map(|c| c.trim_end().to_string())
        .filter(|c| !c.trim().is_empty() && !c.contains('\n'))
        .filter(|c| seen.insert(c.clone()))
        .take(5000)
        .collect();
    out.reverse();
    out
}

#[tauri::command]
pub async fn pty_history(kind: String) -> Vec<String> {
    tauri::async_runtime::spawn_blocking(move || history_of(&kind))
        .await
        .unwrap_or_default()
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    fn dir() -> PathBuf {
        let d = std::env::temp_dir().join(format!("cooper-complete-test-{}", std::process::id()));
        crate::pty::install_integration(&d).unwrap();
        d
    }

    fn texts(list: &[Candidate]) -> Vec<String> {
        list.iter().map(|c| c.text.clone()).collect()
    }

    #[test]
    fn fish_completes_commands_and_paths() {
        if !Path::new("/usr/bin/fish").exists() { return; }
        let got = complete_with("fish", "ls /usr/sha", Some("/tmp"), None, None);
        assert!(texts(&got).contains(&"/usr/share/".to_string()), "{:?}", texts(&got));
        let got = complete_with("fish", "git chec", Some("/tmp"), None, None);
        let c = got.iter().find(|c| c.text == "checkout").expect("checkout");
        assert!(!c.desc.is_empty());
    }

    #[test]
    fn bash_completes_commands_and_paths() {
        if !Path::new("/usr/bin/bash").exists() { return; }
        let d = dir();
        let got = complete_with("bash", "ls /usr/sha", Some("/tmp"), None, Some(&d));
        assert!(texts(&got).contains(&"/usr/share/".to_string()), "{:?}", texts(&got));
        let got = complete_with("bash", "ech", Some("/tmp"), None, Some(&d));
        assert!(texts(&got).contains(&"echo".to_string()), "{:?}", texts(&got));
        let got = complete_with("bash", "git chec", Some("/tmp"), None, Some(&d));
        assert!(texts(&got).iter().any(|t| t.starts_with("checkout")), "{:?}", texts(&got));
    }

    #[test]
    fn zsh_completes_commands_and_paths() {
        if !Path::new("/usr/bin/zsh").exists() { return; }
        let d = dir();
        let got = complete_with("zsh", "ls /usr/sha", Some("/tmp"), None, Some(&d));
        assert!(texts(&got).iter().any(|t| t.trim_end_matches('/') == "/usr/share"), "{:?}", texts(&got));
        let got = complete_with("zsh", "git chec", Some("/tmp"), None, Some(&d));
        assert!(texts(&got).iter().any(|t| t == "checkout"), "{:?}", texts(&got));
    }

    #[test]
    fn zsh_history_is_unmetafied() {
        let raw = [b": 1:0;echo a".as_slice(), &[0x83, 0xc3 ^ 32, 0x83, 0xa7 ^ 32]].concat();
        assert_eq!(String::from_utf8(unmetafy(&raw)).unwrap(), ": 1:0;echo aç");
    }
}
