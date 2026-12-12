use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::time::Duration;

const NETWORK: [&str; 5] = ["push", "pull", "fetch", "clone", "ls-remote"];

static TOKEN: Mutex<Option<Option<String>>> = Mutex::new(None);

fn data(name: &str) -> Option<std::path::PathBuf> {
    crate::secrets::data(name)
}

fn api_base() -> String {
    std::env::var("COOPER_GITHUB_API").unwrap_or_else(|_| "https://api.github.com".into()).trim_end_matches('/').to_string()
}

pub fn token() -> Option<String> {
    let mut cache = TOKEN.lock().ok()?;
    if cache.is_none() {
        *cache = Some(crate::secrets::get("github"));
    }
    cache.clone().flatten()
}

fn remember(token: Option<String>) {
    if let Ok(mut cache) = TOKEN.lock() {
        *cache = Some(token);
    }
}

pub fn credential_args(args: &[String]) -> Option<(Vec<String>, String)> {
    let verb = args.iter().find(|a| !a.starts_with('-'))?;
    if !NETWORK.contains(&verb.as_str()) {
        return None;
    }
    let token = token()?;
    let helper = "!f() { test \"$1\" = get && echo username=x-access-token && echo \"password=$COOPER_GITHUB_TOKEN\"; }; f";
    let config = vec![
        "-c".to_string(),
        "credential.https://github.com.helper=".to_string(),
        "-c".to_string(),
        format!("credential.https://github.com.helper={helper}"),
    ];
    Some((config, token))
}

fn valid_token(token: &str) -> bool {
    !token.is_empty() && token.len() <= 255 && token.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
}

fn api(method: &str, path: &str, body: Option<Value>, token: &str) -> Result<(u16, Value), String> {
    let url = format!("{}{}", api_base(), path);
    let payload = body.map(|b| b.to_string());
    let mut args = vec![
        "-sS", "--max-time", "25", "-X", method,
        "-H", "Accept: application/vnd.github+json",
        "-H", "X-GitHub-Api-Version: 2022-11-28",
        "-H", "User-Agent: Cooper-Studio",
        "-K", "-",
        "-w", "\n%{http_code}",
    ];
    if let Some(p) = payload.as_deref() {
        args.extend(["-H", "Content-Type: application/json", "--data-binary", p]);
    }
    args.push(&url);
    let config = format!("header = \"Authorization: Bearer {token}\"\n");
    let out = crate::secrets::exec("curl", &args, Some(&config), Duration::from_secs(30)).ok_or("Could not reach GitHub (curl is missing or timed out)")?;
    let (body, code) = out.stdout.rsplit_once('\n').ok_or("GitHub sent an empty answer")?;
    let code: u16 = code.trim().parse().unwrap_or(0);
    if code == 0 {
        return Err("Could not reach GitHub · check the connection".into());
    }
    let value = if body.trim().is_empty() { Value::Null } else { serde_json::from_str(body).unwrap_or(Value::Null) };
    Ok((code, value))
}

fn api_text(path: &str, token: &str, max: usize) -> Result<(u16, String), String> {
    let url = format!("{}{}", api_base(), path);
    let args = [
        "-sS", "-L", "--max-redirs", "5", "--max-time", "60",
        "-H", "Accept: application/vnd.github+json",
        "-H", "X-GitHub-Api-Version: 2022-11-28",
        "-H", "User-Agent: Cooper-Studio",
        "-K", "-",
        "-w", "\n%{http_code}",
        url.as_str(),
    ];
    let config = format!("header = \"Authorization: Bearer {token}\"\n");
    let out = crate::secrets::exec("curl", &args, Some(&config), Duration::from_secs(70)).ok_or("Could not reach GitHub (curl is missing or timed out)")?;
    let (body, code) = out.stdout.rsplit_once('\n').ok_or("GitHub sent an empty answer")?;
    let code: u16 = code.trim().parse().unwrap_or(0);
    if code == 0 {
        return Err("Could not reach GitHub · check the connection".into());
    }
    let mut start = body.len().saturating_sub(max);
    while start < body.len() && !body.is_char_boundary(start) {
        start += 1;
    }
    Ok((code, body[start..].to_string()))
}

fn valid_branch(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 200
        && !name.starts_with(['-', '/', '.'])
        && !name.ends_with(['/', '.'])
        && !name.contains("..")
        && !name.contains("//")
        && !name.ends_with(".lock")
        && name.chars().all(|c| c.is_ascii_alphanumeric() || "-_./".contains(c))
}

fn valid_sha(sha: &str) -> bool {
    (7..=64).contains(&sha.len()) && sha.chars().all(|c| c.is_ascii_hexdigit())
}

