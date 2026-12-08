//! What the editor changes beyond one file, and what it offers to choose from.
//!
//! - [`for_engine`]: the actions of one engine with their fields as that engine takes them, for the dropdowns of the
//!   table of steps (the page knows no action and no type of its own).
//! - [`rename`]: a case, a module or a list under a new id: its file under the new name, and every file that names it
//!   by its id (a list that runs the case, a case whose steps use the module) changed to the new id.

use serde_json::{json, Map, Value};

use crate::check::{is_id, is_use, Kind};
use crate::Catalog;

/// The engines a case can have: those of the catalog and `manual` (a person, `ask` steps only).
#[must_use]
pub fn engines(catalog: &Catalog) -> Vec<String> {
    let mut out = catalog.engines.clone();
    out.push(crate::check::MANUAL.to_owned());
    out
}

/// The steps of the catalog that a case of `engine` can take, each with its fields as `engine` takes them:
/// `{ "engine", "engines", "steps": [{ "action", "fields": [{ "name", "type", "summary", "required", "min", "max",
/// "values" }] }] }`. A `manual` case takes `ask` only. `None` for an engine the catalog does not know.
#[must_use]
pub fn for_engine(catalog: &Catalog, engine: &str) -> Option<Value> {
    let manual = engine == crate::check::MANUAL;
    if !manual && !catalog.engines.iter().any(|e| e == engine) {
        return None;
    }
    let steps: Vec<Value> = catalog
        .steps
        .iter()
        .filter(|s| {
            if manual {
                s.action == "ask"
            } else {
                s.engines.iter().any(|e| e == engine)
            }
        })
        .map(|s| {
            let fields: Vec<Value> = s
                .specs
                .iter()
                .map(|f| {
                    let kind = if manual {
                        f.kind.as_str()
                    } else {
                        f.kind_in(engine)
                    };
                    json!({
                        "name": f.name,
                        "type": kind,
                        "summary": catalog.summaries.get(kind),
                        "required": f.required,
                        "min": f.min,
                        "max": f.max,
                        "values": f.values,
                    })
                })
                .collect();
            json!({ "action": s.action, "fields": fields })
        })
        .collect();
    Some(json!({ "engine": engine, "engines": engines(catalog), "steps": steps }))
}

/// One file a rename writes (`doc`) or takes away (`None`).
#[derive(Debug, Clone, PartialEq)]
pub struct Change {
    pub name: String,
    pub doc: Option<Map<String, Value>>,
}

/// Why a rename cannot be done.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RenameError {
    /// The name is no file of the schema, or it is not among the files.
    NoSuchFile,
    /// The new id is no id.
    BadId,
    /// A file of the new name is there already.
    Taken,
}

/// Rename the file `from` among `files` (each a plain name and its decoded document) to the id `to`. The changes come
/// in the order they are to be made: the file under its new name first, then the files that name it, the old file
/// last, so that a rename stopped half way leaves no file that names something which is not there.
///
/// # Errors
///
/// See [`RenameError`].
pub fn rename(
    files: &[(String, Map<String, Value>)],
    from: &str,
    to: &str,
) -> Result<Vec<Change>, RenameError> {
    let (kind, old) = Kind::of_file(from).ok_or(RenameError::NoSuchFile)?;
    let doc = files
        .iter()
        .find(|(n, _)| n == from)
        .map(|(_, d)| d)
        .ok_or(RenameError::NoSuchFile)?;
    if !is_id(to) {
        return Err(RenameError::BadId);
    }
    let name = format!("{to}{}", kind.suffix());
    if name == from {
        return Ok(Vec::new());
    }
    // A name that differs only in case is the same file on Windows and macOS: taken, unless it is this very file.
    if files
        .iter()
        .any(|(n, _)| n != from && n.eq_ignore_ascii_case(&name))
    {
        return Err(RenameError::Taken);
    }
    let mut renamed = doc.clone();
    renamed.insert("id".into(), Value::String(to.to_owned()));
    let mut out = vec![Change {
        name,
        doc: Some(renamed),
    }];
    for (n, d) in files {
        if n == from {
            continue;
        }
        let changed = match (kind, Kind::of_file(n).map(|(k, _)| k)) {
            (Kind::Case, Some(Kind::List)) => list_renamed(d, old, to),
            (Kind::Module, Some(Kind::Case)) => uses_renamed(d, old, to),
            _ => None,
        };
        if let Some(doc) = changed {
            out.push(Change {
                name: n.clone(),
                doc: Some(doc),
            });
        }
    }
    // Last, also when the names differ only in case: on a system that does not tell those apart the new file is the
    // old one, and the one who makes the changes renames the old file to the new name before writing it instead.
    out.push(Change {
        name: from.to_owned(),
        doc: None,
    });
    Ok(out)
}

/// A list with the case `old` named `new`; `None` when it does not run it.
fn list_renamed(doc: &Map<String, Value>, old: &str, new: &str) -> Option<Map<String, Value>> {
    let cases = doc.get("cases")?.as_array()?;
    if !cases.iter().any(|c| c.as_str() == Some(old)) {
        return None;
    }
    let mut out = doc.clone();
    let renamed = cases
        .iter()
        .map(|c| {
            if c.as_str() == Some(old) {
                Value::String(new.to_owned())
            } else {
                c.clone()
            }
        })
        .collect();
    out.insert("cases".into(), Value::Array(renamed));
    Some(out)
}

