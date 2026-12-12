use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::process::{Command, Stdio};
use tauri::http::{Request, Response};

#[tauri::command]
pub async fn read_many(paths: Vec<String>, max: u64) -> Result<tauri::ipc::Response, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut out: Vec<u8> = Vec::with_capacity(4 + paths.len() * 4);
        let mut body: Vec<u8> = Vec::new();
        out.extend_from_slice(&(paths.len() as u32).to_le_bytes());
        for p in &paths {
            let len: i32 = match std::fs::metadata(p) {
                Ok(m) if m.is_file() && m.len() > max => -2,
                Ok(m) if m.is_file() => match std::fs::read(p) {
                    Ok(bytes) if bytes.len() as u64 <= max => {
                        body.extend_from_slice(&bytes);
                        bytes.len() as i32
                    }
                    Ok(_) => -2,
                    Err(_) => -1,
                },
                _ => -1,
            };
            out.extend_from_slice(&len.to_le_bytes());
        }
        out.extend_from_slice(&body);
        tauri::ipc::Response::new(out)
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn move_to_trash(paths: Vec<String>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || trash::delete_all(&paths).map_err(|e| e.to_string()))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn restore_from_trash(paths: Vec<String>) -> Result<Vec<String>, String> {
    #[cfg(any(target_os = "windows", all(unix, not(target_os = "macos"), not(target_os = "ios"), not(target_os = "android"))))]
    {
        tauri::async_runtime::spawn_blocking(move || {
            let wanted: std::collections::HashSet<std::path::PathBuf> = paths.iter().map(std::path::PathBuf::from).collect();
            let mut newest: std::collections::HashMap<std::path::PathBuf, trash::TrashItem> = std::collections::HashMap::new();
            for item in trash::os_limited::list().map_err(|e| e.to_string())? {
                let original = item.original_path();
                if !wanted.contains(&original) {
                    continue;
                }
                let newer = newest.get(&original).map(|old| item.time_deleted > old.time_deleted).unwrap_or(true);
                if newer {
                    newest.insert(original, item);
                }
            }
            if newest.is_empty() {
                return Err("nothing to bring back: the trash no longer has these items".to_string());
            }
            let back: Vec<String> = newest.keys().map(|p| p.to_string_lossy().to_string()).collect();
            trash::os_limited::restore_all(newest.into_values()).map_err(|e| e.to_string())?;
            Ok(back)
        })
        .await
        .map_err(|e| e.to_string())?
    }
    #[cfg(not(any(target_os = "windows", all(unix, not(target_os = "macos"), not(target_os = "ios"), not(target_os = "android")))))]
    {
        let _ = paths;
        Err("bringing files back from the trash is not supported on this system".to_string())
    }
}

#[tauri::command]
pub async fn clipboard_set_text(app: tauri::AppHandle, text: String) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    {
        let (tx, rx) = std::sync::mpsc::channel::<()>();
        app.run_on_main_thread(move || {
            let board = gtk::Clipboard::get(&gtk::gdk::SELECTION_CLIPBOARD);
            board.set_text(&text);
            board.store();
            let _ = tx.send(());
        })
        .map_err(|e| e.to_string())?;
        tauri::async_runtime::spawn_blocking(move || rx.recv_timeout(std::time::Duration::from_secs(3)).map_err(|e| e.to_string()))
            .await
            .map_err(|e| e.to_string())?
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = (app, text);
        Err("not used on this system".to_string())
    }
}

#[tauri::command]
pub async fn clipboard_text(app: tauri::AppHandle) -> Result<String, String> {
    #[cfg(target_os = "linux")]
    {
        let (tx, rx) = std::sync::mpsc::channel::<String>();
        app.run_on_main_thread(move || {
            let board = gtk::Clipboard::get(&gtk::gdk::SELECTION_CLIPBOARD);
            board.request_text(move |_, text| {
                let _ = tx.send(text.map(|t| t.to_string()).unwrap_or_default());
            });
        })
        .map_err(|e| e.to_string())?;
        tauri::async_runtime::spawn_blocking(move || rx.recv_timeout(std::time::Duration::from_secs(2)).map_err(|_| "the clipboard did not answer".to_string()))
            .await
            .map_err(|e| e.to_string())?
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = app;
        Err("not used on this system".to_string())
    }
}

#[derive(serde::Serialize)]
pub struct ClipFiles {
    cut: bool,
    paths: Vec<String>,
}

