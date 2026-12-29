//! The canonical form of a case, a module or a list: the bytes `testing.case.encode` of testing.nvim writes
//! (docs/SHEETS.md there, "Test cases").
//!
//! - UTF-8, LF, one LF at the end; an object of one field per line, indented by two blanks;
//! - the fields in the order of [`CASE_ORDER`] / [`MODULE_ORDER`] / [`LIST_ORDER`], then fields this version does not
//!   know, sorted by bytes;
//! - `steps`, `cases` and `targets` one item per line, indented by four; every other value on the line of its field;
//! - a step: its action first, the fields of the action in the catalog's order, `note`, then the rest by bytes;
//! - a value on one line is compact JSON: no blank, the fields of an object sorted by bytes, a whole number without a
//!   fraction; a string escapes `"`, `\` and control characters only.

use serde_json::{Map, Number, Value};

use crate::catalog::Catalog;

/// The fields of a case, in the order they are written.
pub const CASE_ORDER: &[&str] = &[
    "schema",
    "kind",
    "id",
    "title",
    "task",
    "feature",
    "engine",
    "app",
    "attach",
    "minit",
    "config",
    "sizes",
    "args",
    "prompts",
    "ui",
    "fakes",
    "extension",
    "chromium",
    "native_host",
    "media",
    "touch",
    "pick_dir",
    "device",
    "clipboard",
    "requires",
    "files",
    "setup",
    "live",
    "perf",
    "limits",
    "tmux",
    "steps",
    "judge",
    "manual",
    "notes",
];
/// The fields of a module.
pub const MODULE_ORDER: &[&str] = &["schema", "kind", "id", "title", "engine", "targets"];
/// The fields of a list.
pub const LIST_ORDER: &[&str] = &["schema", "kind", "id", "title", "cases"];

/// The fields written one item per line.
const ITEM_LINES: &[&str] = &["steps", "cases", "targets"];

fn sorted_keys(map: &Map<String, Value>) -> Vec<&String> {
    let mut keys: Vec<&String> = map.keys().collect();
    keys.sort();
    keys
}

/// A string as JSON: `"`, `\` and control characters escaped (as `%c` of Lua: below 0x20 and 0x7f).
pub fn quote(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 2);
    out.push('"');
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\u{8}' => out.push_str("\\b"),
            '\u{c}' => out.push_str("\\f"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 || c as u32 == 0x7f => {
                out.push_str(&format!("\\u{:04x}", c as u32));
            }
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

/// The largest whole number written without a fraction (2^53).
const WHOLE: f64 = 9_007_199_254_740_992.0;

/// A number: a whole one without a fraction, else the shortest decimal that reads back the same.
pub fn number(n: &Number) -> String {
    if n.is_i64() || n.is_u64() {
        return n.to_string();
    }
    let f = n.as_f64().unwrap_or(0.0);
    if f.fract() == 0.0 && f.abs() < WHOLE {
        // a whole number below 2^53 is exact as an i64
        #[allow(clippy::cast_possible_truncation)]
        return (f as i64).to_string();
    }
    format!("{f}")
}

/// A value as compact canonical JSON.
pub fn compact(v: &Value) -> String {
    match v {
        Value::Null => "null".into(),
        Value::Bool(b) => b.to_string(),
        Value::Number(n) => number(n),
        Value::String(s) => quote(s),
        Value::Array(items) => {
            let parts: Vec<String> = items.iter().map(compact).collect();
            format!("[{}]", parts.join(","))
        }
        Value::Object(map) => {
            let parts: Vec<String> = sorted_keys(map)
                .into_iter()
                .map(|k| format!("{}:{}", quote(k), compact(&map[k])))
                .collect();
            format!("{{{}}}", parts.join(","))
        }
    }
}

/// The order of the fields of a step: its action, the fields of the action, `note`, the rest by bytes.
pub fn step_order<'a>(step: &'a Map<String, Value>, catalog: &Catalog) -> Vec<&'a String> {
    let mut out: Vec<&String> = Vec::new();
    let add = |k: &str, out: &mut Vec<&'a String>| {
        if let Some((key, _)) = step.get_key_value(k)
            && !out.contains(&key)
        {
            out.push(key);
        }
    };
    if let Some(kind) = catalog.kind_of(step) {
        add(&kind.action, &mut out);
        for f in &kind.fields {
            add(f, &mut out);
        }
    }
    add("note", &mut out);
    for k in sorted_keys(step) {
        add(k, &mut out);
    }
    out
}

/// A step on one line.
pub fn step_line(step: &Value, catalog: &Catalog) -> String {
    let Value::Object(map) = step else {
        return compact(step);
    };
    let parts: Vec<String> = step_order(map, catalog)
        .into_iter()
        .map(|k| format!("{}:{}", quote(k), compact(&map[k])))
        .collect();
    format!("{{{}}}", parts.join(","))
}

fn item_lines(field: &str, v: &Value, catalog: &Catalog) -> String {
    match v {
        Value::Array(items) if !items.is_empty() => {
            let lines: Vec<String> = items
                .iter()
                .map(|item| {
                    let line = if field == "steps" {
                        step_line(item, catalog)
                    } else {
                        compact(item)
                    };
                    format!("    {line}")
                })
                .collect();
            format!("[\n{}\n  ]", lines.join(",\n"))
        }
        Value::Object(map) if !map.is_empty() => {
            let lines: Vec<String> = sorted_keys(map)
                .into_iter()
                .map(|k| format!("    {}: {}", quote(k), compact(&map[k])))
                .collect();
            format!("{{\n{}\n  }}", lines.join(",\n"))
        }
        _ => compact(v),
    }
}

/// A case, a module or a list in the canonical form: the bytes of its file.
pub fn encode(doc: &Map<String, Value>, catalog: &Catalog) -> String {
    let order = match doc.get("kind").and_then(Value::as_str) {
        Some("module") => MODULE_ORDER,
        Some("list") => LIST_ORDER,
        _ => CASE_ORDER,
    };
    let mut keys: Vec<&String> = Vec::new();
    for k in order {
        if let Some((key, _)) = doc.get_key_value(*k) {
            keys.push(key);
        }
    }
    for k in sorted_keys(doc) {
        if !order.contains(&k.as_str()) {
            keys.push(k);
        }
    }
    let lines: Vec<String> = keys
        .into_iter()
        .map(|k| {
            let v = &doc[k];
            let value = if ITEM_LINES.contains(&k.as_str()) {
                item_lines(k, v, catalog)
            } else {
                compact(v)
            };
            format!("  {}: {value}", quote(k))
        })
        .collect();
    format!("{{\n{}\n}}\n", lines.join(",\n"))
}

/// Read a file of this schema as JSON and write it in the canonical form (what the editor does with a file it opens).
pub fn reformat(text: &str, catalog: &Catalog) -> Result<String, String> {
    match serde_json::from_str::<Value>(text) {
        Ok(Value::Object(doc)) => Ok(encode(&doc, catalog)),
        Ok(_) => Err("a case file is a JSON object".into()),
        Err(e) => Err(format!("not JSON ({e})")),
    }
}
