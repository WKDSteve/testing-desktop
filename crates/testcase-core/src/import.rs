//! A test sheet (`*.sheet.lua`) whose steps are literals, as a case of the editor (`<id>.case.json`).
//!
//! The sheet is read with `sheet-read`, nothing of it runs. Its fields and steps become the fields and steps of the
//! case, in the canonical form. What the sheet computes (a step built by a helper, a list of steps from a loop, a field
//! from a call, the whole table) is not guessed: the import refuses the sheet and names every such place with its line.
//! The comment lines right above a step become its `note` when it has none.

use serde_json::{Map, Number, Value as Json};
use sheet_read::{Key, Steps, Table, Value};

use crate::canonical;
use crate::catalog::Catalog;

/// A place in the sheet and what is wrong there, or what the import left out.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Problem {
    /// The line in the sheet, from 1.
    pub line: usize,
    pub message: String,
}

impl std::fmt::Display for Problem {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "line {}: {}", self.line, self.message)
    }
}

/// A case made from a sheet.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Imported {
    /// The id of the sheet: the file is `<id>.case.json`.
    pub id: String,
    /// The case in the canonical form.
    pub text: String,
    /// What the import left out (a comment above a step that has a `note`).
    pub hints: Vec<Problem>,
}

/// The fields whose empty table is an object (`{}`), not a list.
const OBJECTS: &[&str] = &["files", "native_host", "live", "setup", "setup.opts"];

fn line_of(text: &str, at: usize) -> usize {
    text.as_bytes()[..at.min(text.len())]
        .iter()
        .filter(|&&b| b == b'\n')
        .count()
        + 1
}

fn first_line(s: &str) -> &str {
    s.lines().next().unwrap_or("").trim()
}

struct Ctx<'a> {
    text: &'a str,
    problems: Vec<Problem>,
}

impl Ctx<'_> {
    fn problem(&mut self, at: usize, message: String) {
        let line = line_of(self.text, at);
        self.problems.push(Problem { line, message });
    }

    fn number(&mut self, n: f64, at: usize, path: &str) -> Option<Json> {
        if n.fract() == 0.0 && n.abs() < 9_007_199_254_740_992.0 {
            #[allow(clippy::cast_possible_truncation)]
            return Some(Json::Number(Number::from(n as i64)));
        }
        match Number::from_f64(n) {
            Some(num) => Some(Json::Number(num)),
            None => {
                self.problem(at, format!("{path}: {n} is no number JSON can hold"));
                None
            }
        }
    }

    /// A value as JSON; `None` for `nil` (the field is left out) and for a value that is not a literal (named).
    fn value(&mut self, v: &Value, at: usize, path: &str) -> Option<Json> {
        match v {
            Value::Str(s) => Some(Json::String(s.clone())),
            Value::Num(n) => self.number(*n, at, path),
            Value::Bool(b) => Some(Json::Bool(*b)),
            Value::Nil => None,
            Value::Expr(text) => {
                self.problem(at, format!("{path} is computed: {}", first_line(text)));
                None
            }
            Value::Table(t) => self.table(t, path),
        }
    }

    fn table(&mut self, t: &Table, path: &str) -> Option<Json> {
        if t.fields.is_empty() {
            return Some(if OBJECTS.contains(&path) {
                Json::Object(Map::new())
            } else {
                Json::Array(Vec::new())
            });
        }
        let positional = t.fields.iter().all(|f| matches!(f.key, Key::Index(_)));
        if positional {
            let mut items = Vec::new();
            for (i, f) in t.fields.iter().enumerate() {
                let item_path = format!("{path}[{}]", i + 1);
                if f.key != Key::Index(i + 1) {
                    self.problem(f.span.start, format!("{item_path}: a list with a gap"));
                    return None;
                }
                match &f.value {
                    Value::Nil => {
                        self.problem(f.span.start, format!("{item_path}: nil in a list"));
                        return None;
                    }
                    v => items.push(self.value(v, f.span.start, &item_path)?),
                }
            }
            return Some(Json::Array(items));
        }
        let mut map = Map::new();
        for f in &t.fields {
            let name = match &f.key {
                Key::Name(n) | Key::Str(n) => n,
                Key::Index(_) => {
                    self.problem(
                        f.span.start,
                        format!("{path}: a table of named and listed values"),
                    );
                    return None;
                }
                Key::Expr(e) => {
                    self.problem(f.span.start, format!("{path}: a computed key [{e}]"));
                    return None;
                }
            };
            let field_path = if path.is_empty() {
                name.clone()
            } else {
                format!("{path}.{name}")
            };
            if let Some(v) = self.value(&f.value, f.span.start, &field_path) {
                map.insert(name.clone(), v);
            }
        }
        Some(Json::Object(map))
    }
}

