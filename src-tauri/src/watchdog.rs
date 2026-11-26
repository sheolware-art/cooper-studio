use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::OnceLock;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

#[derive(Default)]
pub struct Watchdog {
    last: AtomicU64,
    armed: AtomicBool,
    asking: AtomicBool,
    recovered: AtomicBool,
}

fn clock() -> u64 {
    static START: OnceLock<Instant> = OnceLock::new();
    START.get_or_init(Instant::now).elapsed().as_millis() as u64
}

struct Settings {
    limit: u64,
    auto: bool,
}

fn settings() -> Settings {
    let limit = std::env::var("COOPER_WATCHDOG_SECS").ok().and_then(|v| v.parse::<u64>().ok()).unwrap_or(12).max(3) * 1000;
    let auto = std::env::var("COOPER_WATCHDOG_AUTO").map(|v| v == "1").unwrap_or(false);
    Settings { limit, auto }
}

#[tauri::command]
pub fn watchdog_beat(state: State<Watchdog>, ready: Option<bool>) {
    state.last.store(clock(), Ordering::Relaxed);
    if ready.unwrap_or(true) {
        state.armed.store(true, Ordering::Relaxed);
    }
}

#[tauri::command]
pub fn watchdog_recovered(state: State<Watchdog>) -> bool {
    state.recovered.swap(false, Ordering::Relaxed)
}

fn recover(app: &AppHandle) {
    eprintln!("[Cooper] watchdog: the page did not answer for {} s, reloading it", settings().limit / 1000);
    let dog = app.state::<Watchdog>();
    dog.armed.store(false, Ordering::Relaxed);
    dog.recovered.store(true, Ordering::Relaxed);
    crate::pty::kill_all(app);
    crate::lsp::stop_all(app);
    let Some(window) = app.get_webview_window("main") else { return };
    #[cfg(target_os = "linux")]
    {
        let _ = window.with_webview(|w| {
            use webkit2gtk::WebViewExt;
            let view = w.inner();
            view.terminate_web_process();
            view.reload();
        });
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = window.reload();
    }
}

pub fn start(app: AppHandle) {
    let cfg = settings();
    std::thread::spawn(move || {
        let mut attentive_since: Option<u64> = None;
        loop {
            std::thread::sleep(Duration::from_millis(1000));
            let dog = app.state::<Watchdog>();
            let now = clock();
            let attentive = cfg.auto
                || app
                    .get_webview_window("main")
                    .map(|w| {
                        w.is_focused().unwrap_or(false) && w.is_visible().unwrap_or(true) && !w.is_minimized().unwrap_or(false)
                    })
                    .unwrap_or(false);
            if !attentive {
                attentive_since = None;
                continue;
            }
            let since = *attentive_since.get_or_insert(now);
            if !dog.armed.load(Ordering::Relaxed) || dog.asking.load(Ordering::Relaxed) {
                continue;
            }
            let quiet = now.saturating_sub(dog.last.load(Ordering::Relaxed));
            if quiet < cfg.limit || now.saturating_sub(since) < cfg.limit {
                continue;
            }
            dog.asking.store(true, Ordering::Relaxed);
            if cfg.auto {
                recover(&app);
                dog.asking.store(false, Ordering::Relaxed);
                continue;
            }
            let handle = app.clone();
            app.dialog()
                .message("Cooper Studio has stopped responding: its page has been stuck for a while.\n\nReload it? Your open tabs come back, and unsaved changes are offered for restore.")
                .title("Cooper Studio is not responding")
                .kind(MessageDialogKind::Warning)
                .buttons(MessageDialogButtons::OkCancelCustom("Reload".into(), "Wait".into()))
                .show(move |reload| {
                    let dog = handle.state::<Watchdog>();
                    let still = clock().saturating_sub(dog.last.load(Ordering::Relaxed)) >= settings().limit;
                    if reload && still {
                        recover(&handle);
                    } else {
                        dog.last.store(clock(), Ordering::Relaxed);
                    }
                    dog.asking.store(false, Ordering::Relaxed);
                });
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn limit_has_a_floor() {
        std::env::set_var("COOPER_WATCHDOG_SECS", "1");
        assert_eq!(settings().limit, 3000);
        std::env::remove_var("COOPER_WATCHDOG_SECS");
        assert_eq!(settings().limit, 12000);
    }
}
