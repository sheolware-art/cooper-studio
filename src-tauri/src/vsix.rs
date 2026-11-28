use serde::Serialize;
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, HashMap};
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

const MAX_VSIX: u64 = 1024 * 1024 * 1024;
const MAX_PART: u64 = 4 * 1024 * 1024;
pub(crate) const MAX_FILES: usize = 500;
pub(crate) const MAX_TOTAL: u64 = 64 * 1024 * 1024;
const NOT_VSIX: &str = "This file is not a VS Code extension (.vsix): it is not a ZIP file";

struct Entry {
    method: u16,
    packed: u64,
    size: u64,
    offset: u64,
}

struct Zip {
    file: File,
    entries: HashMap<String, Entry>,
}

fn u16_at(b: &[u8], at: usize) -> u16 {
    b.get(at..at + 2).map(|s| u16::from_le_bytes([s[0], s[1]])).unwrap_or(0)
}

fn u32_at(b: &[u8], at: usize) -> u32 {
    b.get(at..at + 4).map(|s| u32::from_le_bytes([s[0], s[1], s[2], s[3]])).unwrap_or(0)
}

fn unescape(name: &str) -> String {
    if !name.contains('%') {
        return name.to_string();
    }
    let b = name.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Some(v) = std::str::from_utf8(&b[i + 1..i + 3]).ok().and_then(|h| u8::from_str_radix(h, 16).ok()) {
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

impl Zip {
    fn open(path: &Path) -> Result<Zip, String> {
        let mut file = File::open(path).map_err(|e| format!("Could not open {}: {e}", path.display()))?;
        let len = file.metadata().map_err(|e| e.to_string())?.len();
        if len > MAX_VSIX {
            return Err("The .vsix file is larger than 1 GB".into());
        }
        if len < 22 {
            return Err(NOT_VSIX.into());
        }
        let tail_len = len.min(22 + 65535);
        let mut tail = vec![0u8; tail_len as usize];
        file.seek(SeekFrom::Start(len - tail_len)).map_err(|e| e.to_string())?;
        file.read_exact(&mut tail).map_err(|e| e.to_string())?;
        let eocd = (0..=tail.len() - 22).rev().find(|&i| u32_at(&tail, i) == 0x0605_4b50).ok_or(NOT_VSIX)?;
        let count = u16_at(&tail, eocd + 10) as usize;
        let dir_size = u32_at(&tail, eocd + 12) as u64;
        let dir_start = u32_at(&tail, eocd + 16) as u64;
        if dir_start == 0xFFFF_FFFF || count == 0xFFFF {
            return Err("The .vsix file uses ZIP64, which Cooper cannot read".into());
        }
        if dir_start + dir_size > len {
            return Err(NOT_VSIX.into());
        }
        let mut dir = vec![0u8; dir_size as usize];
        file.seek(SeekFrom::Start(dir_start)).map_err(|e| e.to_string())?;
        file.read_exact(&mut dir).map_err(|e| e.to_string())?;
        let mut entries = HashMap::new();
        let mut p = 0usize;
        for _ in 0..count {
            if u32_at(&dir, p) != 0x0201_4b50 {
                return Err("The .vsix file is damaged (its file list is broken)".into());
            }
            let flags = u16_at(&dir, p + 8);
            let method = u16_at(&dir, p + 10);
            let packed = u32_at(&dir, p + 20) as u64;
            let size = u32_at(&dir, p + 24) as u64;
            let name_len = u16_at(&dir, p + 28) as usize;
            let extra_len = u16_at(&dir, p + 30) as usize;
            let comment_len = u16_at(&dir, p + 32) as usize;
            let offset = u32_at(&dir, p + 42) as u64;
            let name = dir.get(p + 46..p + 46 + name_len).map(|b| String::from_utf8_lossy(b).replace('\\', "/")).unwrap_or_default();
            p += 46 + name_len + extra_len + comment_len;
            if flags & 1 == 1 || name.ends_with('/') {
                continue;
            }
            let plain = unescape(&name);
            if plain != name {
                entries.insert(plain, Entry { method, packed, size, offset });
            }
            entries.insert(name, Entry { method, packed, size, offset });
        }
        Ok(Zip { file, entries })
    }

    fn has(&self, name: &str) -> bool {
        self.entries.contains_key(name)
    }

    fn read(&mut self, name: &str) -> Result<Vec<u8>, String> {
        let e = self.entries.get(name).ok_or_else(|| format!("{} is missing", shown(name)))?;
        if e.size > MAX_PART {
            return Err(format!("{} is larger than 4 MB", shown(name)));
        }
        let (method, packed, offset) = (e.method, e.packed, e.offset);
        let mut head = [0u8; 30];
        self.file.seek(SeekFrom::Start(offset)).map_err(|e| e.to_string())?;
        self.file.read_exact(&mut head).map_err(|e| e.to_string())?;
        if u32_at(&head, 0) != 0x0403_4b50 {
            return Err("The .vsix file is damaged".into());
        }
        let skip = u16_at(&head, 26) as u64 + u16_at(&head, 28) as u64;
        self.file.seek(SeekFrom::Start(offset + 30 + skip)).map_err(|e| e.to_string())?;
        let raw = (&self.file).take(packed);
        let mut out = Vec::new();
        match method {
            0 => raw.take(MAX_PART + 1).read_to_end(&mut out),
            8 => flate2::read::DeflateDecoder::new(raw).take(MAX_PART + 1).read_to_end(&mut out),
            _ => return Err(format!("{} is packed in a way Cooper cannot read", shown(name))),
        }
        .map_err(|e| format!("{} is damaged: {e}", shown(name)))?;
        if out.len() as u64 > MAX_PART {
            return Err(format!("{} is larger than 4 MB", shown(name)));
        }
        Ok(out)
    }

    fn text(&mut self, name: &str) -> Result<String, String> {
        let b = self.read(name)?;
        Ok(String::from_utf8_lossy(&b).trim_start_matches('\u{feff}').to_string())
    }
}

fn shown(name: &str) -> &str {
    name.strip_prefix("extension/").unwrap_or(name)
}

fn resolve(base: &str, rel: &str) -> Option<String> {
    let rel = rel.replace('\\', "/");
    let mut parts: Vec<&str> = if rel.starts_with('/') { vec![] } else { base.split('/').filter(|p| !p.is_empty()).collect() };
    for p in rel.split('/') {
        match p {
            "" | "." => {}
            ".." => {
                parts.pop()?;
            }
            _ => parts.push(p),
        }
    }
    let out = parts.join("/");
    (out.starts_with("extension/") && out.len() > "extension/".len()).then_some(out)
}

fn folder_of(name: &str) -> &str {
    name.rfind('/').map(|i| &name[..i]).unwrap_or("")
}

pub(crate) fn jsonc(text: &str) -> Result<Value, String> {
    if let Ok(v) = serde_json::from_str(text) {
        return Ok(v);
    }
    let c: Vec<char> = text.chars().collect();
    let mut out = String::with_capacity(text.len());
    let mut i = 0;
    while i < c.len() {
        match c[i] {
            '"' => {
                out.push('"');
                i += 1;
                while i < c.len() {
                    out.push(c[i]);
                    if c[i] == '\\' && i + 1 < c.len() {
                        out.push(c[i + 1]);
                        i += 2;
                        continue;
                    }
                    i += 1;
                    if c[i - 1] == '"' {
                        break;
                    }
                }
            }
            '/' if c.get(i + 1) == Some(&'/') => {
                while i < c.len() && c[i] != '\n' {
                    i += 1;
                }
            }
            '/' if c.get(i + 1) == Some(&'*') => {
                i += 2;
                while i < c.len() && !(c[i] == '*' && c.get(i + 1) == Some(&'/')) {
                    i += 1;
                }
                i += 2;
                out.push(' ');
            }
            ',' => {
                let mut j = i + 1;
                while j < c.len() && c[j].is_whitespace() {
                    j += 1;
                }
                let next_real = {
                    let mut k = j;
                    loop {
                        if c.get(k) == Some(&'/') && c.get(k + 1) == Some(&'/') {
                            while k < c.len() && c[k] != '\n' {
                                k += 1;
                            }
                        } else if c.get(k) == Some(&'/') && c.get(k + 1) == Some(&'*') {
                            k += 2;
                            while k < c.len() && !(c[k] == '*' && c.get(k + 1) == Some(&'/')) {
                                k += 1;
                            }
                            k += 2;
                        } else if c.get(k).is_some_and(|x| x.is_whitespace()) {
                            k += 1;
                        } else {
                            break;
                        }
                    }
                    c.get(k).copied()
                };
                if !matches!(next_real, Some('}') | Some(']')) {
                    out.push(',');
                }
                i += 1;
            }
            ch => {
                out.push(ch);
                i += 1;
            }
        }
    }
    serde_json::from_str(&out).map_err(|e| format!("it is not valid JSON ({e})"))
}

fn from_plist(v: plist::Value) -> Value {
    match v {
        plist::Value::Dictionary(d) => Value::Object(d.into_iter().map(|(k, v)| (k, from_plist(v))).collect()),
        plist::Value::Array(a) => Value::Array(a.into_iter().map(from_plist).collect()),
        plist::Value::String(s) => Value::String(s),
        plist::Value::Boolean(b) => Value::Bool(b),
        plist::Value::Integer(n) => n.as_signed().map(Value::from).or_else(|| n.as_unsigned().map(Value::from)).unwrap_or(Value::Null),
        plist::Value::Real(f) => serde_json::Number::from_f64(f).map(Value::Number).unwrap_or(Value::Null),
        _ => Value::Null,
    }
}

fn is_plist_name(name: &str) -> bool {
    let low = name.to_ascii_lowercase();
    [".tmlanguage", ".plist", ".tmtheme", ".tmgrammar", ".xml"].iter().any(|x| low.ends_with(x))
}

fn data(zip: &mut Zip, name: &str) -> Result<Value, String> {
    let bytes = zip.read(name)?;
    let plist_first = is_plist_name(name) || bytes.iter().find(|b| !b.is_ascii_whitespace()) == Some(&b'<');
    if plist_first {
        if let Ok(v) = plist::Value::from_reader(std::io::Cursor::new(&bytes)) {
            return Ok(from_plist(v));
        }
    }
    let text = String::from_utf8_lossy(&bytes);
    jsonc(text.trim_start_matches('\u{feff}')).map_err(|e| format!("{} could not be read: {e}", shown(name)))
}

fn out_path(name: &str) -> String {
    let rel = shown(name);
    let clean: String = rel.chars().map(|c| if c.is_ascii_alphanumeric() || "._-/".contains(c) { c } else { '-' }).collect();
    let clean = clean.split('/').filter(|p| !p.is_empty()).map(|p| if p.starts_with('.') { format!("_{p}") } else { p.to_string() }).collect::<Vec<_>>().join("/");
    let clean = if clean.to_ascii_lowercase().ends_with(".json") { clean } else { clean + ".json" };
    if clean.len() > 180 {
        format!("files/{}", &clean[clean.len() - 120..].trim_start_matches('/'))
    } else {
        clean
    }
}

fn plural(n: usize, one: &str, many: &str) -> String {
    format!("{n} {}", if n == 1 { one } else { many })
}

fn strings(v: &Value) -> Vec<String> {
    v.as_array().into_iter().flatten().filter_map(|x| x.as_str().map(str::to_string)).collect()
}

struct Converter<'a> {
    zip: &'a mut Zip,
    nls: Map<String, Value>,
    files: BTreeMap<String, String>,
    notes: Vec<String>,
    failed: Vec<String>,
}

impl Converter<'_> {
    fn nls(&self, v: &Value) -> Option<String> {
        let s = v.as_str()?;
        let key = s.strip_prefix('%').and_then(|k| k.strip_suffix('%'));
        Some(match key.and_then(|k| self.nls.get(k)) {
            Some(Value::String(t)) => t.clone(),
            Some(Value::Object(o)) => o.get("message").and_then(Value::as_str).unwrap_or(s).to_string(),
            _ => key.unwrap_or(s).to_string(),
        })
    }

    fn keep(&mut self, from: &str, value: &Value) -> String {
        let to = out_path(from);
        self.files.insert(to.clone(), serde_json::to_string_pretty(value).unwrap_or_default());
        to
    }

    fn theme(&mut self, name: &str, depth: usize) -> Result<Value, String> {
        let mut t = data(self.zip, name)?;
        if !t.is_object() {
            return Err("it is not a colour theme".into());
        }
        if name.to_ascii_lowercase().ends_with(".tmtheme") || t.get("settings").is_some_and(Value::is_array) && t.get("tokenColors").is_none() {
            t = tm_theme(t);
        }
        let dir = folder_of(name).to_string();
        if let Some(tc) = t.get("tokenColors").and_then(Value::as_str).map(str::to_string) {
            let file = resolve(&dir, &tc).ok_or_else(|| format!("{tc} is outside the extension"))?;
            let v = data(self.zip, &file)?;
            let list = if v.is_array() { v } else if v.get("tokenColors").is_some() { v["tokenColors"].clone() } else { tm_theme(v)["tokenColors"].clone() };
            t["tokenColors"] = list;
        }
        if let Some(inc) = t.get("include").and_then(Value::as_str).map(str::to_string) {
            if depth > 5 {
                return Err("its themes include each other in a loop".into());
            }
            let file = resolve(&dir, &inc).ok_or_else(|| format!("{inc} is outside the extension"))?;
            let base = self.theme(&file, depth + 1)?;
            let mut colors = base.get("colors").and_then(Value::as_object).cloned().unwrap_or_default();
            colors.extend(t.get("colors").and_then(Value::as_object).cloned().unwrap_or_default());
            let mut tokens = base.get("tokenColors").and_then(Value::as_array).cloned().unwrap_or_default();
            tokens.extend(t.get("tokenColors").and_then(Value::as_array).cloned().unwrap_or_default());
            let mut semantic = base.get("semanticTokenColors").and_then(Value::as_object).cloned().unwrap_or_default();
            semantic.extend(t.get("semanticTokenColors").and_then(Value::as_object).cloned().unwrap_or_default());
            if t.get("type").is_none() {
                if let Some(ty) = base.get("type") {
                    t["type"] = ty.clone();
                }
            }
            t["colors"] = Value::Object(colors);
            t["tokenColors"] = Value::Array(tokens);
            if !semantic.is_empty() {
                t["semanticTokenColors"] = Value::Object(semantic);
            }
            t.as_object_mut().map(|o| o.remove("include"));
        }
        Ok(t)
    }
}

