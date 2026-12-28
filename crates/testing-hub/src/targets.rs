//! The functions and classes of a repository a test can name (`targets` route). Nothing of it is the hub's own: the hub
//! starts the engine's `testing call targets --root=<root>` as a child and passes its document of `testing-targets/1`
//! on. What is a class, what is public and which specs name a function are the engine's; the hub parses no source.
//!
//! * read only. A page names the key of a repository of the fleet and nothing else;
//! * the command reads every source of the repository, which can take longer than a request may (the kit ends one after
//!   30 seconds). So it runs beside the request: an answer that is not there in time is `reading`, and the page asks
//!   again. One command at a time; a second ask for the same repository waits for the same one;
//! * nothing is kept: an answer that was given is dropped, the next ask reads the sources again;
//! * only the fields of the contract are passed on, at most [`MAX_TARGETS`] targets; how many were left out is said.
//!
//! The answer is `{ "schema": 1, "kind": "hub.targets", "status", "targets", "omitted" }`. `status` is `ok`, `reading`,
//! or why there is no list: `no_code` (the engine has nothing to read: no `lua/` folder, or no docmap.nvim),
//! `unsupported` (an engine without the command), `timeout`, `unavailable` (no engine) or `failed`.

use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use appkit_hub::{error_body, json_response};
use axum::extract::{RawQuery, State};
use axum::http::StatusCode;
use axum::response::Response;
use serde_json::{json, Map, Value};
use tokio::sync::watch;

use crate::machines::{ask_engine, count, document_of, text, Asked, Problem};
use crate::routes::{repo_key, Shared};
use crate::sheetstep::StepProgram;
use crate::stepping::root_of;

/// What `hello` of an engine says when it knows `call targets`.
pub const CAPABILITY: &str = "targets";

/// The contract of the document the engine prints.
pub const SCHEMA: &str = "testing-targets/1";

/// How long the command may take: about 9 ms a source file on a machine at rest, several times that on a busy one.
const LIMIT: Duration = Duration::from_secs(180);

/// How long one request waits for it. With the question for the root before it less than the 30 seconds of the kit.
const WAIT: Duration = Duration::from_secs(20);

/// The largest document: lib.nvim, the largest repository of the fleet, has 1.7 MB.
const MAX_OUTPUT: usize = 32 * 1024 * 1024;

/// The most targets passed on, and the most of each list of one target.
pub const MAX_TARGETS: usize = 20_000;
const MAX_LIST: usize = 500;
const MAX_ID: usize = 300;

/// The answer of the page cut to the contract, or `None`: there is no code to read.
type Listed = Option<Arc<Value>>;
type Outcome = Result<Listed, Problem>;

/// A command that was started and whose answer nobody got yet.
struct Reading {
    key: String,
    outcome: watch::Receiver<Option<Outcome>>,
}

/// The ask of the targets.
pub struct Targets {
    program: Option<StepProgram>,
    cwd: PathBuf,
    limit: Duration,
    wait: Duration,
    reading: Mutex<Option<Reading>>,
    busy: Arc<tokio::sync::Mutex<()>>,
}

impl Targets {
    /// With the program of the engine (`None`: no engine, the answer says so).
    #[must_use]
    pub fn new(program: Option<StepProgram>) -> Self {
        Self {
            program,
            // Not a checkout, as for the machines.
            cwd: std::env::temp_dir(),
            limit: LIMIT,
            wait: WAIT,
            reading: Mutex::default(),
            busy: Arc::default(),
        }
    }

