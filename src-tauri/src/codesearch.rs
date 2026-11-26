use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::sync::Mutex;
use std::time::UNIX_EPOCH;

const MAX_FILES: usize = 8000;
const MAX_BYTES: u64 = 400_000;

struct Entry {
    stamp: (u64, u128),
    len: u32,
    tf: HashMap<String, u32>,
    path: HashSet<String>,
}

static CACHE: Mutex<Option<HashMap<String, Entry>>> = Mutex::new(None);

fn stem(w: &str) -> String {
    for suffix in ["ing", "ed", "es", "s"] {
        if w.len() > suffix.len() + 3 && w.ends_with(suffix) {
            return w[..w.len() - suffix.len()].to_string();
        }
    }
    w.to_string()
}

fn words(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    for raw in text.split(|c: char| !(c.is_alphanumeric() || c == '_')) {
        if raw.is_empty() || raw.len() > 60 {
            continue;
        }
        let mut parts = Vec::new();
        let mut cur = String::new();
        let chars: Vec<char> = raw.chars().collect();
        for (i, &c) in chars.iter().enumerate() {
            if c == '_' {
                if !cur.is_empty() {
                    parts.push(std::mem::take(&mut cur));
                }
                continue;
            }
            let split = c.is_uppercase() && i > 0 && (chars[i - 1].is_lowercase() || chars.get(i + 1).map_or(false, |n| n.is_lowercase()) && chars[i - 1].is_uppercase());
            if split && !cur.is_empty() {
                parts.push(std::mem::take(&mut cur));
            }
            cur.push(c);
        }
        if !cur.is_empty() {
            parts.push(cur);
        }
        let whole = raw.to_lowercase().replace('_', "");
        if parts.len() > 1 && whole.chars().count() >= 2 {
            out.push(stem(&whole));
        }
        for p in parts {
            let p = p.to_lowercase();
            if p.chars().count() >= 2 && !p.chars().all(|c| c.is_ascii_digit()) {
                out.push(stem(&p));
            }
        }
    }
    out
}

fn stamp(meta: &fs::Metadata) -> (u64, u128) {
    let m = meta.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_millis()).unwrap_or(0);
    (meta.len(), m)
}

fn load(path: &str, meta: &fs::Metadata) -> Option<Entry> {
    if meta.len() > MAX_BYTES {
        return None;
    }
    let bytes = fs::read(path).ok()?;
    if bytes.iter().take(4096).any(|b| *b == 0) {
        return None;
    }
    let text = String::from_utf8_lossy(&bytes);
    let list = words(&text);
    let mut tf = HashMap::new();
    for w in &list {
        *tf.entry(w.clone()).or_insert(0) += 1;
    }
    let path_words = words(&path.replace(['/', '\\', '.', '-'], " ")).into_iter().collect();
    Some(Entry { stamp: stamp(meta), len: list.len().max(1) as u32, tf, path: path_words })
}

#[derive(Serialize)]
pub struct Hit {
    path: String,
    score: f64,
    lines: Vec<(u32, String)>,
    symbols: Vec<(u32, String)>,
}

fn is_symbol(line: &str) -> bool {
    let t = line.trim_start();
    let starts = [
        "fn ", "pub fn ", "pub(crate) fn ", "async fn ", "pub async fn ", "function ", "async function ", "export function ", "export async function ", "export default function",
        "class ", "export class ", "export default class", "def ", "async def ", "struct ", "pub struct ", "enum ", "pub enum ", "interface ", "export interface ", "type ", "export type ",
        "impl ", "trait ", "pub trait ", "func ", "module ", "public class ", "public static ", "private ", "protected ",
    ];
    starts.iter().any(|s| t.starts_with(s)) || ((t.starts_with("const ") || t.starts_with("export const ") || t.starts_with("let ")) && (t.contains("=>") || t.contains("function")))
}

fn clip(line: &str) -> String {
    let t = line.trim();
    if t.chars().count() > 200 {
        t.chars().take(200).collect::<String>() + "…"
    } else {
        t.to_string()
    }
}