fn num_of(payload: &Option<Value>, key: &str) -> Result<u64, String> {
    payload.as_ref().and_then(|p| p.get(key)).and_then(Value::as_u64).filter(|n| *n > 0).ok_or_else(|| format!("Missing {key}"))
}

fn str_of<'a>(payload: &'a Option<Value>, key: &str) -> Result<&'a str, String> {
    payload.as_ref().and_then(|p| p.get(key)).and_then(Value::as_str).ok_or_else(|| format!("Missing {key}"))
}

fn failure(code: u16, body: &Value) -> String {
    let message = body.get("message").and_then(Value::as_str).unwrap_or("");
    let detail = body
        .get("errors")
        .and_then(Value::as_array)
        .map(|list| {
            list.iter()
                .filter_map(|e| {
                    e.as_str().map(str::to_string).or_else(|| e.get("message").and_then(Value::as_str).map(str::to_string)).or_else(|| {
                        let field = e.get("field").and_then(Value::as_str).unwrap_or("");
                        let code = e.get("code").and_then(Value::as_str).unwrap_or("");
                        (!code.is_empty()).then(|| format!("{field} {}", code.replace('_', " ")).trim().to_string())
                    })
                })
                .collect::<Vec<_>>()
                .join("; ")
        })
        .unwrap_or_default();
    let detail = detail.as_str();
    match code {
        401 => "GitHub did not accept the token · it may be wrong, expired or revoked".into(),
        403 if message.contains("rate limit") => "GitHub rate limit reached · try again in a few minutes".into(),
        403 | 404 => format!("GitHub refused this · the token needs the \"repo\" permission ({message})"),
        422 if !detail.is_empty() => format!("GitHub: {detail}"),
        _ if !message.is_empty() => format!("GitHub: {message}"),
        _ => format!("GitHub answered with error {code}"),
    }
}

#[derive(Serialize, Deserialize, Clone, Default)]
pub struct Profile {
    login: String,
    name: String,
    store: String,
}

#[derive(Serialize)]
pub struct Status {
    signed_in: bool,
    login: String,
    name: String,
    store: String,
}

fn read_profile() -> Option<Profile> {
    serde_json::from_str(&std::fs::read_to_string(data("github.json")?).ok()?).ok()
}

fn status() -> Status {
    let p = read_profile().unwrap_or_default();
    Status { signed_in: token().is_some() && !p.login.is_empty(), login: p.login, name: p.name, store: p.store }
}

fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T, String> + Send + 'static) -> impl std::future::Future<Output = Result<T, String>> {
    async move { tauri::async_runtime::spawn_blocking(f).await.map_err(|e| e.to_string())? }
}

#[tauri::command]
pub async fn github_status() -> Result<Status, String> {
    blocking(|| Ok(status())).await
}

#[tauri::command]
pub async fn github_sign_in(token: String) -> Result<Status, String> {
    blocking(move || {
        let token = token.trim().to_string();
        if !valid_token(&token) {
            return Err("That does not look like a GitHub token (it should start with ghp_ or github_pat_)".into());
        }
        let (code, user) = api("GET", "/user", None, &token)?;
        if code != 200 {
            return Err(failure(code, &user));
        }
        let login = user.get("login").and_then(Value::as_str).unwrap_or("").to_string();
        if login.is_empty() {
            return Err("GitHub did not say who this token belongs to".into());
        }
        let name = user.get("name").and_then(Value::as_str).unwrap_or("").to_string();
        let store = crate::secrets::set("github", "Cooper Studio · GitHub", &token).ok_or("Could not store the token")?;
        let profile = Profile { login, name, store: store.into() };
        if let Some(path) = data("github.json") {
            let _ = std::fs::write(path, serde_json::to_string(&profile).unwrap_or_default());
        }
        remember(Some(token));
        Ok(status())
    })
    .await
}

#[tauri::command]
pub async fn github_sign_out() -> Result<Status, String> {
    blocking(|| {
        crate::secrets::clear("github");
        if let Some(path) = data("github.json") {
            let _ = std::fs::remove_file(path);
        }
        remember(None);
        Ok(status())
    })
    .await
}

#[derive(Serialize)]
pub struct Repo {
    full_name: String,
    clone_url: String,
    html_url: String,
    private: bool,
    description: String,
}

fn repo_of(v: &Value) -> Repo {
    let s = |k: &str| v.get(k).and_then(Value::as_str).unwrap_or("").to_string();
    Repo {
        full_name: s("full_name"),
        clone_url: s("clone_url"),
        html_url: s("html_url"),
        private: v.get("private").and_then(Value::as_bool).unwrap_or(false),
        description: s("description"),
    }
}

