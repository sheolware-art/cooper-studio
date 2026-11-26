use std::io::Write;
use std::process::Stdio;

#[cfg(windows)]
const TOAST: &str = "[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null; $x = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02); $t = $x.GetElementsByTagName('text'); $t.Item(0).AppendChild($x.CreateTextNode($env:COOPER_TITLE)) | Out-Null; $t.Item(1).AppendChild($x.CreateTextNode($env:COOPER_BODY)) | Out-Null; $n = [Windows.UI.Notifications.ToastNotification]::new($x); [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe').Show($n)";

#[tauri::command]
pub fn notify_desktop(title: String, body: String) -> Result<(), String> {
    let title: String = title.chars().take(120).collect();
    let body: String = body.chars().take(400).collect();
    if let Ok(log) = std::env::var("COOPER_NOTIFY_LOG") {
        let mut f = std::fs::OpenOptions::new().create(true).append(true).open(log).map_err(|e| e.to_string())?;
        writeln!(f, "{title}|{body}").map_err(|e| e.to_string())?;
        return Ok(());
    }
    #[cfg(windows)]
    {
        let mut child = crate::fetch::command("powershell")
            .args(["-NoProfile", "-NonInteractive", "-Command", TOAST])
            .env("COOPER_TITLE", &title)
            .env("COOPER_BODY", &body)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| e.to_string())?;
        std::thread::spawn(move || {
            let _ = child.wait();
        });
    }
    #[cfg(target_os = "linux")]
    {
        let mut child = crate::fetch::command("notify-send")
            .args(["-a", "Cooper Studio", "-i", "dialog-information", "--", &title, &body])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| "notify-send is not installed".to_string())?;
        std::thread::spawn(move || {
            let _ = child.wait();
        });
    }
    Ok(())
}