/// A case whose steps use the module `old` as `new`; `None` when no step uses it.
fn uses_renamed(doc: &Map<String, Value>, old: &str, new: &str) -> Option<Map<String, Value>> {
    let steps = doc.get("steps")?.as_array()?;
    let mut hit = false;
    let renamed: Vec<Value> = steps
        .iter()
        .map(|step| {
            let Some(fields) = step.as_object() else {
                return step.clone();
            };
            let mut fields = fields.clone();
            for value in fields.values_mut() {
                if is_use(value) && value.get("module").and_then(Value::as_str) == Some(old) {
                    value["module"] = Value::String(new.to_owned());
                    hit = true;
                }
            }
            Value::Object(fields)
        })
        .collect();
    if !hit {
        return None;
    }
    let mut out = doc.clone();
    out.insert("steps".into(), Value::Array(renamed));
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn obj(v: Value) -> Map<String, Value> {
        v.as_object().unwrap().clone()
    }

    fn folder() -> Vec<(String, Map<String, Value>)> {
        vec![
            (
                "login.module.json".into(),
                obj(
                    json!({"schema":"testing-case/1","kind":"module","id":"login","engine":"browser",
                    "targets":{"user":"#user"}}),
                ),
            ),
            (
                "sign-in.case.json".into(),
                obj(
                    json!({"schema":"testing-case/1","kind":"case","id":"sign-in","title":"t","engine":"browser",
                    "steps":[{"open":"http://x"},{"fill":{"module":"login","target":"user"},"value":"ada"},
                             {"click":{"module":"other","target":"user"}}]}),
                ),
            ),
            (
                "plain.case.json".into(),
                obj(
                    json!({"schema":"testing-case/1","kind":"case","id":"plain","title":"t","engine":"browser",
                    "steps":[{"click":"#a"}]}),
                ),
            ),
            (
                "smoke.list.json".into(),
                obj(
                    json!({"schema":"testing-case/1","kind":"list","id":"smoke","title":"t",
                    "cases":["plain","sign-in","plain"]}),
                ),
            ),
        ]
    }

    #[test]
    fn a_module_renamed_takes_the_cases_that_use_it_along() {
        let changes = rename(&folder(), "login.module.json", "sign-in-form").unwrap();
        let names: Vec<&str> = changes.iter().map(|c| c.name.as_str()).collect();
        assert_eq!(
            names,
            [
                "sign-in-form.module.json",
                "sign-in.case.json",
                "login.module.json"
            ]
        );
        assert_eq!(changes[0].doc.as_ref().unwrap()["id"], "sign-in-form");
        let steps = &changes[1].doc.as_ref().unwrap()["steps"];
        assert_eq!(
            steps[1]["fill"],
            json!({"module":"sign-in-form","target":"user"})
        );
        // a use of another module stays as it is
        assert_eq!(steps[2]["click"], json!({"module":"other","target":"user"}));
        assert!(changes[2].doc.is_none());
    }

    #[test]
    fn a_case_renamed_takes_the_lists_that_run_it_along() {
        let changes = rename(&folder(), "plain.case.json", "simple").unwrap();
        assert_eq!(changes.len(), 3);
        assert_eq!(changes[1].name, "smoke.list.json");
        assert_eq!(
            changes[1].doc.as_ref().unwrap()["cases"],
            json!(["simple", "sign-in", "simple"])
        );
        assert_eq!(
            changes[2],
            Change {
                name: "plain.case.json".into(),
                doc: None
            }
        );
    }

    #[test]
    fn a_rename_refuses_a_taken_name_a_bad_id_and_an_unknown_file() {
        assert_eq!(
            rename(&folder(), "plain.case.json", "Sign-In"),
            Err(RenameError::Taken)
        );
        assert_eq!(
            rename(&folder(), "plain.case.json", "../x"),
            Err(RenameError::BadId)
        );
        assert_eq!(
            rename(&folder(), "gone.case.json", "x"),
            Err(RenameError::NoSuchFile)
        );
        assert_eq!(
            rename(&folder(), "plain.sheet.lua", "x"),
            Err(RenameError::NoSuchFile)
        );
        assert_eq!(
            rename(&folder(), "plain.case.json", "plain"),
            Ok(Vec::new())
        );
    }

    #[test]
    fn a_rename_in_case_only_still_takes_the_old_name_away_last() {
        let changes = rename(&folder(), "plain.case.json", "Plain").unwrap();
        assert_eq!(changes[0].name, "Plain.case.json");
        assert_eq!(changes.last().unwrap().name, "plain.case.json");
        assert!(changes.last().unwrap().doc.is_none());
    }

    #[test]
    fn the_catalog_of_one_engine_has_its_actions_and_its_types() {
        let catalog = Catalog::pinned();
        let browser = for_engine(&catalog, "browser").unwrap();
        let actions: Vec<&str> = browser["steps"]
            .as_array()
            .unwrap()
            .iter()
            .map(|s| s["action"].as_str().unwrap())
            .collect();
        assert!(actions.contains(&"fill") && actions.contains(&"click"));
        assert!(!actions.contains(&"keys"), "keys is rpc only");
        let wait = browser["steps"]
            .as_array()
            .unwrap()
            .iter()
            .find(|s| s["action"] == "wait")
            .unwrap();
        assert_eq!(wait["fields"][0]["type"], "js_or_target");
        assert_eq!(wait["fields"][1]["summary"], "whole milliseconds");
        let manual = for_engine(&catalog, "manual").unwrap();
        assert_eq!(manual["steps"].as_array().unwrap().len(), 1);
        assert_eq!(manual["steps"][0]["action"], "ask");
        assert!(for_engine(&catalog, "nope").is_none());
        assert_eq!(
            browser["engines"],
            json!(["rpc", "pty", "browser", "webview", "desktop", "manual"])
        );
    }
}
