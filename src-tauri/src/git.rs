use serde::Serialize;
use std::io::{Read, Write};
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

#[derive(Serialize)]
pub struct GitResult {
    code: i32,
    stdout: String,
    stderr: String,
}

fn run(cwd: &str, args: &[String], input: Option<&str>, limit: Duration) -> Result<GitResult, String> {
    run_program("git", cwd, args, input, limit)
}

fn run_program(program: &str, cwd: &str, args: &[String], input: Option<&str>, limit: Duration) -> Result<GitResult, String> {
    let mut cmd = Command::new(if program == "git" { crate::tools::program("git") } else { program.to_string() });
    let login = if program == "git" { crate::github::credential_args(args) } else { None };
    if let Some((config, token)) = &login {
        cmd.args(config).env("COOPER_GITHUB_TOKEN", token);
    }
    cmd.args(args);
    if program == "git" {
        cmd.env("GIT_TERMINAL_PROMPT", "0")
            .env("GIT_EDITOR", "true")
            .env("GIT_SEQUENCE_EDITOR", "true")
            .env("GCM_INTERACTIVE", "never")
            .env("SSH_ASKPASS_REQUIRE", "never")
            .env("GIT_SSH_COMMAND", "ssh -o BatchMode=yes");
    }
    cmd.stdin(if input.is_some() { Stdio::piped() } else { Stdio::null() })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if Path::new(cwd).is_dir() {
        cmd.current_dir(cwd);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    let mut child = cmd.spawn().map_err(|e| format!("{program}: {e}"))?;
    if let (Some(text), Some(mut stdin)) = (input, child.stdin.take()) {
        let text = text.to_string();
        std::thread::spawn(move || {
            let _ = stdin.write_all(text.as_bytes());
        });
    }
    let mut out = child.stdout.take().ok_or("no stdout")?;
    let mut err = child.stderr.take().ok_or("no stderr")?;
    let out_reader = std::thread::spawn(move || {
        let mut b = Vec::new();
        let _ = out.read_to_end(&mut b);
        b
    });
    let err_reader = std::thread::spawn(move || {
        let mut b = Vec::new();
        let _ = err.read_to_end(&mut b);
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
                return Err(format!("{program} took too long and was stopped"));
            }
        }
    };
    Ok(GitResult {
        code: status.code().unwrap_or(-1),
        stdout: String::from_utf8_lossy(&out_reader.join().unwrap_or_default()).into_owned(),
        stderr: String::from_utf8_lossy(&err_reader.join().unwrap_or_default()).into_owned(),
    })
}

#[tauri::command]
pub async fn git_run(cwd: String, args: Vec<String>, input: Option<String>, timeout: Option<u64>) -> Result<GitResult, String> {
    let limit = Duration::from_secs(timeout.unwrap_or(60).clamp(1, 600));
    tauri::async_runtime::spawn_blocking(move || run(&cwd, &args, input.as_deref(), limit))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn proc_run(program: String, args: Vec<String>, cwd: String, timeout: Option<u64>) -> Result<GitResult, String> {
    let limit = Duration::from_secs(timeout.unwrap_or(20).clamp(1, 120));
    tauri::async_runtime::spawn_blocking(move || run_program(&program, &cwd, &args, None, limit))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn proc_pipe(program: String, args: Vec<String>, input: String, cwd: String, timeout: Option<u64>) -> Result<GitResult, String> {
    let limit = Duration::from_secs(timeout.unwrap_or(20).clamp(1, 120));
    tauri::async_runtime::spawn_blocking(move || run_program(&program, &cwd, &args, Some(&input), limit))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn git(dir: &Path, args: &[&str]) -> GitResult {
        let args: Vec<String> = args.iter().map(|s| s.to_string()).collect();
        run(dir.to_str().unwrap(), &args, None, Duration::from_secs(20)).unwrap()
    }

    #[test]
    fn commit_with_awkward_message_and_names() {
        let dir = std::env::temp_dir().join(format!("cooper-git-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        assert_eq!(git(&dir, &["init", "-q"]).code, 0);
        std::fs::write(dir.join("ad $(boşluk) \"tırnak\".txt"), "x").unwrap();
        assert_eq!(git(&dir, &["add", "-A"]).code, 0);
        let r = git(&dir, &["-c", "user.name=T", "-c", "user.email=t@t", "commit", "-q", "-m", "ilk \"commit\" $HOME; `id`"]);
        assert_eq!(r.code, 0, "{}", r.stderr);
        let log = git(&dir, &["log", "-1", "--format=%s"]);
        assert_eq!(log.stdout.trim(), "ilk \"commit\" $HOME; `id`");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn push_without_credentials_fails_instead_of_waiting() {
        let dir = std::env::temp_dir().join(format!("cooper-git-push-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        git(&dir, &["init", "-q"]);
        let started = Instant::now();
        let r = git(&dir, &["ls-remote", "https://example.invalid/none.git"]);
        assert_ne!(r.code, 0);
        assert!(started.elapsed() < Duration::from_secs(15));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