#[tauri::command]
pub async fn clipboard_files(app: tauri::AppHandle) -> Result<ClipFiles, String> {
    #[cfg(target_os = "linux")]
    {
        let (tx, rx) = std::sync::mpsc::channel::<(bool, Vec<String>)>();
        app.run_on_main_thread(move || {
            fn paths_of(uris: &[String]) -> Vec<String> {
                uris.iter()
                    .filter_map(|u| gtk::glib::filename_from_uri(u).ok())
                    .map(|(p, _)| p.to_string_lossy().to_string())
                    .collect()
            }
            let board = gtk::Clipboard::get(&gtk::gdk::SELECTION_CLIPBOARD);
            board.request_contents(&gtk::gdk::Atom::intern("x-special/gnome-copied-files"), move |board, data| {
                let text = String::from_utf8_lossy(&data.data()).to_string();
                let mut lines = text.lines();
                let cut = lines.next().map(|l| l.trim() == "cut").unwrap_or(false);
                let uris: Vec<String> = lines.map(|l| l.trim().to_string()).filter(|l| !l.is_empty()).collect();
                if !uris.is_empty() {
                    let _ = tx.send((cut, paths_of(&uris)));
                    return;
                }
                board.request_uris(move |board, list| {
                    let uris: Vec<String> = list.iter().map(|u| u.to_string()).collect();
                    if uris.is_empty() {
                        let _ = tx.send((false, Vec::new()));
                        return;
                    }
                    board.request_contents(&gtk::gdk::Atom::intern("application/x-kde-cutselection"), move |_, d| {
                        let _ = tx.send((d.data().first() == Some(&b'1'), paths_of(&uris)));
                    });
                });
            });
        })
        .map_err(|e| e.to_string())?;
        let (cut, paths) = tauri::async_runtime::spawn_blocking(move || rx.recv_timeout(std::time::Duration::from_secs(3)).unwrap_or((false, Vec::new())))
            .await
            .map_err(|e| e.to_string())?;
        Ok(ClipFiles { cut, paths })
    }
    #[cfg(windows)]
    {
        let _ = app;
        tauri::async_runtime::spawn_blocking(|| {
            use std::os::windows::process::CommandExt;
            let out = Command::new("powershell")
                .args(["-NoProfile", "-NonInteractive", "-Command", "Get-Clipboard -Format FileDropList | ForEach-Object { $_.FullName }"])
                .creation_flags(0x0800_0000)
                .output()
                .map_err(|e| e.to_string())?;
            let paths = String::from_utf8_lossy(&out.stdout).lines().map(|l| l.trim().to_string()).filter(|l| !l.is_empty()).collect();
            Ok(ClipFiles { cut: false, paths })
        })
        .await
        .map_err(|e| e.to_string())?
    }
    #[cfg(not(any(target_os = "linux", windows)))]
    {
        let _ = app;
        Ok(ClipFiles { cut: false, paths: Vec::new() })
    }
}

#[tauri::command]
pub fn open_path(path: String) -> Result<(), String> {
    if !std::path::Path::new(&path).exists() {
        return Err(format!("{path} does not exist"));
    }
    #[cfg(target_os = "windows")]
    let mut cmd = Command::new("explorer");
    #[cfg(target_os = "macos")]
    let mut cmd = Command::new("open");
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    let mut cmd = Command::new("xdg-open");
    let mut child = cmd
        .arg(&path)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| e.to_string())?;
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}

const CHUNK: u64 = 4 * 1024 * 1024;

fn mime_of(path: &str) -> &'static str {
    let ext = path.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "ico" => "image/x-icon",
        "avif" => "image/avif",
        "svg" => "image/svg+xml",
        "tif" | "tiff" => "image/tiff",
        "pdf" => "application/pdf",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "ogg" | "oga" => "audio/ogg",
        "opus" => "audio/opus",
        "flac" => "audio/flac",
        "m4a" => "audio/mp4",
        "aac" => "audio/aac",
        "mp4" | "m4v" => "video/mp4",
        "webm" => "video/webm",
        "ogv" => "video/ogg",
        "mov" => "video/quicktime",
        "mkv" => "video/x-matroska",
        "avi" => "video/x-msvideo",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        _ => "application/octet-stream",
    }
}

fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn parse_range(header: &str, size: u64) -> Option<(u64, u64)> {
    let spec = header.trim().strip_prefix("bytes=")?.split(',').next()?.trim();
    let (a, b) = spec.split_once('-')?;
    if size == 0 {
        return None;
    }
    if a.is_empty() {
        let n: u64 = b.parse().ok()?;
        let n = n.min(size);
        return if n == 0 { None } else { Some((size - n, size - 1)) };
    }
    let start: u64 = a.parse().ok()?;
    if start >= size {
        return None;
    }
    let end = if b.is_empty() {
        (start + CHUNK - 1).min(size - 1)
    } else {
        b.parse::<u64>().ok()?.min(size - 1)
    };
    if end < start {
        return None;
    }
    Some((start, end))
}