fn need_token() -> Result<String, String> {
    token().ok_or_else(|| "Sign in to GitHub first".to_string())
}

#[tauri::command]
pub async fn github_repos() -> Result<Vec<Repo>, String> {
    blocking(|| {
        let token = need_token()?;
        let mut all = Vec::new();
        for page in 1..=5 {
            let (code, body) = api("GET", &format!("/user/repos?per_page=100&sort=updated&page={page}"), None, &token)?;
            if code != 200 {
                return Err(failure(code, &body));
            }
            let list = body.as_array().cloned().unwrap_or_default();
            let done = list.len() < 100;
            all.extend(list.iter().map(repo_of));
            if done {
                break;
            }
        }
        Ok(all)
    })
    .await
}

#[tauri::command]
pub async fn github_create_repo(name: String, private: bool, description: Option<String>) -> Result<Repo, String> {
    blocking(move || {
        let token = need_token()?;
        let name = name.trim().to_string();
        if name.is_empty() || !name.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c)) {
            return Err("Repository names can use letters, digits, - _ and . only".into());
        }
        let body = json!({ "name": name, "private": private, "description": description.unwrap_or_default(), "auto_init": false });
        let (code, repo) = api("POST", "/user/repos", Some(body), &token)?;
        if code != 201 {
            return Err(failure(code, &repo));
        }
        Ok(repo_of(&repo))
    })
    .await
}

const SYNC_NAME: &str = "Cooper Studio settings";
const SYNC_FILE: &str = "cooper-settings.json";

#[derive(serde::Serialize)]
pub struct SyncInfo {
    id: String,
    url: String,
    updated: String,
    content: Option<String>,
}

fn sync_failure(code: u16, body: &Value) -> String {
    if code == 404 || code == 403 {
        return "GitHub refused the settings gist · the token needs the \"gist\" permission; sign in again with a token that has it".into();
    }
    failure(code, body)
}

fn find_sync_gist(token: &str) -> Result<Option<Value>, String> {
    for page in 1..=10 {
        let (code, body) = api("GET", &format!("/gists?per_page=100&page={page}"), None, token)?;
        if code != 200 {
            return Err(sync_failure(code, &body));
        }
        let list = body.as_array().cloned().unwrap_or_default();
        if let Some(g) = list.iter().find(|g| g["description"].as_str() == Some(SYNC_NAME) && g["files"].get(SYNC_FILE).is_some()) {
            return Ok(Some(g.clone()));
        }
        if list.len() < 100 {
            break;
        }
    }
    Ok(None)
}

fn info_of(g: &Value, content: Option<String>) -> SyncInfo {
    SyncInfo { id: g["id"].as_str().unwrap_or_default().into(), url: g["html_url"].as_str().unwrap_or_default().into(), updated: g["updated_at"].as_str().unwrap_or_default().into(), content }
}

#[tauri::command]
pub async fn github_sync_push(content: String) -> Result<SyncInfo, String> {
    blocking(move || {
        let token = need_token()?;
        if content.len() > 900_000 {
            return Err("The settings are larger than 900 KB; remove large extensions and try again".into());
        }
        let files = json!({ SYNC_FILE: { "content": content } });
        let (code, body) = match find_sync_gist(&token)? {
            Some(g) => api("PATCH", &format!("/gists/{}", g["id"].as_str().unwrap_or_default()), Some(json!({ "files": files })), &token)?,
            None => api("POST", "/gists", Some(json!({ "description": SYNC_NAME, "public": false, "files": files })), &token)?,
        };
        if code != 200 && code != 201 {
            return Err(sync_failure(code, &body));
        }
        Ok(info_of(&body, None))
    })
    .await
}

#[tauri::command]
pub async fn github_sync_pull() -> Result<Option<SyncInfo>, String> {
    blocking(|| {
        let token = need_token()?;
        let Some(g) = find_sync_gist(&token)? else { return Ok(None) };
        let (code, full) = api("GET", &format!("/gists/{}", g["id"].as_str().unwrap_or_default()), None, &token)?;
        if code != 200 {
            return Err(sync_failure(code, &full));
        }
        let file = &full["files"][SYNC_FILE];
        let content = file["content"].as_str().unwrap_or_default().to_string();
        if file["truncated"].as_bool() == Some(true) {
            return Err("The settings gist is too large to read".into());
        }
        Ok(Some(info_of(&full, Some(content))))
    })
    .await
}