fn tm_theme(t: Value) -> Value {
    let list = t.get("settings").and_then(Value::as_array).cloned().unwrap_or_default();
    let mut colors = Map::new();
    let mut tokens = Vec::new();
    for s in list {
        if s.get("scope").is_none() {
            let g = &s["settings"];
            for (from, to) in [("background", "editor.background"), ("foreground", "editor.foreground"), ("selection", "editor.selectionBackground"), ("lineHighlight", "editor.lineHighlightBackground"), ("caret", "editorCursor.foreground"), ("invisibles", "editorWhitespace.foreground")] {
                if let Some(c) = g.get(from).and_then(Value::as_str) {
                    colors.insert(to.into(), Value::String(c.into()));
                }
            }
        } else {
            tokens.push(s);
        }
    }
    let mut out = json!({ "colors": colors, "tokenColors": tokens });
    if let Some(n) = t.get("name") {
        out["name"] = n.clone();
    }
    out
}

fn other_part(key: &str, v: &Value) -> Option<String> {
    let n = v.as_array().map(Vec::len).unwrap_or(1);
    Some(match key {
        "languages" | "grammars" | "themes" | "snippets" | "iconThemes" | "breakpoints" | "semanticTokenScopes" | "semanticTokenTypes" | "semanticTokenModifiers" | "colors" => return None,
        "commands" => plural(n, "command", "commands"),
        "keybindings" => plural(n, "shortcut", "shortcuts"),
        "menus" => "menu items".into(),
        "submenus" => return None,
        "views" | "viewsContainers" | "viewsWelcome" => "side bar views".into(),
        "configuration" => "its settings".into(),
        "configurationDefaults" => "default settings for languages".into(),
        "debuggers" => plural(n, "debugger", "debuggers"),
        "productIconThemes" => plural(n, "product icon theme", "product icon themes"),
        "jsonValidation" => "JSON schemas".into(),
        "taskDefinitions" => "task types".into(),
        "problemMatchers" | "problemPatterns" => "problem matchers".into(),
        "walkthroughs" => "walkthroughs".into(),
        "customEditors" => "custom editors".into(),
        "notebooks" | "notebookRenderer" => "notebook types".into(),
        "terminal" => "terminal profiles".into(),
        "authentication" => "sign-in providers".into(),
        "resourceLabelFormatters" => return None,
        "localizations" => "translations of VS Code".into(),
        other => other.to_string(),
    })
}