    /// The targets of the repository `key`; `None`: the command still runs.
    async fn ask(&self, key: &str, args: Vec<OsString>) -> Option<Outcome> {
        let Some(program) = &self.program else {
            return Some(Err(Problem::Unavailable));
        };
        let mut mine = {
            let mut reading = self.reading.lock().unwrap_or_else(PoisonError::into_inner);
            match &*reading {
                Some(r) if r.key == key => r.outcome.clone(),
                _ => {
                    let outcome = self.start(program.clone(), args);
                    *reading = Some(Reading {
                        key: key.to_owned(),
                        outcome: outcome.clone(),
                    });
                    outcome
                }
            }
        };
        let outcome = match tokio::time::timeout(self.wait, mine.wait_for(Option::is_some)).await {
            Err(_) => return None,
            // the task ended without an answer (a panic): not known, and not asked for ever
            Ok(Err(_)) => Err(Problem::Failed),
            Ok(Ok(outcome)) => outcome.clone().unwrap_or(Err(Problem::Failed)),
        };
        let mut reading = self.reading.lock().unwrap_or_else(PoisonError::into_inner);
        if reading
            .as_ref()
            .is_some_and(|r| r.outcome.same_channel(&mine))
        {
            *reading = None;
        }
        Some(outcome)
    }

    fn start(&self, program: StepProgram, args: Vec<OsString>) -> watch::Receiver<Option<Outcome>> {
        let (tell, outcome) = watch::channel(None);
        let (cwd, limit, busy) = (self.cwd.clone(), self.limit, Arc::clone(&self.busy));
        tokio::spawn(async move {
            let _one = busy.lock().await;
            let what = Asked {
                label: "testing-hub targets",
                cwd: &cwd,
                limit,
                max_output: MAX_OUTPUT,
            };
            let result = ask_engine(&program, what, args, parse).await;
            tell.send_replace(Some(result));
        });
        outcome
    }
}

/// The arguments after the engine's script.
#[must_use]
pub fn args(root: &Path, state_dir: Option<&Path>) -> Vec<OsString> {
    let flag = |name: &str, value: &Path| {
        let mut arg = OsString::from(name);
        arg.push(value);
        arg
    };
    let mut args: Vec<OsString> = vec!["call".into(), "targets".into(), flag("--root=", root)];
    if let Some(dir) = state_dir {
        args.push(flag("--state-dir=", dir));
    }
    args
}

/// An id or a path: whole, since the page finds a member by it.
fn whole(value: &Value) -> Option<&str> {
    value
        .as_str()
        .filter(|s| !s.is_empty() && s.len() <= MAX_ID && !s.chars().any(char::is_control))
}

fn one_of(value: &Value, words: &[&str]) -> Option<Value> {
    value
        .as_str()
        .filter(|w| words.contains(w))
        .map(Value::from)
}

fn list(raw: &Value, item: impl Fn(&Value) -> Option<Value>) -> Vec<Value> {
    raw.as_array()
        .into_iter()
        .flatten()
        .take(MAX_LIST)
        .filter_map(item)
        .collect()
}

fn param(raw: &Value) -> Option<Value> {
    let mut out = Map::new();
    out.insert("name".to_owned(), json!(text(&raw["name"])?));
    out.insert(
        "optional".to_owned(),
        json!(raw["optional"].as_bool() == Some(true)),
    );
    if let Some(kind) = text(&raw["type"]) {
        out.insert("type".to_owned(), json!(kind));
    }
    Some(Value::Object(out))
}

fn spec(raw: &Value) -> Option<Value> {
    let mut out = Map::new();
    out.insert("file".to_owned(), json!(text(&raw["file"])?));
    if let Some(status) = one_of(&raw["last"]["status"], &["pass", "fail", "skip"]) {
        out.insert("status".to_owned(), status);
        out.insert(
            "stale".to_owned(),
            json!(raw["last"]["stale"].as_bool() == Some(true)),
        );
    }
    Some(Value::Object(out))
}

fn member(raw: &Value) -> Option<Value> {
    let mut out = Map::new();
    out.insert("name".to_owned(), json!(text(&raw["name"])?));
    out.insert("line".to_owned(), json!(count(&raw["line"])?));
    out.insert(
        "params".to_owned(),
        json!(list(&raw["params"], |p| text(p).map(Value::from))),
    );
    if let Some(id) = whole(&raw["target"]) {
        out.insert("target".to_owned(), json!(id));
    }
    Some(Value::Object(out))
}

