use serde::Serialize;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::{Duration, Instant};
use tauri::ipc::Channel;

use crate::fetch::{base64, download, exe, find_dir_with, free_bytes, guarded, make_runnable, on_path, remote_size, send, sha256_header, sha256_of, unpack};

static INSTALLING: AtomicBool = AtomicBool::new(false);
static CANCEL: AtomicBool = AtomicBool::new(false);
static SEQ: AtomicU64 = AtomicU64::new(0);

const PIPER_RELEASE: &str = "https://github.com/rhasspy/piper/releases/download/2023.11.14-2";
const VOICE_BASE: &str = "https://huggingface.co/rhasspy/piper-voices/resolve/main";

const VOICES: [(&str, &str, &str, &str, u64); 9] = [
    ("tr_TR-dfki-medium", "tr", "Turkish", "tr/tr_TR/dfki/medium", 63),
    ("en_US-lessac-medium", "en", "English (US)", "en/en_US/lessac/medium", 63),
    ("en_GB-alan-medium", "en", "English (UK)", "en/en_GB/alan/medium", 63),
    ("de_DE-thorsten-medium", "de", "German", "de/de_DE/thorsten/medium", 63),
    ("fr_FR-siwis-medium", "fr", "French", "fr/fr_FR/siwis/medium", 63),
    ("es_ES-davefx-medium", "es", "Spanish", "es/es_ES/davefx/medium", 63),
    ("it_IT-riccardo-x_low", "it", "Italian", "it/it_IT/riccardo/x_low", 28),
    ("ru_RU-irina-medium", "ru", "Russian", "ru/ru_RU/irina/medium", 63),
    ("nl_NL-mls-medium", "nl", "Dutch", "nl/nl_NL/mls/medium", 63),
];

fn home() -> Result<PathBuf, String> {
    crate::secrets::data("piper").ok_or_else(|| "The app data folder is not ready".to_string())
}

fn bin() -> Option<PathBuf> {
    let b = home().ok()?.join("bin").join(exe("piper"));
    b.is_file().then_some(b)
}

fn voice_files(id: &str) -> Result<(PathBuf, PathBuf), String> {
    if !VOICES.iter().any(|v| v.0 == id) {
        return Err("Unknown voice".into());
    }
    let dir = home()?.join("voices");
    Ok((dir.join(format!("{id}.onnx")), dir.join(format!("{id}.onnx.json"))))
}

fn asset() -> Option<&'static str> {
    match (std::env::consts::OS, std::env::consts::ARCH) {
        ("linux", "x86_64") => Some("piper_linux_x86_64.tar.gz"),
        ("linux", "aarch64") => Some("piper_linux_aarch64.tar.gz"),
        ("windows", "x86_64") => Some("piper_windows_amd64.zip"),
        _ => None,
    }
}

fn base_override() -> Option<String> {
    std::env::var("COOPER_PIPER_DOWNLOAD").ok().map(|b| b.trim_end_matches('/').to_string())
}

fn espeak() -> Option<PathBuf> {
    on_path("espeak-ng")
}

#[derive(Serialize)]
struct Voice {
    id: &'static str,
    lang: &'static str,
    label: &'static str,
    mb: u64,
    installed: bool,
}

#[derive(Serialize)]
pub struct Status {
    installed: bool,
    installing: bool,
    supported: bool,
    system: bool,
    voices: Vec<Voice>,
}

#[tauri::command]
pub fn tts_status() -> Status {
    Status {
        installed: bin().is_some(),
        installing: INSTALLING.load(Ordering::SeqCst),
        supported: asset().is_some(),
        system: cfg!(windows) || espeak().is_some(),
        voices: VOICES
            .iter()
            .map(|(id, lang, label, _, mb)| Voice { id, lang, label, mb: *mb, installed: voice_files(id).map(|(a, b)| a.is_file() && b.is_file()).unwrap_or(false) })
            .collect(),
    }
}

