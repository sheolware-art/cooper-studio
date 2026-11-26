use std::time::Duration;

#[cfg(target_os = "linux")]
fn to_bmp(surface: cairo::Surface, area: Area) -> Result<String, String> {
    let source = cairo::ImageSurface::try_from(surface).map_err(|_| "The snapshot is not an image".to_string())?;
    let (sw, sh) = (source.width() as f64, source.height() as f64);
    if sw <= 0.0 || sh <= 0.0 {
        return Err("The snapshot is empty".into());
    }
    let scale = if area.view_width > 0.0 { sw / area.view_width } else { 1.0 };
    let (x, y) = ((area.x * scale).clamp(0.0, sw - 1.0), (area.y * scale).clamp(0.0, sh - 1.0));
    let cw = if area.width > 0.0 { (area.width * scale).min(sw - x) } else { sw - x };
    let ch = if area.height > 0.0 { (area.height * scale).min(sh - y) } else { sh - y };
    let fit = (area.max / cw).min(area.max / ch).min(1.0);
    let (w, h) = ((cw * fit).round().max(1.0) as i32, (ch * fit).round().max(1.0) as i32);
    let mut copy = cairo::ImageSurface::create(cairo::Format::ARgb32, w, h).map_err(|e| e.to_string())?;
    {
        let cr = cairo::Context::new(&copy).map_err(|e| e.to_string())?;
        cr.scale(fit, fit);
        cr.set_source_surface(&source, -x, -y).map_err(|e| e.to_string())?;
        cr.source().set_filter(cairo::Filter::Good);
        cr.paint().map_err(|e| e.to_string())?;
    }
    copy.flush();
    let stride = copy.stride() as usize;
    let data = copy.data().map_err(|e| e.to_string())?;
    let row = w as usize * 4;
    let size = 54 + row * h as usize;
    let mut out = Vec::with_capacity(size);
    out.extend_from_slice(b"BM");
    out.extend_from_slice(&(size as u32).to_le_bytes());
    out.extend_from_slice(&[0, 0, 0, 0]);
    out.extend_from_slice(&54u32.to_le_bytes());
    out.extend_from_slice(&40u32.to_le_bytes());
    out.extend_from_slice(&w.to_le_bytes());
    out.extend_from_slice(&(-h).to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&32u16.to_le_bytes());
    out.extend_from_slice(&0u32.to_le_bytes());
    out.extend_from_slice(&((row * h as usize) as u32).to_le_bytes());
    out.extend_from_slice(&2835u32.to_le_bytes());
    out.extend_from_slice(&2835u32.to_le_bytes());
    out.extend_from_slice(&0u32.to_le_bytes());
    out.extend_from_slice(&0u32.to_le_bytes());
    for y in 0..h as usize {
        let line = &data[y * stride..y * stride + row];
        for px in line.chunks(4) {
            out.extend_from_slice(&[px[0], px[1], px[2], 255]);
        }
    }
    Ok(format!("data:image/bmp;base64,{}", crate::fetch::base64(&out)))
}

#[cfg(windows)]
unsafe fn read_stream(stream: &windows::Win32::System::Com::IStream) -> Result<Vec<u8>, String> {
    use windows::Win32::System::Com::STREAM_SEEK_SET;
    stream.Seek(0, STREAM_SEEK_SET, None).map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    let mut buf = vec![0u8; 1 << 16];
    loop {
        let mut read = 0u32;
        let hr = stream.Read(buf.as_mut_ptr() as *mut core::ffi::c_void, buf.len() as u32, Some(&mut read));
        if hr.is_err() {
            return Err(hr.message().to_string());
        }
        if read == 0 {
            break;
        }
        out.extend_from_slice(&buf[..read as usize]);
    }
    Ok(out)
}

#[derive(serde::Deserialize, Clone, Copy)]
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub struct Area {
    #[serde(default)]
    x: f64,
    #[serde(default)]
    y: f64,
    #[serde(default)]
    width: f64,
    #[serde(default)]
    height: f64,
    #[serde(default)]
    view_width: f64,
    #[serde(default = "default_max")]
    max: f64,
}

fn default_max() -> f64 {
    1400.0
}

#[derive(serde::Serialize)]
pub struct Shot {
    url: String,
    cropped: bool,
}

#[tauri::command]
pub async fn ai_snapshot(app: tauri::AppHandle, area: Option<Area>) -> Result<Shot, String> {
    let area = area.unwrap_or(Area { x: 0.0, y: 0.0, width: 0.0, height: 0.0, view_width: 0.0, max: default_max() });
    #[cfg(target_os = "linux")]
    {
        use tauri::Manager;
        let window = app.get_webview_window("main").ok_or("The main window was not found")?;
        let (tx, rx) = std::sync::mpsc::channel::<Result<String, String>>();
        window
            .with_webview(move |w| {
                use webkit2gtk::{SnapshotOptions, SnapshotRegion, WebViewExt};
                let view = w.inner();
                view.snapshot(SnapshotRegion::Visible, SnapshotOptions::NONE, None::<&webkit2gtk::gio::Cancellable>, move |res| {
                    let _ = tx.send(res.map_err(|e| e.to_string()).and_then(|s| to_bmp(s, area)));
                });
            })
            .map_err(|e| e.to_string())?;
        let url = tauri::async_runtime::spawn_blocking(move || rx.recv_timeout(Duration::from_secs(10)).map_err(|_| "The snapshot took too long".to_string())?)
            .await
            .map_err(|e| e.to_string())??;
        return Ok(Shot { url, cropped: true });
    }
    #[cfg(windows)]
    {
        use tauri::Manager;
        use webview2_com::CapturePreviewCompletedHandler;
        use webview2_com::Microsoft::Web::WebView2::Win32::COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG;
        use windows::Win32::Foundation::HGLOBAL;
        use windows::Win32::System::Com::StructuredStorage::CreateStreamOnHGlobal;
        let _ = area;
        let window = app.get_webview_window("main").ok_or("The main window was not found")?;
        let (tx, rx) = std::sync::mpsc::channel::<Result<Vec<u8>, String>>();
        window
            .with_webview(move |w| {
                let fail = tx.clone();
                let started = (|| -> windows::core::Result<()> {
                    unsafe {
                        let webview = w.controller().CoreWebView2()?;
                        let stream = CreateStreamOnHGlobal(HGLOBAL::default(), true)?;
                        let reader = stream.clone();
                        let handler = CapturePreviewCompletedHandler::create(Box::new(move |res| {
                            let _ = tx.send(res.map_err(|e| e.to_string()).and_then(|_| read_stream(&reader)));
                            Ok(())
                        }));
                        webview.CapturePreview(COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG, &stream, &handler)
                    }
                })();
                if let Err(e) = started {
                    let _ = fail.send(Err(e.to_string()));
                }
            })
            .map_err(|e| e.to_string())?;
        let png = tauri::async_runtime::spawn_blocking(move || rx.recv_timeout(Duration::from_secs(10)).map_err(|_| "The snapshot took too long".to_string())?)
            .await
            .map_err(|e| e.to_string())??;
        return Ok(Shot { url: format!("data:image/png;base64,{}", crate::fetch::base64(&png)), cropped: false });
    }
    #[cfg(not(any(target_os = "linux", windows)))]
    {
        let _ = (app, area, Duration::from_secs(0));
        Err("Screenshots are not available on this system".into())
    }
}
