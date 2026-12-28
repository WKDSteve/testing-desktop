//! The steps of a sheet and their fields, from the document `testing-sheet-steps/1` that `testing call steps` prints.
//! Read, not copied: the catalog of testing.nvim is the one source of the actions, of the order of their fields and of
//! what each field takes. [`Catalog::pinned`] is that document of the engine of `engine.lock`
//! (`testing-sheet-steps.json` of this crate; `tests/catalog_source.rs` compares it with what that engine prints).

use std::collections::BTreeMap;

use serde_json::{Map, Value};

/// One field of a step: its name, its type of the catalog (`keys`, `ms`, `target`, ...) and its limits.
#[derive(Debug, Clone, PartialEq)]
pub struct Field {
    pub name: String,
    /// The name of its type in the catalog's `types`.
    pub kind: String,
    pub required: bool,
    pub min: Option<f64>,
    pub max: Option<f64>,
    /// The values of an `enum`.
    pub values: Vec<String>,
    /// Another type in these engines (`wait`: `js_or_target` in a page, `want` on the desktop).
    pub by_engine: BTreeMap<String, String>,
}

impl Field {
    /// The type of the field in a case of `engine`.
    #[must_use]
    pub fn kind_in(&self, engine: &str) -> &str {
        self.by_engine
            .get(engine)
            .map_or(&self.kind, String::as_str)
    }
}

/// One action and its fields, in the catalog's order (`note` last).
#[derive(Debug, Clone, PartialEq)]
pub struct StepKind {
    pub action: String,
    pub engines: Vec<String>,
    /// The names of the fields, in the catalog's order: the order a step is written in.
    pub fields: Vec<String>,
    /// The same fields with their types and limits.
    pub specs: Vec<Field>,
}

impl StepKind {
    /// The field of this step called `name`.
    #[must_use]
    pub fn field(&self, name: &str) -> Option<&Field> {
        self.specs.iter().find(|f| f.name == name)
    }
}

/// The actions of a sheet, in the catalog's order.
#[derive(Debug, Clone, PartialEq)]
pub struct Catalog {
    /// The engines that run steps (`rpc`, `browser`, ...); `manual` runs none and is no engine of the catalog.
    pub engines: Vec<String>,
    pub steps: Vec<StepKind>,
    /// What each type of a field takes, in words (`types[<type>].summary`), for a hint next to an input.
    pub summaries: BTreeMap<String, String>,
}

/// The catalog of the engine of `engine.lock`.
const PINNED: &str = include_str!("../testing-sheet-steps.json");

impl Catalog {
    /// The catalog of the engine this app is built and tested against (`engine.lock`).
    ///
    /// # Panics
    ///
    /// Never at run time: the file is part of the build and read by the tests.
    #[must_use]
    pub fn pinned() -> Catalog {
        Catalog::from_json(PINNED).expect("the pinned catalog reads")
    }

    /// Read the document `testing-sheet-steps/1`.
    ///
    /// # Errors
    ///
    /// Another document, or one without steps.
    pub fn from_json(text: &str) -> Result<Catalog, String> {
        let doc: Value = serde_json::from_str(text)
            .map_err(|e| format!("testing-sheet-steps: not JSON ({e})"))?;
        if doc.get("schema").and_then(Value::as_str) != Some("testing-sheet-steps/1") {
            return Err("testing-sheet-steps: schema must be \"testing-sheet-steps/1\"".into());
        }
        let list = doc
            .get("steps")
            .and_then(Value::as_array)
            .ok_or("testing-sheet-steps: no steps")?;
        let mut steps = Vec::new();
        for s in list {
            let action = s
                .get("action")
                .and_then(Value::as_str)
                .ok_or("testing-sheet-steps: a step without action")?;
            let specs: Vec<Field> = s
                .get("fields")
                .and_then(Value::as_array)
                .map(|a| a.iter().filter_map(field).collect())
                .unwrap_or_default();
            steps.push(StepKind {
                action: action.to_owned(),
                engines: strings(s.get("engines")),
                fields: specs.iter().map(|f| f.name.clone()).collect(),
                specs,
            });
        }
        if steps.is_empty() {
            return Err("testing-sheet-steps: no steps".into());
        }
        let summaries = doc
            .get("types")
            .and_then(Value::as_object)
            .map(|m| {
                m.iter()
                    .filter_map(|(k, t)| Some((k.clone(), t.get("summary")?.as_str()?.to_owned())))
                    .collect()
            })
            .unwrap_or_default();
        Ok(Catalog {
            engines: strings(doc.get("engines")),
            steps,
            summaries,
        })
    }

    /// The names of the actions.
    #[must_use]
    pub fn actions(&self) -> Vec<&str> {
        self.steps.iter().map(|s| s.action.as_str()).collect()
    }

    /// The kind of a step: the first action of the catalog that is a field of it.
    #[must_use]
    pub fn kind_of(&self, step: &Map<String, Value>) -> Option<&StepKind> {
        self.steps.iter().find(|s| step.contains_key(&s.action))
    }
}

fn strings(v: Option<&Value>) -> Vec<String> {
    v.and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .filter_map(Value::as_str)
                .map(str::to_owned)
                .collect()
        })
        .unwrap_or_default()
}

fn field(v: &Value) -> Option<Field> {
    let by_engine = v
        .get("by_engine")
        .and_then(Value::as_object)
        .map(|m| {
            m.iter()
                .filter_map(|(k, t)| Some((k.clone(), t.as_str()?.to_owned())))
                .collect()
        })
        .unwrap_or_default();
    Some(Field {
        name: v.get("name")?.as_str()?.to_owned(),
        kind: v.get("type")?.as_str()?.to_owned(),
        required: v.get("required").and_then(Value::as_bool) == Some(true),
        min: v.get("min").and_then(Value::as_f64),
        max: v.get("max").and_then(Value::as_f64),
        values: strings(v.get("values")),
        by_engine,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_catalog_of_testing_nvim_reads() {
        let c = Catalog::pinned();
        let fill = c.steps.iter().find(|s| s.action == "fill").unwrap();
        assert_eq!(fill.fields, ["fill", "value", "model", "note"]);
        assert!(fill.field("value").unwrap().required);
        assert!(c.actions().contains(&"keys"));
        assert_eq!(c.engines, ["rpc", "pty", "browser", "webview", "desktop"]);
        let wait = c.steps.iter().find(|s| s.action == "wait").unwrap();
        let w = wait.field("wait").unwrap();
        assert_eq!((w.kind_in("rpc"), w.kind_in("desktop")), ("lua", "want"));
        let timeout = wait.field("timeout").unwrap();
        assert_eq!((timeout.min, timeout.max), (Some(1.0), Some(600_000.0)));
        let scheme = c.steps.iter().find(|s| s.action == "scheme").unwrap();
        assert_eq!(scheme.field("scheme").unwrap().values, ["light", "dark"]);
    }

    #[test]
    fn another_document_is_refused() {
        assert!(Catalog::from_json(r#"{"schema":"other/1","steps":[]}"#).is_err());
        assert!(Catalog::from_json("{").is_err());
    }
}