const ICON_KEYS: [&str; 12] = ["file", "folder", "folderExpanded", "rootFolder", "rootFolderExpanded", "fileExtensions", "fileNames", "folderNames", "folderNamesExpanded", "rootFolderNames", "rootFolderNamesExpanded", "languageIds"];

fn icon_theme(zip: &mut Zip, file: &str) -> Result<(Value, Value), String> {
    let t = data(zip, file)?;
    let defs = t["iconDefinitions"].as_object().ok_or("it has no iconDefinitions")?.clone();
    let dir = folder_of(file).to_string();
    let mut icons = Map::new();
    let mut fonts = 0;
    for (id, d) in &defs {
        if let Some(p) = d["iconPath"].as_str() {
            let Some(f) = resolve(&dir, p) else { continue };
            let Ok(bytes) = zip.read(&f) else { continue };
            let low = f.to_ascii_lowercase();
            if low.ends_with(".svg") {
                icons.insert(id.clone(), json!({ "svg": String::from_utf8_lossy(&bytes) }));
            } else if low.ends_with(".png") {
                icons.insert(id.clone(), json!({ "png": crate::fetch::base64(&bytes) }));
            } else if low.ends_with(".jpg") || low.ends_with(".jpeg") {
                icons.insert(id.clone(), json!({ "jpg": crate::fetch::base64(&bytes) }));
            }
        } else if d["fontCharacter"].is_string() {
            fonts += 1;
        }
    }
    if icons.is_empty() {
        return Err(if fonts > 0 { "it draws its icons with a font, which Cooper cannot show yet".to_string() } else { "none of its icons could be read".to_string() });
    }
    let pick = |v: &Value| {
        let mut m = Map::new();
        for k in ICON_KEYS {
            if let Some(x) = v.get(k).filter(|x| !x.is_null()) {
                m.insert(k.to_string(), x.clone());
            }
        }
        m
    };
    let mut map = pick(&t);
    for variant in ["light", "highContrast"] {
        if t[variant].is_object() {
            map.insert(variant.to_string(), Value::Object(pick(&t[variant])));
        }
    }
    Ok((Value::Object(map), Value::Object(icons)))
}