fn install(channel: &Channel<String>) -> Result<(), String> {
    let a = asset().ok_or("Cooper can install Piper on 64-bit Linux and Windows only")?;
    let home = home()?;
    fs::create_dir_all(&home).map_err(|e| e.to_string())?;
    let url = format!("{}/{a}", base_override().unwrap_or_else(|| PIPER_RELEASE.into()));
    let total = remote_size(&url).unwrap_or(0);
    if let Some(free) = free_bytes(&home) {
        if total > 0 && free < total * 4 {
            return Err("Not enough free disk space for Piper".into());
        }
    }
    let file = home.join(if a.ends_with(".zip") { "piper.zip" } else { "piper.tar.gz" });
    download(&url, &file, total, 1, 1, &CANCEL, channel)?;
    send(channel, serde_json::json!({ "phase": "extract" }));
    let staging = home.join("staging");
    unpack(&file, &staging)?;
    let Some(source) = find_dir_with(&staging, &exe("piper"), 3) else {
        let _ = fs::remove_dir_all(&staging);
        return Err("The download did not contain the piper program".into());
    };
    let _ = fs::remove_dir_all(home.join("bin"));
    fs::rename(&source, home.join("bin")).map_err(|e| e.to_string())?;
    let _ = fs::remove_dir_all(&staging);
    let _ = fs::remove_file(&file);
    make_runnable(&home.join("bin").join(exe("piper")));
    send(channel, serde_json::json!({ "phase": "done" }));
    Ok(())
}

#[tauri::command]
pub async fn tts_install(channel: Channel<String>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || guarded(&INSTALLING, &CANCEL, "Piper", || install(&channel))).await.map_err(|e| e.to_string())?
}

fn fetch_voice(id: &str, channel: &Channel<String>) -> Result<(), String> {
    let (onnx, json) = voice_files(id)?;
    let entry = VOICES.iter().find(|v| v.0 == id).ok_or("Unknown voice")?;
    let dir = onnx.parent().ok_or("Bad voice path")?.to_path_buf();
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let base = base_override().map(|b| format!("{b}/{id}")).unwrap_or_else(|| format!("{VOICE_BASE}/{}/{id}", entry.3));
    let json_url = format!("{base}.onnx.json");
    let out = crate::fetch::command("curl").args(["-fsSL", "--max-time", "60", "-o"]).arg(&json).arg(&json_url).stdin(Stdio::null()).stderr(Stdio::null()).status().map_err(|e| e.to_string())?;
    if !out.success() {
        return Err("Could not download the voice settings".into());
    }
    let url = format!("{base}.onnx");
    let total = remote_size(&url).unwrap_or(0);
    if let Some(free) = free_bytes(&dir) {
        if total > 0 && free < total + 100_000_000 {
            return Err("Not enough free disk space for this voice".into());
        }
    }
    let part = dir.join(format!("{id}.onnx.part"));
    download(&url, &part, total, 1, 1, &CANCEL, channel)?;
    if let Some(want) = sha256_header(&url) {
        send(channel, serde_json::json!({ "phase": "verify" }));
        if sha256_of(&part).as_deref() != Some(want.as_str()) {
            let _ = fs::remove_file(&part);
            return Err("The voice download was damaged; try again".into());
        }
    }
    fs::rename(&part, &onnx).map_err(|e| e.to_string())?;
    send(channel, serde_json::json!({ "phase": "done" }));
    Ok(())
}

#[tauri::command]
pub async fn tts_get_voice(id: String, channel: Channel<String>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || guarded(&INSTALLING, &CANCEL, "Piper", || fetch_voice(&id, &channel))).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn tts_cancel() {
    CANCEL.store(true, Ordering::SeqCst);
}

#[tauri::command]
pub fn tts_delete_voice(id: String) -> Result<(), String> {
    let (a, b) = voice_files(&id)?;
    let _ = fs::remove_file(a);
    let _ = fs::remove_file(b);
    Ok(())
}

#[tauri::command]
pub fn tts_remove() -> Result<(), String> {
    if INSTALLING.load(Ordering::SeqCst) {
        return Err("Wait until the download has finished or cancel it".into());
    }
    let home = home()?;
    if home.exists() {
        fs::remove_dir_all(&home).map_err(|e| format!("Could not remove Piper: {e}"))?;
    }
    Ok(())
}

fn run(mut cmd: Command, input: Option<&str>, wav: &Path) -> Result<String, String> {
    cmd.stdin(if input.is_some() { Stdio::piped() } else { Stdio::null() }).stdout(Stdio::null()).stderr(Stdio::piped());
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
    }
    let mut child = cmd.spawn().map_err(|e| format!("The voice could not start: {e}"))?;
    if let (Some(text), Some(mut stdin)) = (input, child.stdin.take()) {
        let _ = stdin.write_all(text.as_bytes());
    }
    let start = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) if start.elapsed() > Duration::from_secs(60) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err("Reading aloud took too long".into());
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(20)),
            Err(e) => return Err(e.to_string()),
        }
    }
    let out = child.wait_with_output().map_err(|e| e.to_string())?;
    let bytes = fs::read(wav).unwrap_or_default();
    let _ = fs::remove_file(wav);
    if !out.status.success() || bytes.len() < 64 {
        return Err(format!("The voice failed: {}", String::from_utf8_lossy(&out.stderr).lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("no sound came out").trim()));
    }
    Ok(base64(&bytes))
}

