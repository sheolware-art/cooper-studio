use serde::Serialize;
use std::collections::HashMap;
use std::io::Read;
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

static CANCEL: AtomicBool = AtomicBool::new(false);
static BUSY: AtomicBool = AtomicBool::new(false);
const CAP: usize = 4 * 1024 * 1024;

#[derive(Serialize)]
pub struct TestRun {
    code: Option<i32>,
    stdout: String,
    stderr: String,
    report: String,
    timed_out: bool,
    cancelled: bool,
}

fn tail(mut b: Vec<u8>) -> String {
    if b.len() > CAP {
        b.drain(..b.len() - CAP);
    }
    String::from_utf8_lossy(&b).into_owned()
}

#[tauri::command]
pub async fn test_run(program: String, args: Vec<String>, cwd: String, env: Option<HashMap<String, String>>, timeout: Option<u64>) -> Result<TestRun, String> {
    if BUSY.swap(true, Ordering::SeqCst) {
        return Err("Tests are already running".into());
    }
    CANCEL.store(false, Ordering::SeqCst);
    let r = tauri::async_runtime::spawn_blocking(move || run(program, args, cwd, env, timeout)).await.map_err(|e| e.to_string());
    BUSY.store(false, Ordering::SeqCst);
    r?
}

#[tauri::command]
pub fn test_cancel() {
    CANCEL.store(true, Ordering::SeqCst);
}

fn run(program: String, args: Vec<String>, cwd: String, env: Option<HashMap<String, String>>, timeout: Option<u64>) -> Result<TestRun, String> {
    let target = crate::remote::current().filter(|t| crate::remote::map_path(t, &cwd).is_some());
    let report_dir = match &target { Some(t) => std::path::PathBuf::from(&t.local_root), None => std::env::temp_dir() };
    let report = report_dir.join(format!("{}cooper-test-report-{}-{}", if target.is_some() { "." } else { "" }, std::process::id(), Instant::now().elapsed().as_nanos() ^ std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0)));
    let report_s = report.to_string_lossy().to_string();
    let mut args: Vec<String> = args.into_iter().map(|a| a.replace("{report}", &report_s)).collect();
    let mut program = program;
    if let Some(t) = &target {
        let quote = |s: &str| if !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || "/._-+=:@%,".contains(c)) { s.to_string() } else { format!("'{}'", s.replace('\'', "'\\''")) };
        let line = std::iter::once(program.as_str()).chain(args.iter().map(|a| a.as_str())).map(quote).collect::<Vec<_>>().join(" ");
        if let Some((p, a)) = crate::remote::wrap(t, &line, &cwd) {
            program = p;
            args = a;
        }
    }
    let exe = if Path::new(&program).is_absolute() { program.clone().into() } else { crate::lsp::find(&program).unwrap_or_else(|| program.clone().into()) };
    let mut cmd = Command::new(&exe);
    cmd.args(&args).env("PATH", crate::lsp::path_for_children()).env("CI", "1").env("FORCE_COLOR", "0").env("NO_COLOR", "1").envs(env.unwrap_or_default());
    cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    if Path::new(&cwd).is_dir() {
        cmd.current_dir(&cwd);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    let mut child = cmd.spawn().map_err(|e| format!("{program} could not start: {e}"))?;
    let mut out = child.stdout.take().ok_or("no stdout")?;
    let mut err = child.stderr.take().ok_or("no stderr")?;
    let out_t = std::thread::spawn(move || {
        let mut b = Vec::new();
        let _ = out.read_to_end(&mut b);
        b
    });
    let err_t = std::thread::spawn(move || {
        let mut b = Vec::new();
        let _ = err.read_to_end(&mut b);
        b
    });
    let limit = Duration::from_secs(timeout.unwrap_or(600).clamp(5, 3600));
    let started = Instant::now();
    let (mut timed_out, mut cancelled) = (false, false);
    let code = loop {
        if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
            break status.code();
        }
        if CANCEL.load(Ordering::SeqCst) {
            cancelled = true;
        } else if started.elapsed() > limit {
            timed_out = true;
        }
        if cancelled || timed_out {
            let _ = child.kill();
            let _ = child.wait();
            break None;
        }
        std::thread::sleep(Duration::from_millis(80));
    };
    let stdout = tail(out_t.join().unwrap_or_default());
    let stderr = tail(err_t.join().unwrap_or_default());
    let report_text = std::fs::read_to_string(&report).unwrap_or_default();
    let _ = std::fs::remove_file(&report);
    Ok(TestRun { code, stdout, stderr, report: report_text, timed_out, cancelled })
}