pub(crate) fn left_out(pkg: &Value) -> Vec<String> {
    let mut notes = Vec::new();
    if let Some(main) = pkg["main"].as_str().or_else(|| pkg["browser"].as_str()) {
        notes.push(format!("its code ({}), which only runs in VS Code", main.trim_start_matches("./")));
    }
    for (key, v) in pkg["contributes"].as_object().into_iter().flatten() {
        if let Some(n) = other_part(key, v) {
            notes.push(n);
        }
    }
    let pack = strings(&pkg["extensionPack"]);
    if !pack.is_empty() {
        notes.push(format!("the {} in its pack ({}): add each one by itself", if pack.len() == 1 { "extension" } else { "extensions" }, pack.join(", ")));
    }
    let needs = strings(&pkg["extensionDependencies"]);
    if !needs.is_empty() {
        notes.push(format!("the extensions it needs ({})", needs.join(", ")));
    }
    notes
}

fn nothing(display: &str, pkg: &Value, notes: &[String], failed: &[String]) -> String {
    let pack = strings(&pkg["extensionPack"]);
    let bare = pkg["contributes"].as_object().is_none_or(|o| o.is_empty());
    let why = if !failed.is_empty() {
        format!("none of its parts could be read: {}", failed.join("; "))
    } else if !pack.is_empty() && bare {
        format!("it is only a pack of other extensions: {}. Add each one by itself", pack.join(", "))
    } else if !notes.is_empty() {
        format!("Cooper takes languages, colouring, colour themes, file icon themes and snippets from a VS Code extension, and this one has none. What it has instead is not supported: {}", notes.join(", "))
    } else {
        "it has no languages, colouring, themes, file icons or snippets, the parts Cooper can take from a VS Code extension".to_string()
    };
    format!("Nothing to add from {display}: {why}")
}