fn reply(status: u16, mime: &str, body: Vec<u8>, extra: &[(&str, String)]) -> Response<Vec<u8>> {
    let mut r = Response::builder()
        .status(status)
        .header("Content-Type", mime)
        .header("Access-Control-Allow-Origin", "*")
        .header("Access-Control-Expose-Headers", "Content-Range, Content-Length, Accept-Ranges")
        .header("Accept-Ranges", "bytes")
        .header("Cache-Control", "no-store");
    for (k, v) in extra {
        r = r.header(*k, v.as_str());
    }
    r.body(body).unwrap_or_else(|_| Response::new(Vec::new()))
}

pub fn serve(request: &Request<Vec<u8>>) -> Response<Vec<u8>> {
    let raw = request.uri().path();
    let path = percent_decode(raw.strip_prefix('/').unwrap_or(raw));
    let mime = mime_of(&path);

    let mut file = match File::open(&path) {
        Ok(f) => f,
        Err(e) => return reply(404, "text/plain", e.to_string().into_bytes(), &[]),
    };
    let size = match file.metadata() {
        Ok(m) if m.is_file() => m.len(),
        _ => return reply(404, "text/plain", b"not a file".to_vec(), &[]),
    };

    let range = request.headers().get("range").and_then(|v| v.to_str().ok()).map(|h| parse_range(h, size));
    let (status, start, end) = match range {
        Some(Some((a, b))) => (206, a, b),
        Some(None) => {
            return reply(416, mime, Vec::new(), &[("Content-Range", format!("bytes */{size}"))]);
        }
        None if size == 0 => return reply(200, mime, Vec::new(), &[]),
        None => (200, 0, size - 1),
    };

    let len = end - start + 1;
    let mut body = vec![0u8; len as usize];
    if file.seek(SeekFrom::Start(start)).is_err() || file.read_exact(&mut body).is_err() {
        return reply(500, "text/plain", b"read failed".to_vec(), &[]);
    }
    let mut extra = vec![("Content-Length", len.to_string())];
    if status == 206 {
        extra.push(("Content-Range", format!("bytes {start}-{end}/{size}")));
    }
    reply(status, mime, body, &extra)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ranges() {
        assert_eq!(parse_range("bytes=0-9", 100), Some((0, 9)));
        assert_eq!(parse_range("bytes=90-", 100), Some((90, 99)));
        assert_eq!(parse_range("bytes=-10", 100), Some((90, 99)));
        assert_eq!(parse_range("bytes=0-500", 100), Some((0, 99)));
        assert_eq!(parse_range("bytes=100-", 100), None);
        assert_eq!(parse_range("bytes=0-", 10 * CHUNK), Some((0, CHUNK - 1)));
        assert_eq!(percent_decode("%2Ftmp%2Fa%20b%C3%A7.png"), "/tmp/a bç.png");
    }

    #[test]
    fn serves_a_range_of_a_file() {
        let dir = std::env::temp_dir().join(format!("cooper-serve-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("ç ö.bin");
        std::fs::write(&file, (0u8..200).collect::<Vec<_>>()).unwrap();
        let encoded: String = file
            .to_str()
            .unwrap()
            .bytes()
            .map(|b| if b.is_ascii_alphanumeric() || b == b'.' { (b as char).to_string() } else { format!("%{b:02X}") })
            .collect();
        let req = Request::builder()
            .uri(format!("cooperfile://localhost/{encoded}"))
            .header("Range", "bytes=10-19")
            .body(Vec::new())
            .unwrap();
        let res = serve(&req);
        assert_eq!(res.status(), 206);
        assert_eq!(res.body(), &(10u8..20).collect::<Vec<_>>());
        let whole = serve(&Request::builder().uri(format!("cooperfile://localhost/{encoded}")).body(Vec::new()).unwrap());
        assert_eq!(whole.status(), 200);
        assert_eq!(whole.body().len(), 200);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn trashed_file_leaves_its_folder() {
        let dir = std::env::temp_dir().join(format!("cooper-trash-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("silinecek.txt");
        std::fs::write(&file, "x").unwrap();
        trash::delete_all([&file]).unwrap();
        assert!(!file.exists());
        #[cfg(any(windows, all(unix, not(target_os = "macos"), not(target_os = "ios"), not(target_os = "android"))))]
        if let Ok(items) = trash::os_limited::list() {
            let ours: Vec<_> = items.into_iter().filter(|i| i.original_parent == dir).collect();
            let _ = trash::os_limited::purge_all(ours);
        }
        let _ = std::fs::remove_dir_all(&dir);
    }
}