fn speak(text: &str, voice: &str, rate: f64) -> Result<String, String> {
    let cli = bin().ok_or("Piper is not installed")?;
    let (onnx, json) = voice_files(voice)?;
    if !onnx.is_file() || !json.is_file() {
        return Err("This voice is not downloaded".into());
    }
    let wav = home()?.join(format!("say-{}-{}.wav", std::process::id(), SEQ.fetch_add(1, Ordering::SeqCst)));
    let dir = cli.parent().map(Path::to_path_buf).unwrap_or_default();
    let mut cmd = crate::fetch::command(&cli);
    cmd.arg("--model").arg(&onnx).arg("--config").arg(&json).arg("--output_file").arg(&wav).arg("--length_scale").arg(format!("{:.2}", (1.0 / rate.clamp(0.5, 2.0)))).env("LD_LIBRARY_PATH", &dir);
    if dir.join("espeak-ng-data").is_dir() {
        cmd.arg("--espeak_data").arg(dir.join("espeak-ng-data"));
    }
    run(cmd, Some(&format!("{}\n", text.replace('\n', " "))), &wav)
}

fn system_lang(lang: &str) -> &str {
    if !lang.is_empty() && lang.len() <= 5 && lang.chars().all(|c| c.is_ascii_alphabetic() || c == '-') { lang } else { "en" }
}

fn system_wav() -> PathBuf {
    std::env::temp_dir().join(format!("cooper-say-{}-{}.wav", std::process::id(), SEQ.fetch_add(1, Ordering::SeqCst)))
}

#[cfg(windows)]
const SAPI: &str = "Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; $v = $s.GetInstalledVoices() | Where-Object { $_.Enabled -and $_.VoiceInfo.Culture.TwoLetterISOLanguageName -eq $env:COOPER_LANG } | Select-Object -First 1; if ($v) { $s.SelectVoice($v.VoiceInfo.Name) }; $s.Rate = [int]$env:COOPER_RATE; $s.SetOutputToWaveFile($env:COOPER_WAV); $s.Speak([Console]::In.ReadToEnd()); $s.Dispose()";

#[cfg(windows)]
fn system(text: &str, lang: &str, rate: f64) -> Result<String, String> {
    let wav = system_wav();
    let sapi_rate = (((rate.clamp(0.5, 2.0) - 1.0) * 10.0).round() as i32).clamp(-10, 10);
    let mut cmd = crate::fetch::command("powershell");
    cmd.args(["-NoProfile", "-NonInteractive", "-Command", SAPI]).env("COOPER_LANG", system_lang(lang)).env("COOPER_RATE", sapi_rate.to_string()).env("COOPER_WAV", &wav);
    run(cmd, Some(text), &wav)
}

#[cfg(not(windows))]
fn system(text: &str, lang: &str, rate: f64) -> Result<String, String> {
    let cli = espeak().ok_or("No system voice was found (espeak-ng)")?;
    let wav = system_wav();
    let mut cmd = crate::fetch::command(&cli);
    cmd.args(["-v", system_lang(lang), "-s", &format!("{}", (165.0 * rate.clamp(0.5, 2.0)).round() as u32), "-w"]).arg(&wav).arg("--stdin");
    run(cmd, Some(text), &wav)
}

#[tauri::command]
pub async fn tts_speak(text: String, engine: String, voice: Option<String>, lang: Option<String>, rate: Option<f64>) -> Result<String, String> {
    if text.trim().is_empty() {
        return Err("Nothing to read".into());
    }
    let text: String = text.chars().take(4000).collect();
    let rate = rate.unwrap_or(1.0);
    tauri::async_runtime::spawn_blocking(move || match engine.as_str() {
        "piper" => speak(&text, voice.as_deref().unwrap_or(""), rate),
        _ => system(&text, lang.as_deref().unwrap_or("en"), rate),
    })
    .await
    .map_err(|e| e.to_string())?
}