pub(crate) fn plan(pkg: &Value, display: &str) -> Result<Value, String> {
    let c = &pkg["contributes"];
    let label = |v: &Value| v.as_str().map(|s| s.trim_matches('%').to_string());
    let mut langs: Vec<String> = Vec::new();
    for l in c["languages"].as_array().into_iter().flatten() {
        if let Some(id) = l["id"].as_str() {
            if !langs.iter().any(|x| x == id) {
                langs.push(id.to_string());
            }
        }
    }
    let mut coloured: Vec<String> = Vec::new();
    let mut embedded = 0;
    for g in c["grammars"].as_array().into_iter().flatten() {
        if !g["path"].is_string() {
            continue;
        }
        match g["language"].as_str() {
            Some(id) if strings(&g["injectTo"]).is_empty() => {
                if !langs.iter().any(|x| x == id) {
                    langs.push(id.to_string());
                }
                if coloured.iter().any(|x| x == id) {
                    embedded += 1;
                } else {
                    coloured.push(id.to_string());
                }
            }
            _ => embedded += 1,
        }
    }
    let themes: Vec<Value> = c["themes"].as_array().into_iter().flatten().filter(|t| t["path"].is_string()).map(|t| json!({ "label": label(&t["label"]).or_else(|| label(&t["id"])).unwrap_or_default() })).collect();
    let icon_themes: Vec<Value> = c["iconThemes"].as_array().into_iter().flatten().filter(|t| t["path"].is_string()).map(|t| json!({ "label": label(&t["label"]).or_else(|| label(&t["id"])).unwrap_or_default() })).collect();
    let snippets: Vec<Value> = c["snippets"].as_array().into_iter().flatten().filter(|s| s["path"].is_string() && s["language"].is_string()).map(|s| json!({ "language": s["language"] })).collect();
    let notes = left_out(pkg);
    if langs.is_empty() && embedded == 0 && themes.is_empty() && snippets.is_empty() && icon_themes.is_empty() {
        return Err(nothing(display, pkg, &notes, &[]));
    }
    let mut out = json!({ "vscode": { "notAdded": notes } });
    if !langs.is_empty() {
        out["languages"] = Value::Array(langs.into_iter().map(|id| json!({ "id": id })).collect());
    }
    if embedded > 0 {
        out["grammars"] = Value::Array(vec![json!({}); embedded]);
    }
    if !themes.is_empty() {
        out["themes"] = Value::Array(themes);
    }
    if !snippets.is_empty() {
        out["snippets"] = Value::Array(snippets);
    }
    if !icon_themes.is_empty() {
        out["iconThemes"] = Value::Array(icon_themes);
    }
    Ok(out)
}