fn target(raw: &Value) -> Option<Value> {
    let mut out = Map::new();
    let mut put = |name: &str, value: Option<Value>| {
        if let Some(value) = value {
            out.insert(name.to_owned(), value);
        }
    };
    put("id", Some(json!(whole(&raw["id"])?)));
    put("file", Some(json!(whole(&raw["file"])?)));
    put("module", Some(json!(whole(&raw["module"])?)));
    put("name", Some(json!(text(&raw["name"])?)));
    put("line", Some(json!(count(&raw["line"])?)));
    put(
        "kind",
        Some(one_of(&raw["kind"], &["function", "method", "class"])?),
    );
    put("public", Some(json!(raw["public"].as_bool()?)));
    put("params", Some(json!(list(&raw["params"], param))));
    put("specs", Some(json!(list(&raw["specs"], spec))));
    put("class", whole(&raw["class"]).map(Value::from));
    put(
        "role",
        one_of(&raw["role"], &["class", "object", "module", "type"]),
    );
    put(
        "reason",
        one_of(&raw["reason"], &["annotation", "index", "factory", "user"]),
    );
    put("constructor", whole(&raw["constructor"]).map(Value::from));
    if raw["extends"].is_array() {
        put(
            "extends",
            Some(json!(list(&raw["extends"], |p| text(p).map(Value::from)))),
        );
    }
    if raw["members"].is_array() {
        put("members", Some(json!(list(&raw["members"], member))));
    }
    Some(Value::Object(out))
}

/// The targets in what the command printed, cut to the contract. Exit 3 of the engine without a document: there is
/// nothing it could read (`docs/CLI.md` of testing.nvim).
///
/// # Errors
/// Why there is no document.
pub(crate) fn parse(out: &[u8], code: Option<i32>) -> Outcome {
    if code == Some(3) && out.trim_ascii().is_empty() {
        return Ok(None);
    }
    let doc = document_of(out, code, SCHEMA)?;
    let all = doc["targets"].as_array().ok_or(Problem::Failed)?;
    let targets: Vec<Value> = all.iter().take(MAX_TARGETS).filter_map(target).collect();
    Ok(Some(Arc::new(json!({
        "omitted": all.len() - targets.len(),
        "targets": targets,
    }))))
}

fn answer(status: &str, listed: Option<&Value>) -> Response {
    let part = |name: &str| listed.map_or(&Value::Null, |l| &l[name]);
    json_response(
        StatusCode::OK,
        json!({
            "schema": 1,
            "kind": "hub.targets",
            "status": status,
            "targets": part("targets"),
            "omitted": part("omitted"),
        })
        .to_string(),
        None,
    )
}