/// The text of comment lines (`-- a`, `--a`) as one note.
fn note_of(comments: &[String]) -> String {
    comments
        .iter()
        .map(|c| c.trim_start().trim_start_matches('-').trim())
        .filter(|c| !c.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
}

/// Import the text of a sheet as a case. The problems name every place that is not data, by line.
pub fn from_sheet(text: &str, catalog: &Catalog) -> Result<Imported, Vec<Problem>> {
    let sheet = sheet_read::read(text).map_err(|e| {
        vec![Problem {
            line: line_of(text, e.at),
            message: e.message.clone(),
        }]
    })?;
    let mut ctx = Ctx {
        text,
        problems: Vec::new(),
    };
    if sheet.computed {
        ctx.problem(sheet.span.start, "the whole sheet is computed".into());
        return Err(ctx.problems);
    }
    let mut doc = Map::new();
    doc.insert("schema".into(), Json::String(crate::SCHEMA.into()));
    doc.insert("kind".into(), Json::String("case".into()));
    for f in &sheet.table.fields {
        let name = match &f.key {
            Key::Name(n) | Key::Str(n) => n,
            _ => {
                ctx.problem(f.span.start, "a field of the sheet without a name".into());
                continue;
            }
        };
        if name == "steps" {
            continue;
        }
        if name == "schema" || name == "kind" {
            ctx.problem(
                f.span.start,
                format!("{name} is a field of the case file, not of a sheet"),
            );
            continue;
        }
        if let Some(v) = ctx.value(&f.value, f.span.start, name) {
            doc.insert(name.clone(), v);
        }
    }
    let id = match doc.get("id").and_then(Json::as_str) {
        Some(id) => id.to_owned(),
        None => {
            ctx.problem(sheet.span.start, "the sheet has no id".into());
            String::new()
        }
    };
    // a sheet runs in rpc when it names no engine; a case says it
    doc.entry("engine")
        .or_insert_with(|| Json::String("rpc".into()));
    let mut steps = Vec::new();
    let mut hints = Vec::new();
    match &sheet.steps {
        Steps::Computed(expr) => {
            let at = sheet
                .table
                .fields
                .iter()
                .find(|f| f.key == Key::Name("steps".into()))
                .map_or(sheet.span.start, |f| f.span.start);
            ctx.problem(at, format!("the steps are computed: {}", first_line(expr)));
        }
        Steps::None => {}
        Steps::Listed(list) => {
            for (i, step) in list.iter().enumerate() {
                let n = i + 1;
                let table = match (&step.table, step.literal) {
                    (Some(t), true) => t,
                    _ => {
                        ctx.problem(
                            step.span.start,
                            format!("step {n} is computed: {}", first_line(&step.text)),
                        );
                        continue;
                    }
                };
                let Some(Json::Object(mut map)) = ctx.table(table, &format!("steps[{n}]")) else {
                    ctx.problem(step.span.start, format!("step {n} is no table of fields"));
                    continue;
                };
                let note = note_of(&step.comments);
                if !note.is_empty() {
                    if map.contains_key("note") {
                        hints.push(Problem {
                            line: line_of(text, step.span.start),
                            message: format!(
                                "step {n}: the comment above it is left out (the step has a note): {note}"
                            ),
                        });
                    } else {
                        map.insert("note".into(), Json::String(note));
                    }
                }
                steps.push(Json::Object(map));
            }
        }
    }
    doc.insert("steps".into(), Json::Array(steps));
    if !ctx.problems.is_empty() {
        return Err(ctx.problems);
    }
    Ok(Imported {
        id,
        text: canonical::encode(&doc, catalog),
        hints,
    })
}