pub(crate) fn ext_name(publisher: &str, name: &str) -> String {
    let full = if publisher.is_empty() { name.to_string() } else { format!("{publisher}.{name}") };
    let mut s: String = full.to_ascii_lowercase().chars().map(|c| if c.is_ascii_lowercase() || c.is_ascii_digit() || c == '.' || c == '-' { c } else { '-' }).collect();
    while s.contains("..") {
        s = s.replace("..", ".");
    }
    let s = s.trim_matches(|c| c == '.' || c == '-').to_string();
    let s: String = s.chars().take(64).collect();
    s.trim_end_matches(['.', '-']).to_string()
}

pub(crate) struct Converted {
    pub name: String,
    pub manifest: Value,
    pub files: BTreeMap<String, String>,
}

pub(crate) fn convert(path: &Path) -> Result<Converted, String> {
    let mut zip = Zip::open(path)?;
    if !zip.has("extension/package.json") {
        return Err(if zip.has("cooper-extension.json") { "This ZIP holds a Cooper extension: unpack it and add its folder".to_string() } else { "This file is not a VS Code extension: there is no extension/package.json in it".to_string() });
    }
    let pkg = data(&mut zip, "extension/package.json")?;
    let nls = if zip.has("extension/package.nls.json") { data(&mut zip, "extension/package.nls.json").ok().and_then(|v| v.as_object().cloned()).unwrap_or_default() } else { Map::new() };
    let mut c = Converter { zip: &mut zip, nls, files: BTreeMap::new(), notes: Vec::new(), failed: Vec::new() };

    let publisher = pkg["publisher"].as_str().unwrap_or("").to_string();
    let raw_name = pkg["name"].as_str().unwrap_or("").to_string();
    if raw_name.is_empty() {
        return Err("The extension's package.json has no name".into());
    }
    let id = if publisher.is_empty() { raw_name.clone() } else { format!("{publisher}.{raw_name}") };
    let name = ext_name(&publisher, &raw_name);
    if name.is_empty() {
        return Err(format!("{id} has no name Cooper can use"));
    }
    let display = c.nls(&pkg["displayName"]).filter(|s| !s.trim().is_empty()).unwrap_or_else(|| raw_name.clone());
    let contributes = pkg["contributes"].as_object().cloned().unwrap_or_default();

    let mut langs: Vec<Map<String, Value>> = Vec::new();
    let mut lang_index: HashMap<String, usize> = HashMap::new();
    for l in contributes.get("languages").and_then(Value::as_array).into_iter().flatten() {
        let Some(lid) = l["id"].as_str().map(str::to_string) else { continue };
        let i = *lang_index.entry(lid.clone()).or_insert_with(|| {
            langs.push(Map::from_iter([("id".to_string(), Value::String(lid.clone()))]));
            langs.len() - 1
        });
        for key in ["extensions", "filenames", "filenamePatterns", "aliases", "mimetypes"] {
            let mut list = langs[i].get(key).map(strings).unwrap_or_default();
            for s in l[key].as_array().into_iter().flatten() {
                if let Some(t) = if key == "aliases" { c.nls(s) } else { s.as_str().map(str::to_string) } {
                    if !list.contains(&t) {
                        list.push(t);
                    }
                }
            }
            if !list.is_empty() {
                langs[i].insert(key.into(), json!(list));
            }
        }
        if let Some(first) = l["firstLine"].as_str() {
            langs[i].insert("firstLine".into(), Value::String(first.into()));
        }
        if let Some(conf) = l["configuration"].as_str() {
            match resolve("extension", conf).ok_or_else(|| format!("{conf} is outside the extension")).and_then(|f| data(c.zip, &f).map(|v| (f, v))) {
                Ok((f, v)) => {
                    let to = c.keep(&f, &v);
                    langs[i].insert("configuration".into(), Value::String(to));
                }
                Err(e) => c.failed.push(format!("the settings of the {lid} language: {e}")),
            }
        }
    }

    let mut grammars = Vec::new();
    for g in contributes.get("grammars").and_then(Value::as_array).into_iter().flatten() {
        let Some(rel) = g["path"].as_str() else { continue };
        let scope = g["scopeName"].as_str().unwrap_or("");
        let label = if scope.is_empty() { rel.to_string() } else { scope.to_string() };
        let read = resolve("extension", rel).ok_or_else(|| format!("{rel} is outside the extension")).and_then(|f| data(c.zip, &f).map(|v| (f, v)));
        let (f, mut v) = match read {
            Ok(x) => x,
            Err(e) => {
                c.failed.push(format!("the grammar {label}: {e}"));
                continue;
            }
        };
        if !v.is_object() {
            c.failed.push(format!("the grammar {label}: it is not a TextMate grammar"));
            continue;
        }
        if !scope.is_empty() {
            v["scopeName"] = Value::String(scope.into());
        }
        if !v["scopeName"].is_string() || !(v["patterns"].is_array() || v["repository"].is_object()) {
            c.failed.push(format!("the grammar {label}: it is not a TextMate grammar"));
            continue;
        }
        let to = c.keep(&f, &v);
        let inject = strings(&g["injectTo"]);
        match g["language"].as_str() {
            Some(lid) if inject.is_empty() => {
                let i = *lang_index.entry(lid.to_string()).or_insert_with(|| {
                    langs.push(Map::from_iter([("id".to_string(), Value::String(lid.to_string()))]));
                    langs.len() - 1
                });
                if langs[i].contains_key("grammar") {
                    grammars.push(json!({ "scopeName": v["scopeName"], "file": to }));
                } else {
                    langs[i].insert("grammar".into(), Value::String(to));
                }
            }
            _ => {
                let mut entry = json!({ "scopeName": v["scopeName"], "file": to });
                if !inject.is_empty() {
                    entry["injectTo"] = json!(inject);
                }
                grammars.push(entry);
            }
        }
    }

    let mut themes = Vec::new();
    for (i, t) in contributes.get("themes").and_then(Value::as_array).into_iter().flatten().enumerate() {
        let Some(rel) = t["path"].as_str() else { continue };
        let label = c.nls(&t["label"]).or_else(|| t["id"].as_str().map(str::to_string)).unwrap_or_else(|| format!("{display} {}", i + 1));
        let read = resolve("extension", rel).ok_or_else(|| format!("{rel} is outside the extension")).and_then(|f| c.theme(&f, 0).map(|v| (f, v)));
        match read {
            Ok((f, mut v)) => {
                if v.get("type").is_none() {
                    let ty = match t["uiTheme"].as_str().unwrap_or("vs-dark") {
                        "vs" | "hc-light" => "light",
                        "hc-black" => "hc",
                        _ => "dark",
                    };
                    v["type"] = Value::String(ty.into());
                }
                let to = c.keep(&f, &v);
                let tid: String = t["id"].as_str().unwrap_or(&label).chars().map(|ch| if ch.is_ascii_alphanumeric() || ch == '-' { ch } else { '-' }).collect();
                let tid = format!("{tid}-{i}").trim_start_matches('-').to_string();
                themes.push(json!({ "id": tid, "label": label, "file": to }));
            }
            Err(e) => c.failed.push(format!("the theme {label}: {e}")),
        }
    }

    let mut snippets = Vec::new();
    for s in contributes.get("snippets").and_then(Value::as_array).into_iter().flatten() {
        let (Some(rel), Some(lang)) = (s["path"].as_str(), s["language"].as_str()) else { continue };
        match resolve("extension", rel).ok_or_else(|| format!("{rel} is outside the extension")).and_then(|f| data(c.zip, &f).map(|v| (f, v))) {
            Ok((f, v)) if v.is_object() => {
                let to = c.keep(&f, &v);
                snippets.push(json!({ "language": lang, "file": to }));
            }
            Ok(_) => c.failed.push(format!("the {lang} snippets: they are not a snippet file")),
            Err(e) => c.failed.push(format!("the {lang} snippets: {e}")),
        }
    }

    let mut icon_themes = Vec::new();
    for (i, t) in contributes.get("iconThemes").and_then(Value::as_array).into_iter().flatten().enumerate() {
        let Some(rel) = t["path"].as_str() else { continue };
        let label = c.nls(&t["label"]).or_else(|| t["id"].as_str().map(str::to_string)).unwrap_or_else(|| format!("{display} icons {}", i + 1));
        let raw_id = t["id"].as_str().unwrap_or(&label).to_string();
        let tid: String = raw_id.chars().map(|ch| if ch.is_ascii_alphanumeric() || ch == '-' { ch.to_ascii_lowercase() } else { '-' }).collect();
        let tid = if tid.trim_matches('-').is_empty() { format!("icons-{i}") } else { tid.trim_matches('-').to_string() };
        match resolve("extension", rel).ok_or_else(|| format!("{rel} is outside the extension")).and_then(|f| icon_theme(c.zip, &f)) {
            Ok((map, icons)) => {
                let base = format!("icon-themes/{tid}");
                c.files.insert(format!("{base}.json"), serde_json::to_string(&map).unwrap_or_default());
                c.files.insert(format!("{base}.icons.json"), serde_json::to_string(&icons).unwrap_or_default());
                icon_themes.push(json!({ "id": tid, "label": label, "file": format!("{base}.json"), "icons": format!("{base}.icons.json") }));
            }
            Err(e) => c.failed.push(format!("the file icon theme {label}: {e}")),
        }
    }

    c.notes.extend(left_out(&pkg));

    let languages: Vec<Value> = langs.into_iter().map(Value::Object).collect();
    let adds = !languages.is_empty() || !grammars.is_empty() || !themes.is_empty() || !snippets.is_empty() || !icon_themes.is_empty();
    if !adds {
        return Err(nothing(&display, &pkg, &c.notes, &c.failed));
    }
    for f in &c.failed {
        c.notes.push(format!("{f} (it could not be read)"));
    }

    let licence = c.zip.entries.keys().filter(|k| {
        let low = k.to_ascii_lowercase();
        low.strip_prefix("extension/").is_some_and(|r| !r.contains('/') && (r.starts_with("license") || r.starts_with("licence") || r.starts_with("copying") || r.starts_with("thirdpartynotices")))
    }).cloned().collect::<Vec<_>>();
    for l in licence {
        if let Ok(t) = c.zip.text(&l) {
            let to: String = shown(&l).chars().map(|ch| if ch.is_ascii_alphanumeric() || "._-".contains(ch) { ch } else { '-' }).collect();
            c.files.insert(if to.contains('.') { to } else { to + ".txt" }, t);
        }
    }

    let mut manifest = json!({
        "name": name,
        "displayName": display,
        "version": pkg["version"].as_str().filter(|v| !v.is_empty()).unwrap_or("0.0.0"),
        "publisher": publisher,
        "description": c.nls(&pkg["description"]).unwrap_or_default(),
        "vscode": { "id": id, "notAdded": c.notes },
    });
    if let Some(l) = pkg["license"].as_str() {
        manifest["license"] = Value::String(l.into());
    }
    for (key, list) in [("languages", languages), ("grammars", grammars), ("themes", themes), ("snippets", snippets), ("iconThemes", icon_themes)] {
        if !list.is_empty() {
            manifest[key] = Value::Array(list);
        }
    }
    let files = c.files;
    if files.len() + 1 > MAX_FILES {
        return Err(format!("{display} has more than {MAX_FILES} files Cooper would keep"));
    }
    if files.values().map(|v| v.len() as u64).sum::<u64>() > MAX_TOTAL {
        return Err(format!("The parts of {display} Cooper would keep are larger than 64 MB"));
    }
    Ok(Converted { name, manifest, files })
}

