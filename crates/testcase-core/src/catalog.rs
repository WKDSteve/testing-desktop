//! The steps of a sheet and their fields, from the document `testing-sheet-steps/1` that `testing call steps` prints.
//! Read, not copied: the catalog of testing.nvim is the one source of the actions and of the order of their fields.

use serde_json::{Map, Value};

/// One action and its fields, in the catalog's order (`note` last).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StepKind {
    pub action: String,
    pub engines: Vec<String>,
    pub fields: Vec<String>,
}

/// The actions of a sheet, in the catalog's order.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Catalog {
    pub steps: Vec<StepKind>,
}

impl Catalog {
    /// Read the document `testing-sheet-steps/1`.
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
            let strings = |key: &str, name: Option<&str>| -> Vec<String> {
                s.get(key)
                    .and_then(Value::as_array)
                    .map(|a| {
                        a.iter()
                            .filter_map(|v| match name {
                                Some(n) => v.get(n).and_then(Value::as_str),
                                None => v.as_str(),
                            })
                            .map(str::to_owned)
                            .collect()
                    })
                    .unwrap_or_default()
            };
            steps.push(StepKind {
                action: action.to_owned(),
                engines: strings("engines", None),
                fields: strings("fields", Some("name")),
            });
        }
        if steps.is_empty() {
            return Err("testing-sheet-steps: no steps".into());
        }
        Ok(Catalog { steps })
    }

    /// The names of the actions.
    pub fn actions(&self) -> Vec<&str> {
        self.steps.iter().map(|s| s.action.as_str()).collect()
    }

    /// The kind of a step: the first action of the catalog that is a field of it.
    pub fn kind_of(&self, step: &Map<String, Value>) -> Option<&StepKind> {
        self.steps.iter().find(|s| step.contains_key(&s.action))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_catalog_of_testing_nvim_reads() {
        let c =
            Catalog::from_json(include_str!("../tests/fixtures/testing-sheet-steps.json")).unwrap();
        let fill = c.steps.iter().find(|s| s.action == "fill").unwrap();
        assert_eq!(fill.fields, ["fill", "value", "note"]);
        assert!(c.actions().contains(&"keys"));
    }

    #[test]
    fn another_document_is_refused() {
        assert!(Catalog::from_json(r#"{"schema":"other/1","steps":[]}"#).is_err());
        assert!(Catalog::from_json("{").is_err());
    }
}