fn browse(url: &str) -> Result<(), String> {
    let safe = url.starts_with("https://github.com/") && url.chars().all(|c| c.is_ascii_alphanumeric() || "-_./:?=&%+,".contains(c));
    if !safe {
        return Err("Only github.com pages can be opened from here".into());
    }
    #[cfg(target_os = "windows")]
    let mut cmd = Command::new("explorer");
    #[cfg(target_os = "macos")]
    let mut cmd = Command::new("open");
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    let mut cmd = Command::new("xdg-open");
    let mut child = cmd.arg(url).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn().map_err(|e| e.to_string())?;
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}

fn pr_call(action: &str, repo: &str, number: u64, payload: Option<Value>) -> Result<Value, String> {
    if !crate::tools::valid_repo(repo) {
        return Err(format!("\"{repo}\" is not a GitHub repository name (owner/name)"));
    }
    let token = token().ok_or("Sign in to GitHub first (Source control → GitHub)")?;
    let ok = |code: u16, body: Value| if (200..300).contains(&code) { Ok(body) } else { Err(failure(code, &body)) };
    match action {
        "list" => {
            let (code, body) = api("GET", &format!("/repos/{repo}/pulls?state=open&per_page=50"), None, &token)?;
            ok(code, body)
        }
        "get" => {
            let (code, pr) = api("GET", &format!("/repos/{repo}/pulls/{number}"), None, &token)?;
            let pr = ok(code, pr)?;
            let mut files = Vec::new();
            for page in 1..=3 {
                let (code, list) = api("GET", &format!("/repos/{repo}/pulls/{number}/files?per_page=100&page={page}"), None, &token)?;
                let list = ok(code, list)?;
                let n = list.as_array().map(|a| a.len()).unwrap_or(0);
                files.extend(list.as_array().cloned().unwrap_or_default());
                if n < 100 {
                    break;
                }
            }
            Ok(json!({ "pull": pr, "files": files }))
        }
        "pull" => {
            let (code, pr) = api("GET", &format!("/repos/{repo}/pulls/{number}"), None, &token)?;
            ok(code, pr)
        }
        "info" => {
            let (code, body) = api("GET", &format!("/repos/{repo}"), None, &token)?;
            ok(code, body)
        }
        "create" => {
            let body = payload.ok_or("The pull request is empty")?;
            let (code, res) = api("POST", &format!("/repos/{repo}/pulls"), Some(body), &token)?;
            ok(code, res)
        }
        "review" => {
            let body = payload.ok_or("The review is empty")?;
            let (code, res) = api("POST", &format!("/repos/{repo}/pulls/{number}/reviews"), Some(body), &token)?;
            ok(code, res)
        }
        "find" => {
            let owner = str_of(&payload, "owner")?;
            let branch = str_of(&payload, "branch")?;
            if !valid_branch(branch) || !owner.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c)) {
                return Err("That branch name cannot be looked up on GitHub".into());
            }
            let (code, body) = api("GET", &format!("/repos/{repo}/pulls?state=all&head={owner}:{branch}&per_page=10"), None, &token)?;
            ok(code, body)
        }
        "checks" => {
            let sha = str_of(&payload, "sha")?;
            if !valid_sha(sha) {
                return Err("That is not a commit id".into());
            }
            let (code, runs) = api("GET", &format!("/repos/{repo}/commits/{sha}/check-runs?per_page=100"), None, &token)?;
            let runs = ok(code, runs)?;
            let (code, status) = api("GET", &format!("/repos/{repo}/commits/{sha}/status"), None, &token)?;
            let status = if (200..300).contains(&code) { status } else { Value::Null };
            Ok(json!({ "check_runs": runs.get("check_runs").cloned().unwrap_or(json!([])), "statuses": status.get("statuses").cloned().unwrap_or(json!([])) }))
        }
        "job_log" => {
            let id = num_of(&payload, "id")?;
            let (code, text) = api_text(&format!("/repos/{repo}/actions/jobs/{id}/logs"), &token, 60_000)?;
            if !(200..300).contains(&code) {
                let body = serde_json::from_str(&text).unwrap_or(Value::Null);
                return Err(failure(code, &body));
            }
            Ok(json!({ "text": text }))
        }
        "rerun" => {
            let run = num_of(&payload, "run_id")?;
            let (code, res) = api("POST", &format!("/repos/{repo}/actions/runs/{run}/rerun-failed-jobs"), Some(json!({})), &token)?;
            ok(code, res)
        }
        "comments" => {
            let (code, inline) = api("GET", &format!("/repos/{repo}/pulls/{number}/comments?per_page=100"), None, &token)?;
            let inline = ok(code, inline)?;
            let (code, talk) = api("GET", &format!("/repos/{repo}/issues/{number}/comments?per_page=100"), None, &token)?;
            let talk = ok(code, talk)?;
            let (code, reviews) = api("GET", &format!("/repos/{repo}/pulls/{number}/reviews?per_page=100"), None, &token)?;
            let reviews = ok(code, reviews)?;
            Ok(json!({ "review_comments": inline, "comments": talk, "reviews": reviews }))
        }
        "reply" => {
            let id = num_of(&payload, "id")?;
            let body = str_of(&payload, "body")?;
            let (code, res) = api("POST", &format!("/repos/{repo}/pulls/{number}/comments/{id}/replies"), Some(json!({ "body": body })), &token)?;
            ok(code, res)
        }
        "comment" => {
            let body = str_of(&payload, "body")?;
            let (code, res) = api("POST", &format!("/repos/{repo}/issues/{number}/comments"), Some(json!({ "body": body })), &token)?;
            ok(code, res)
        }
        "update_branch" => {
            let (code, res) = api("PUT", &format!("/repos/{repo}/pulls/{number}/update-branch"), Some(json!({})), &token)?;
            ok(code, res)
        }
        "merge" => {
            let method = str_of(&payload, "merge_method")?;
            if !["merge", "squash", "rebase"].contains(&method) {
                return Err("Unknown merge method".into());
            }
            let mut body = json!({ "merge_method": method });
            if let Ok(sha) = str_of(&payload, "sha") {
                if valid_sha(sha) {
                    body["sha"] = json!(sha);
                }
            }
            let (code, res) = api("PUT", &format!("/repos/{repo}/pulls/{number}/merge"), Some(body), &token)?;
            ok(code, res)
        }
        "delete_branch" => {
            let branch = str_of(&payload, "branch")?;
            if !valid_branch(branch) {
                return Err("That branch name cannot be deleted from here".into());
            }
            let (code, res) = api("DELETE", &format!("/repos/{repo}/git/refs/heads/{branch}"), None, &token)?;
            ok(code, res)
        }
        "graphql" => {
            let body = payload.ok_or("The query is empty")?;
            let (code, res) = api("POST", "/graphql", Some(body), &token)?;
            let res = ok(code, res)?;
            if let Some(err) = res.get("errors").and_then(Value::as_array).and_then(|e| e.first()) {
                return Err(format!("GitHub: {}", err.get("message").and_then(Value::as_str).unwrap_or("the query failed")));
            }
            Ok(res.get("data").cloned().unwrap_or(Value::Null))
        }
        _ => Err("Unknown pull request action".into()),
    }
}

