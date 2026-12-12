//! The core as the web variant calls it: one request, a JSON object, in; one answer, a JSON object, out. The
//! WebAssembly build (`crates/testcase-wasm`) hands its bytes through, so everything the page asks of the core is
//! here, testable without a browser. The answers have the fields of the hub's routes of the same name (`cases/file`,
//! `cases/check`, `cases/catalog`), without what only the hub knows (the key of a repository, the digest of a file).
//!
//! The folder of a case is not read here: the page reads it and sends the texts the core needs along, `files`, file
//! name -> text (the modules a case uses, and for a list the names of its cases).
//!
//! - `{ "op": "engines" }` -> `{ "engines": [..] }`
//! - `{ "op": "catalog", "engine": e }` -> the catalog of `e` for the dropdowns ([`edit::for_engine`])
//! - `{ "op": "cases", "files": {..} }` -> `{ "files": [..] }`: a row for each file of the schema in `files`, by name, in
//!   the fields of a row of the hub's `cases` route (`file`, `kind`, `id`, `title`, `engine`, `problems` as a count,
//!   `canonical`; or `file` and `refused`, the message). One call for the whole folder: the texts go into the module
//!   once, and a module many cases use is read once.
//! - `{ "op": "read", "file": name, "text": t, "files": {..} }` -> `{ "doc", "refused", "problems", "canonical" }`
//! - `{ "op": "check", "file": name, "doc": {..}, "files": {..} }` -> `{ "text", "refused", "problems" }`: `text` is the
//!   canonical form, what a save writes
//! - `{ "op": "rename", "from": name, "to": id, "files": {..} }` -> `{ "changes": [{ "name", "text" }] }` in the order
//!   to make them ([`edit::rename`]): the file under its new name, the files that name it, the old file last (`text`
//!   null: take it away); or `{ "refused": { "code", "message" } }` with the hub's codes `bad_id`, `taken`, `refused`.
//!   A file of `files` that is no file of the schema is left out, as the hub leaves it out.
//!
//! Anything else is answered `{ "error": <why> }`.

use std::collections::HashMap;

use serde_json::{json, Map, Value};

use crate::check::{self, Modules, MAX_BYTES};
use crate::{canonical, edit, Catalog};

/// The answer to one request (a JSON text) as a JSON text.
#[must_use]
pub fn call(request: &str) -> String {
    match answer(request) {
        Ok(v) => v.to_string(),
        Err(why) => json!({ "error": why }).to_string(),
    }
}