/// `GET /api/testing/targets?key=<key>`: the functions and classes of a repository, `200` with a word when there are
/// none, or not yet.
pub(crate) async fn route(State(st): State<Arc<Shared>>, RawQuery(query): RawQuery) -> Response {
    let key = match repo_key(query.as_deref()) {
        Ok(key) => key,
        Err(why) => return error_body(StatusCode::BAD_REQUEST, "bad_query", why),
    };
    let rt = st.rt();
    if !rt.status.capabilities.iter().any(|c| c == CAPABILITY) {
        return answer("unsupported", None);
    }
    let root = match root_of(&st, key).await {
        Ok(root) => root,
        Err(r) => return *r,
    };
    let args = args(&root, rt.ask.state_dir.as_deref());
    match rt.targets.ask(key, args).await {
        None => answer("reading", None),
        Some(Ok(Some(listed))) => answer("ok", Some(&listed)),
        Some(Ok(None)) => answer("no_code", None),
        Some(Err(problem)) => answer(problem.word(), None),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const EXAMPLE: &str = include_str!("../tests/fixtures/targets/example.json");

    fn read(text: &str) -> Arc<Value> {
        parse(text.as_bytes(), Some(0)).unwrap().unwrap()
    }

    #[test]
    fn the_document_of_the_engine_is_cut_to_what_the_page_shows() {
        let listed = read(EXAMPLE);
        let all = listed["targets"].as_array().unwrap();
        assert_eq!(listed["omitted"], 0);
        let of = |id: &str| all.iter().find(|t| t["id"] == id).unwrap();
        assert_eq!(
            of("app.math#M.add"),
            &json!({
                "id": "app.math#M.add", "file": "lua/app/math.lua", "module": "app.math", "name": "M.add",
                "line": 6, "kind": "function", "public": true,
                "params": [{ "name": "a", "type": "number", "optional": false }, { "name": "b", "type": "number", "optional": true }],
                "specs": [{ "file": "TESTS/math_spec.lua", "status": "pass", "stale": false }],
            })
        );
        let class = of("app.stack#App.Stack");
        assert_eq!(
            (&class["role"], &class["reason"], &class["constructor"]),
            (
                &json!("class"),
                &json!("index"),
                &json!("app.stack#Stack.new")
            )
        );
        assert_eq!(class["members"][1]["target"], "app.stack#Stack:pop");
        assert_eq!(of("app.stack#Stack:pop")["class"], "app.stack#App.Stack");
        assert!(
            !listed.to_string().contains("/home/"),
            "the root stays here"
        );
    }

    #[test]
    fn what_is_no_target_is_counted_and_not_passed_on() {
        let doc = json!({ "schema": SCHEMA, "targets": [
            { "id": "m#f", "file": "lua/m.lua", "module": "m", "name": "f", "line": 1, "kind": "function", "public": true, "role": "x", "extra": 1 },
            { "id": "m#g\n", "file": "lua/m.lua", "module": "m", "name": "g", "line": 2, "kind": "function", "public": true },
            { "id": "m#h", "file": "lua/m.lua", "module": "m", "name": "h", "line": 3, "kind": "macro", "public": true },
        ] });
        let listed = read(&doc.to_string());
        assert_eq!(listed["omitted"], 2);
        assert_eq!(
            listed["targets"],
            json!([{ "id": "m#f", "file": "lua/m.lua", "module": "m", "name": "f", "line": 1, "kind": "function", "public": true, "params": [], "specs": [] }])
        );
    }

    #[test]
    fn nothing_to_read_is_no_failure() {
        assert_eq!(parse(b"", Some(3)), Ok(None));
        assert_eq!(parse(b"", Some(2)), Err(Problem::Unsupported));
        assert_eq!(parse(b"", Some(1)), Err(Problem::Failed));
        let later = EXAMPLE.replace("testing-targets/1", "testing-targets/2");
        assert_eq!(parse(later.as_bytes(), Some(0)), Err(Problem::Failed));
    }

    #[tokio::test]
    async fn an_answer_that_takes_longer_is_reading_and_the_next_ask_gets_it_once() {
        let mut targets = Targets::new(Some(StepProgram {
            program: "no-such-program".into(),
            args: Vec::new(),
            env: Vec::new(),
            cwd: None,
        }));
        targets.wait = Duration::from_millis(30);
        let other = Arc::clone(&targets.busy).lock_owned().await;
        assert_eq!(targets.ask("a", Vec::new()).await, None);
        let first = targets
            .reading
            .lock()
            .unwrap()
            .as_ref()
            .unwrap()
            .outcome
            .clone();
        assert_eq!(targets.ask("a", Vec::new()).await, None);
        assert!(
            targets
                .reading
                .lock()
                .unwrap()
                .as_ref()
                .unwrap()
                .outcome
                .same_channel(&first),
            "the second ask waits for the same command"
        );
        drop(other);
        targets.wait = Duration::from_secs(10);
        assert_eq!(
            targets.ask("a", Vec::new()).await,
            Some(Err(Problem::Failed))
        );
        assert!(
            targets.reading.lock().unwrap().is_none(),
            "an answer that was given is dropped"
        );
    }
}