#[tauri::command]
pub async fn github_pr(action: String, repo: String, number: Option<u64>, payload: Option<Value>) -> Result<Value, String> {
    blocking(move || pr_call(&action, &repo, number.unwrap_or(0), payload)).await
}

#[tauri::command]
pub fn github_open(url: String) -> Result<(), String> {
    browse(&url)
}

#[tauri::command]
pub fn github_open_token_page() -> Result<(), String> {
    browse("https://github.com/settings/tokens/new?scopes=repo,workflow,gist&description=Cooper+Studio")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn token_shape_is_checked() {
        assert!(valid_token("ghp_abcDEF123"));
        assert!(valid_token("github_pat_11AA_bb"));
        assert!(!valid_token("ghp_abc\"\nurl = x"));
        assert!(!valid_token(""));
    }

    #[test]
    fn helper_is_added_only_for_network_commands_and_answers_git() {
        remember(Some("ghp_test123".into()));
        let s = |v: &[&str]| v.iter().map(|x| x.to_string()).collect::<Vec<_>>();
        assert!(credential_args(&s(&["status", "--porcelain"])).is_none());
        let (config, token) = credential_args(&s(&["push", "-u", "origin", "HEAD"])).unwrap();
        assert_eq!(token, "ghp_test123");
        let mut args: Vec<String> = config.clone();
        args.extend(s(&["credential", "fill"]));
        let mut child = Command::new("git")
            .args(&args)
            .env("COOPER_GITHUB_TOKEN", &token)
            .env("GIT_TERMINAL_PROMPT", "0")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        child.stdin.take().unwrap().write_all(b"protocol=https\nhost=github.com\n\n").unwrap();
        let out = child.wait_with_output().unwrap();
        let text = String::from_utf8_lossy(&out.stdout);
        assert!(text.contains("username=x-access-token"), "{text}");
        assert!(text.contains("password=ghp_test123"), "{text}");
        remember(None);
    }
}