fn details(path: &str, terms: &HashSet<String>) -> (Vec<(u32, String)>, Vec<(u32, String)>) {
    let text = fs::read_to_string(path).unwrap_or_default();
    let mut scored = Vec::new();
    let mut symbols = Vec::new();
    for (i, line) in text.lines().enumerate() {
        let found: HashSet<String> = words(line).into_iter().filter(|w| terms.contains(w)).collect();
        if is_symbol(line) {
            symbols.push((found.len(), i as u32 + 1, clip(line)));
        }
        if !found.is_empty() && !line.trim().is_empty() {
            scored.push((found.len(), i as u32 + 1, clip(line)));
        }
    }
    scored.sort_by(|a, b| b.0.cmp(&a.0).then(a.1.cmp(&b.1)));
    let mut lines: Vec<(u32, String)> = scored.into_iter().take(4).map(|(_, n, l)| (n, l)).collect();
    lines.sort_by_key(|l| l.0);
    symbols.sort_by(|a, b| b.0.cmp(&a.0).then(a.1.cmp(&b.1)));
    let mut syms: Vec<(u32, String)> = symbols.into_iter().take(6).map(|(_, n, l)| (n, l)).collect();
    syms.sort_by_key(|l| l.0);
    (lines, syms)
}

fn find(files: Vec<String>, query: &str, limit: usize) -> Vec<Hit> {
    let terms: Vec<String> = {
        let mut seen = HashSet::new();
        words(query).into_iter().filter(|w| w.len() >= 2 && seen.insert(w.clone())).collect()
    };
    if terms.is_empty() {
        return vec![];
    }
    let mut guard = CACHE.lock().unwrap();
    let cache = guard.get_or_insert_with(HashMap::new);
    let wanted: HashSet<&String> = files.iter().take(MAX_FILES).collect();
    cache.retain(|k, _| wanted.contains(k));
    for path in files.iter().take(MAX_FILES) {
        let Ok(meta) = fs::metadata(path) else {
            cache.remove(path);
            continue;
        };
        if cache.get(path).map_or(true, |e| e.stamp != stamp(&meta)) {
            match load(path, &meta) {
                Some(e) => {
                    cache.insert(path.clone(), e);
                }
                None => {
                    cache.remove(path);
                }
            }
        }
    }
    let n = cache.len().max(1) as f64;
    let avg = cache.values().map(|e| e.len as f64).sum::<f64>() / n;
    let idf: HashMap<&String, f64> = terms
        .iter()
        .map(|t| {
            let df = cache.values().filter(|e| e.tf.contains_key(t) || e.path.contains(t)).count() as f64;
            (t, ((n - df + 0.5) / (df + 0.5) + 1.0).ln())
        })
        .collect();
    let (k1, b) = (1.2, 0.75);
    let mut scored: Vec<(f64, &String)> = cache
        .iter()
        .filter_map(|(path, e)| {
            let mut score = 0.0;
            let mut matched = 0;
            for t in &terms {
                let w = idf[t];
                if let Some(&f) = e.tf.get(t) {
                    let f = f as f64;
                    score += w * f * (k1 + 1.0) / (f + k1 * (1.0 - b + b * e.len as f64 / avg));
                    matched += 1;
                }
                if e.path.contains(t) {
                    score += w * 2.0;
                    matched += 1;
                }
            }
            (score > 0.0).then(|| (score * (1.0 + 0.3 * (matched as f64 - 1.0).max(0.0)), path))
        })
        .collect();
    scored.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
    let top: Vec<(f64, String)> = scored.into_iter().take(limit.clamp(1, 30)).map(|(s, p)| (s, p.clone())).collect();
    drop(guard);
    let set: HashSet<String> = terms.into_iter().collect();
    top.into_iter()
        .map(|(score, path)| {
            let (lines, symbols) = details(&path, &set);
            Hit { path, score: (score * 100.0).round() / 100.0, lines, symbols }
        })
        .collect()
}

#[tauri::command]
pub async fn ai_find(files: Vec<String>, query: String, limit: Option<usize>) -> Result<Vec<Hit>, String> {
    tauri::async_runtime::spawn_blocking(move || find(files, &query, limit.unwrap_or(10))).await.map_err(|e| e.to_string())
}
