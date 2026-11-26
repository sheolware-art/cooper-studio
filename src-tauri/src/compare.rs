use serde::Serialize;
use std::collections::BTreeMap;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};

const SKIP: [&str; 9] = ["node_modules", ".git", "target", "dist", "build", ".next", "__pycache__", ".venv", ".gradle"];
const MAX_FILES: usize = 20000;

#[derive(Serialize)]
pub struct Entry {
    rel: String,
    left: Option<u64>,
    right: Option<u64>,
}

#[derive(Serialize)]
pub struct Comparison {
    only_left: Vec<Entry>,
    only_right: Vec<Entry>,
    changed: Vec<Entry>,
    same: usize,
    skipped: Vec<String>,
    truncated: bool,
}

fn walk(root: &Path, dir: &Path, out: &mut BTreeMap<String, u64>, skipped: &mut Vec<String>) -> bool {
    let Ok(read) = fs::read_dir(dir) else { return true };
    for entry in read.flatten() {
        if out.len() >= MAX_FILES {
            return false;
        }
        let path = entry.path();
        let Ok(meta) = fs::symlink_metadata(&path) else { continue };
        if meta.file_type().is_symlink() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        let rel = path.strip_prefix(root).map(|p| p.to_string_lossy().replace('\\', "/")).unwrap_or_default();
        if meta.is_dir() {
            if SKIP.contains(&name.as_str()) {
                if !skipped.contains(&name) {
                    skipped.push(name);
                }
                continue;
            }
            if !walk(root, &path, out, skipped) {
                return false;
            }
        } else if meta.is_file() {
            out.insert(rel, meta.len());
        }
    }
    true
}

fn same_content(a: &Path, b: &Path) -> bool {
    let (Ok(mut fa), Ok(mut fb)) = (fs::File::open(a), fs::File::open(b)) else { return false };
    let mut ba = [0u8; 64 * 1024];
    let mut bb = [0u8; 64 * 1024];
    loop {
        let na = fa.read(&mut ba).unwrap_or(0);
        let nb = fb.read(&mut bb).unwrap_or(0);
        if na != nb || ba[..na] != bb[..nb] {
            return false;
        }
        if na == 0 {
            return true;
        }
    }
}

#[tauri::command]
pub async fn compare_folders(left: String, right: String) -> Result<Comparison, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (l, r) = (PathBuf::from(&left), PathBuf::from(&right));
        if !l.is_dir() || !r.is_dir() {
            return Err("Pick two folders to compare".into());
        }
        let mut skipped = Vec::new();
        let (mut a, mut b) = (BTreeMap::new(), BTreeMap::new());
        let full_a = walk(&l, &l, &mut a, &mut skipped);
        let full_b = walk(&r, &r, &mut b, &mut skipped);
        let mut out = Comparison { only_left: vec![], only_right: vec![], changed: vec![], same: 0, skipped, truncated: !full_a || !full_b };
        for (rel, size) in &a {
            match b.get(rel) {
                None => out.only_left.push(Entry { rel: rel.clone(), left: Some(*size), right: None }),
                Some(other) => {
                    if size == other && same_content(&l.join(rel), &r.join(rel)) {
                        out.same += 1;
                    } else {
                        out.changed.push(Entry { rel: rel.clone(), left: Some(*size), right: Some(*other) });
                    }
                }
            }
        }
        for (rel, size) in &b {
            if !a.contains_key(rel) {
                out.only_right.push(Entry { rel: rel.clone(), left: None, right: Some(*size) });
            }
        }
        Ok(out)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compares_two_folders() {
        let base = std::env::temp_dir().join(format!("cooper-compare-{}", std::process::id()));
        let (l, r) = (base.join("l"), base.join("r"));
        for d in [&l, &r] {
            fs::create_dir_all(d.join("src")).unwrap();
            fs::create_dir_all(d.join("node_modules/x")).unwrap();
        }
        fs::write(l.join("same.txt"), "a").unwrap();
        fs::write(r.join("same.txt"), "a").unwrap();
        fs::write(l.join("src/diff.txt"), "one").unwrap();
        fs::write(r.join("src/diff.txt"), "two").unwrap();
        fs::write(l.join("left.txt"), "l").unwrap();
        fs::write(r.join("right.txt"), "r").unwrap();
        fs::write(l.join("node_modules/x/i.js"), "1").unwrap();
        let c = tauri::async_runtime::block_on(compare_folders(l.to_string_lossy().into(), r.to_string_lossy().into())).unwrap();
        assert_eq!(c.same, 1);
        assert_eq!(c.changed.iter().map(|e| e.rel.as_str()).collect::<Vec<_>>(), vec!["src/diff.txt"]);
        assert_eq!(c.only_left.iter().map(|e| e.rel.as_str()).collect::<Vec<_>>(), vec!["left.txt"]);
        assert_eq!(c.only_right.iter().map(|e| e.rel.as_str()).collect::<Vec<_>>(), vec!["right.txt"]);
        assert_eq!(c.skipped, vec!["node_modules".to_string()]);
        let _ = fs::remove_dir_all(&base);
    }
}