#[derive(Serialize)]
pub struct Peek {
    name: String,
    manifest: Value,
    files: usize,
}

#[tauri::command]
pub async fn vsix_peek(path: String) -> Result<Peek, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let c = convert(Path::new(&path))?;
        Ok(Peek { name: c.name, manifest: c.manifest, files: c.files.len() + 1 })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn vsix_add(path: String) -> Result<crate::extensions::Extension, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let c = convert(Path::new(&path))?;
        let mut files: HashMap<String, String> = c.files.into_iter().collect();
        files.insert("cooper-extension.json".into(), serde_json::to_string_pretty(&c.manifest).unwrap_or_default());
        crate::extensions::install(&c.name, &files, MAX_FILES, MAX_TOTAL)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn json_with_comments() {
        let v = jsonc("{\n // a comment\n \"a\": \"x // not a comment\", /* block */ \"b\": [1, 2,],\n \"c\": \"q\\\"\", // after\n}").unwrap();
        assert_eq!(v, json!({ "a": "x // not a comment", "b": [1, 2], "c": "q\"" }));
        let v = jsonc("[1, // one\n]").unwrap();
        assert_eq!(v, json!([1]));
        assert!(jsonc("{\"a\": }").is_err());
    }

    #[test]
    fn paths_stay_inside() {
        assert_eq!(resolve("extension", "./syntaxes/a.json").as_deref(), Some("extension/syntaxes/a.json"));
        assert_eq!(resolve("extension/themes", "../base.json").as_deref(), Some("extension/base.json"));
        assert_eq!(resolve("extension", "../outside.json"), None);
        assert_eq!(resolve("extension", "/etc/passwd"), None);
        assert_eq!(out_path("extension/syntaxes/hen.tmLanguage"), "syntaxes/hen.tmLanguage.json");
        assert_eq!(out_path("extension/.hidden/x y.json"), "_.hidden/x-y.json");
    }

    #[test]
    fn names() {
        assert_eq!(ext_name("Dracula-Theme", "theme-dracula"), "dracula-theme.theme-dracula");
        assert_eq!(ext_name("", "My_Ext"), "my-ext");
        assert_eq!(unescape("extension/a%20b.json"), "extension/a b.json");
    }
}