fn answer(request: &str) -> Result<Value, String> {
    let Ok(Value::Object(req)) = serde_json::from_str::<Value>(request) else {
        return Err("the request must be a JSON object".to_owned());
    };
    let op = req.get("op").and_then(Value::as_str).unwrap_or_default();
    let catalog = Catalog::pinned();
    match op {
        "engines" => Ok(json!({ "engines": edit::engines(&catalog) })),
        "catalog" => {
            let engine = string(&req, "engine")?;
            edit::for_engine(&catalog, engine).ok_or_else(|| format!("no engine {engine}"))
        }
        "cases" => Ok(json!({ "files": rows(files(&req)?, &catalog) })),
        "read" => {
            let file = string(&req, "file")?;
            let text = string(&req, "text")?;
            if text.len() > MAX_BYTES {
                return Ok(refused(file, &format!("larger than {MAX_BYTES} bytes")));
            }
            let mut modules = Modules::in_files(files(&req)?);
            Ok(
                match check::check_text_in(text, file, &mut modules, &catalog) {
                    Ok(loaded) => json!({
                        "doc": Value::Object(loaded.doc), "refused": null,
                        "problems": loaded.problems.iter().map(check::Problem::json).collect::<Vec<_>>(),
                        "canonical": loaded.canonical,
                    }),
                    Err(p) => {
                        json!({ "doc": null, "refused": p.json(), "problems": [], "canonical": false })
                    }
                },
            )
        }
        "check" => {
            let file = string(&req, "file")?;
            let Some(Value::Object(doc)) = req.get("doc") else {
                return Err("doc must be the document, an object".to_owned());
            };
            let text = canonical::encode(doc, &catalog);
            let mut modules = Modules::in_files(files(&req)?);
            Ok(
                match check::check_text_in(&text, file, &mut modules, &catalog) {
                    Ok(loaded) => json!({
                        "text": text, "refused": null,
                        "problems": loaded.problems.iter().map(check::Problem::json).collect::<Vec<_>>(),
                    }),
                    Err(p) => json!({ "text": null, "refused": p.json(), "problems": [] }),
                },
            )
        }
        "rename" => {
            let from = string(&req, "from")?;
            let to = string(&req, "to")?;
            let decoded: Vec<(String, Map<String, Value>)> = {
                let mut v: Vec<_> = files(&req)?
                    .into_iter()
                    .filter(|(name, text)| {
                        text.len() <= MAX_BYTES && check::Kind::of_file(name).is_some()
                    })
                    .filter_map(|(name, text)| {
                        check::decode(&text, &name).ok().map(|(_, doc)| (name, doc))
                    })
                    .collect();
                v.sort_by(|a, b| a.0.cmp(&b.0));
                v
            };
            let refused = |code: &str, message: &str| json!({ "refused": { "code": code, "message": message } });
            Ok(match edit::rename(&decoded, from, to) {
                Ok(changes) => json!({
                    "changes": changes.iter().map(|c| json!({
                        "name": c.name,
                        "text": c.doc.as_ref().map(|d| canonical::encode(d, &catalog)),
                    })).collect::<Vec<_>>(),
                }),
                Err(edit::RenameError::BadId) => {
                    refused("bad_id", "the new id takes letters, digits, '_', '-', '.'")
                }
                Err(edit::RenameError::Taken) => {
                    refused("taken", "a file of that name is there already")
                }
                Err(edit::RenameError::NoSuchFile) => {
                    refused("refused", "the file is no file of the schema")
                }
            })
        }
        _ => Err(format!("unknown op \"{op}\"")),
    }
}

/// The rows of the overview: each file of the schema, by name, checked against the one set of `files`.
fn rows(files: HashMap<String, String>, catalog: &Catalog) -> Vec<Value> {
    let mut names: Vec<String> = files
        .keys()
        .filter(|n| check::Kind::of_file(n).is_some())
        .cloned()
        .collect();
    names.sort();
    let texts: Vec<(String, String)> = names
        .into_iter()
        .map(|n| {
            let text = files[&n].clone();
            (n, text)
        })
        .collect();
    let mut modules = Modules::in_files(files);
    texts
        .iter()
        .map(|(file, text)| {
            if text.len() > MAX_BYTES {
                return json!({ "file": file, "refused": format!("larger than {MAX_BYTES} bytes") });
            }
            match check::check_text_in(text, file, &mut modules, catalog) {
                Ok(loaded) => {
                    let field = |k: &str| loaded.doc.get(k).and_then(Value::as_str);
                    json!({
                        "file": file,
                        "kind": loaded.kind.word(),
                        "id": field("id"),
                        "title": field("title"),
                        "engine": field("engine"),
                        "problems": loaded.problems.len(),
                        "canonical": loaded.canonical,
                    })
                }
                Err(p) => json!({ "file": file, "refused": p.message }),
            }
        })
        .collect()
}

fn string<'a>(req: &'a Map<String, Value>, key: &str) -> Result<&'a str, String> {
    req.get(key)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("{key} must be a string"))
}

/// `files` of a request: file name -> text; missing is an empty folder.
fn files(req: &Map<String, Value>) -> Result<HashMap<String, String>, String> {
    match req.get("files") {
        None | Some(Value::Null) => Ok(HashMap::new()),
        Some(Value::Object(m)) => m
            .iter()
            .map(|(k, v)| match v {
                Value::String(s) => Ok((k.clone(), s.clone())),
                _ => Err(format!("files.{k} must be the text of the file")),
            })
            .collect(),
        Some(_) => Err("files must be an object: file name -> text".to_owned()),
    }
}

fn refused(file: &str, message: &str) -> Value {
    let p = check::Problem {
        file: file.to_owned(),
        step: None,
        field: None,
        message: message.to_owned(),
    };
    json!({ "doc": null, "refused": p.json(), "problems": [], "canonical": false })
}
