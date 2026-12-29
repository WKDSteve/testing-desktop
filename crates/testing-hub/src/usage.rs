//! How often the functions of a repository ran, for those no spec names (`usage` route). Nothing of it is the hub's
//! own: the hub starts the engine's `testing call usage --root=<root> --only=unnamed-strict` as a child and passes its
//! document of `testing-usage/1` on. The order of the functions, which spec names one and which machine watched it are
//! the engine's; the hub adds nothing up.
//!
//! * read only. A page names the key of a repository of the fleet and, for `usage/finding`, the id of a function of
//!   that document, which is handed over as the value of one `--finding=<id>`;
//! * the numbers are personal (names of machines, what ran on them): the PC only (`phone::DEVICE_ROUTES`), in no export;
//! * only the fields of the contract are passed on, at most [`MAX_FUNCTIONS`] functions of each `named_by`; how many
//!   were left out is said.
//!
//! The answer is `{ "schema": 1, "kind": "hub.usage", "status", "usage" }`. `status` is `ok`, or why there are no
//! counts: `no_data` (nothing was recorded, or runtime-analysis.nvim is not there), `unsupported` (an engine without
//! the command), `timeout`, `unavailable` (no engine) or `failed` (also without docmap.nvim, which the engine needs).
//! The page shows its section with `ok` alone.

use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};

use appkit_hub::{error_body, json_response};
use axum::body::Bytes;
use axum::extract::{RawQuery, State};
use axum::http::StatusCode;
use axum::response::Response;
use serde_json::{json, Map, Value};

use crate::engine::is_repo_key;
use crate::machines::{ask_engine, count, document_of, text, Asked, Problem};
use crate::routes::{repo_key, Shared};
use crate::sheetstep::StepProgram;
use crate::stepping::{object_of, root_of};

/// What `hello` of an engine says when it knows `call usage`.
pub const CAPABILITY: &str = "usage";

/// The contract of the document the engine prints.
pub const SCHEMA: &str = "testing-usage/1";

/// The contract of the finding of one function.
pub const FINDING_SCHEMA: &str = "testing-finding/1";

/// How long an answer may take, the wait for another ask included: the command reads the sources and the specs of the
/// repository, 35 to 45 seconds for one of this family on a busy machine (2026-12-29). With the question for the root
/// before it still less than the hub gives a request (`app::limits_for`); the page shows the section when it is there.
const LIMIT: Duration = Duration::from_secs(120);

/// The largest document: a repository of some thousand functions.
const MAX_OUTPUT: usize = 8 * 1024 * 1024;

/// The most functions passed on of each `named_by`; the engine writes the most used first.
pub const MAX_FUNCTIONS: usize = 200;

/// The most machines and the longest id or path of a function.
const MAX_MACHINES: usize = 32;
const MAX_ID: usize = 300;

/// The document of the engine cut to the contract, or `None`: it has no counts.
type Counts = Option<Value>;

/// Is this the id of a function as the page got it (`<module>#<name>`)? Whether there is one is the engine's to say.
fn is_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= MAX_ID && !id.chars().any(char::is_control)
}

/// The arguments after the engine's script; `finding` asks for the finding of one function instead of the counts.
#[must_use]
pub fn args(root: &Path, state_dir: Option<&Path>, finding: Option<&Finding>) -> Vec<OsString> {
    let flag = |name: &str, value: &Path| {
        let mut arg = OsString::from(name);
        arg.push(value);
        arg
    };
    let mut args: Vec<OsString> = vec!["call".into(), "usage".into(), flag("--root=", root)];
    if let Some(dir) = state_dir {
        args.push(flag("--state-dir=", dir));
    }
    match finding {
        None => args.push("--only=unnamed-strict".into()),
        Some(of) => {
            if let Some(areas) = &of.areas {
                args.push(flag("--areas=", areas));
            }
            args.push(format!("--finding={}", of.id).into());
        }
    }
    args
}

/// The function a finding is asked of, and the `areas.json` that says whether its repository is released.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Finding {
    pub id: String,
    pub areas: Option<PathBuf>,
}

/// The ask of the counts: one command at a time.
pub struct Usage {
    program: Option<StepProgram>,
    cwd: PathBuf,
    limit: Duration,
    busy: tokio::sync::Mutex<()>,
}

impl Usage {
    /// With the program of the engine (`None`: no engine, the answer says so).
    #[must_use]
    pub fn new(program: Option<StepProgram>) -> Self {
        Self {
            program,
            // Not a checkout, as for the machines.
            cwd: std::env::temp_dir(),
            limit: LIMIT,
            busy: tokio::sync::Mutex::new(()),
        }
    }

    async fn ask<T>(
        &self,
        args: Vec<OsString>,
        read: fn(&[u8], Option<i32>) -> Result<T, Problem>,
    ) -> Result<T, Problem> {
        let Some(program) = &self.program else {
            return Err(Problem::Unavailable);
        };
        let started = Instant::now();
        let _one = tokio::time::timeout(self.limit, self.busy.lock())
            .await
            .map_err(|_| Problem::Timeout)?;
        let what = Asked {
            label: "testing-hub usage",
            cwd: &self.cwd,
            limit: self.limit.saturating_sub(started.elapsed()),
            max_output: MAX_OUTPUT,
        };
        ask_engine(program, what, args, read).await
    }
}

/// A number that is not negative.
fn number(value: &Value) -> Option<Value> {
    value
        .as_f64()
        .filter(|f| f.is_finite() && *f >= 0.0)
        .map(Value::from)
}

/// The keys of the telemetry the engine found no function of, counted by its reason, and the calls behind them.
fn not_placed(raw: &Value) -> Value {
    let (mut no_module, mut not_in_source, mut ambiguous) = (0, 0, 0);
    for key in raw["keys"].as_array().into_iter().flatten() {
        match key["reason"].as_str() {
            Some("no-module") => no_module += 1,
            Some("ambiguous") => ambiguous += 1,
            // `module-not-in-map`, `function-not-in-map`, and a reason this hub does not know yet
            _ => not_in_source += 1,
        }
    }
    json!({
        "no_module": no_module,
        "not_in_source": not_in_source,
        "ambiguous": ambiguous,
        "calls_not_placed": count(&raw["calls"]).unwrap_or(0),
    })
}

fn machine(raw: &Value) -> Option<Value> {
    Some(json!({
        "name": text(&raw["host"])?,
        "from": text(&raw["from"])?,
        "to": text(&raw["to"])?,
        "sessions": count(&raw["sessions"])?,
        "keys": not_placed(&raw["unplaced"]),
    }))
}

fn function(raw: &Value) -> Option<Value> {
    // an id goes back to the engine as it is, so one that would have to be cut is none
    let id = raw["id"].as_str().filter(|id| is_id(id))?;
    let file = raw["file"].as_str().filter(|f| is_id(f))?;
    // `none`: its name is in no spec; `name`: it is, but no spec loads its module; else a spec covers it
    let named_by = match (
        raw["no_spec_names"].as_bool()?,
        raw["no_spec_loads_and_names"].as_bool()?,
    ) {
        (true, _) => "none",
        (false, true) => "name",
        (false, false) => return None,
    };
    let runs: Vec<Value> = raw["machines"]
        .as_array()?
        .iter()
        .take(MAX_MACHINES)
        .filter_map(|r| {
            let mut run = Map::new();
            run.insert("machine".to_owned(), json!(text(&r["host"])?));
            run.insert("calls".to_owned(), json!(count(&r["calls"])?));
            if let Some(n) = number(&r["per_session"]) {
                run.insert("per_session".to_owned(), n);
            }
            Some(Value::Object(run))
        })
        .collect();
    Some(json!({
        "id": id,
        "file": file,
        "line": count(&raw["line"])?,
        "name": text(&raw["name"])?,
        "named_by": named_by,
        "runs": runs,
    }))
}

/// The counts in what the command printed, cut to the contract.
///
/// # Errors
/// Why there is no document.
pub(crate) fn parse(out: &[u8], code: Option<i32>) -> Result<Counts, Problem> {
    let doc = document_of(out, code, SCHEMA)?;
    match doc["available"].as_bool() {
        Some(true) => {}
        Some(false) => return Ok(None),
        None => return Err(Problem::Failed),
    }
    let (Some(machines), Some(all)) = (doc["machines"].as_array(), doc["functions"].as_array())
    else {
        return Err(Problem::Failed);
    };
    let (mut none, mut name) = (0, 0);
    let functions: Vec<Value> = all
        .iter()
        .filter_map(function)
        .filter(|f| {
            let kept = if f["named_by"] == "none" {
                &mut none
            } else {
                &mut name
            };
            *kept += 1;
            *kept <= MAX_FUNCTIONS
        })
        .collect();
    // files of the telemetry that were not used, by their path in its folder; the reason may name one of the machine
    let unread: Vec<Value> = doc["skipped"]
        .as_array()
        .into_iter()
        .flatten()
        .take(MAX_MACHINES)
        .filter_map(|p| text(&p["file"]).map(Value::from))
        .collect();
    let machines: Vec<Value> = machines
        .iter()
        .take(MAX_MACHINES)
        .filter_map(machine)
        .collect();
    Ok(Some(json!({
        "machines": machines,
        "unread": unread,
        "omitted": {
            "none": usize::saturating_sub(none, MAX_FUNCTIONS),
            "name": usize::saturating_sub(name, MAX_FUNCTIONS),
        },
        "functions": functions,
    })))
}

/// The finding of one function, as the engine wrote it (scrubbed there): it leaves the page for another app.
pub(crate) fn parse_finding(out: &[u8], code: Option<i32>) -> Result<Value, Problem> {
    let doc = document_of(out, code, FINDING_SCHEMA)?;
    if doc["kind"] == "usage" {
        Ok(doc)
    } else {
        Err(Problem::Failed)
    }
}

fn answer(status: &str, usage: Counts) -> Response {
    json_response(
        StatusCode::OK,
        json!({ "schema": 1, "kind": "hub.usage", "status": status, "usage": usage }).to_string(),
        None,
    )
}

fn finding_answer(status: &str, finding: Option<Value>) -> Response {
    json_response(
        StatusCode::OK,
        json!({ "schema": 1, "kind": "hub.usage-finding", "status": status, "finding": finding })
            .to_string(),
        None,
    )
}

fn knows_usage(st: &Shared) -> bool {
    st.rt().status.capabilities.iter().any(|c| c == CAPABILITY)
}

/// `GET /api/testing/usage?key=<key>`: the counts of the functions no spec names, `200` with a word when there are none.
pub(crate) async fn route(State(st): State<Arc<Shared>>, RawQuery(query): RawQuery) -> Response {
    let key = match repo_key(query.as_deref()) {
        Ok(key) => key,
        Err(why) => return error_body(StatusCode::BAD_REQUEST, "bad_query", why),
    };
    if !knows_usage(&st) {
        return answer("unsupported", None);
    }
    let root = match root_of(&st, key).await {
        Ok(root) => root,
        Err(r) => return *r,
    };
    let rt = st.rt();
    let args = args(&root, rt.ask.state_dir.as_deref(), None);
    match rt.usage.ask(args, parse).await {
        Ok(Some(usage)) => answer("ok", Some(usage)),
        Ok(None) => answer("no_data", None),
        Err(problem) => answer(problem.word(), None),
    }
}

/// `POST /api/testing/usage/finding` `{ "key", "id" }`: the finding of one function of those counts, for a task. A POST
/// since the id holds signs a query of the hub does not take; it changes nothing. `refused`: the engine gives none (a
/// repository that is not released, a function that is gone).
pub(crate) async fn finding_route(State(st): State<Arc<Shared>>, body: Bytes) -> Response {
    let map = match object_of(&body) {
        Ok(map) => map,
        Err(r) => return *r,
    };
    let (Some(key), Some(id), 2) = (
        map.get("key").and_then(Value::as_str),
        map.get("id").and_then(Value::as_str),
        map.len(),
    ) else {
        return error_body(
            StatusCode::BAD_REQUEST,
            "bad_body",
            "the body takes key and id",
        );
    };
    if !is_repo_key(key) || !is_id(id) {
        return error_body(
            StatusCode::BAD_REQUEST,
            "bad_body",
            "not a key of the fleet or not the id of a function",
        );
    }
    if !knows_usage(&st) {
        return finding_answer("unsupported", None);
    }
    let root = match root_of(&st, key).await {
        Ok(root) => root,
        Err(r) => return *r,
    };
    let rt = st.rt();
    let of = Finding {
        id: id.to_owned(),
        areas: rt.ask.areas.clone(),
    };
    let args = args(&root, rt.ask.state_dir.as_deref(), Some(&of));
    match rt.usage.ask(args, parse_finding).await {
        Ok(finding) => finding_answer("ok", Some(finding)),
        // the engine knows the command, so its exit 2 is about the function or the repository
        Err(Problem::Unsupported) => finding_answer("refused", None),
        Err(problem) => finding_answer(problem.word(), None),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const EXAMPLE: &str = include_str!("../tests/fixtures/golden/usage.json");
    const NONE: &str = include_str!("../tests/fixtures/usage/example-unavailable.json");

    fn read(text: &str) -> Value {
        parse(text.as_bytes(), Some(0)).unwrap().unwrap()
    }

    #[test]
    fn the_example_of_the_engine_is_cut_to_what_the_page_shows_in_its_order() {
        let doc = read(EXAMPLE);
        let ids: Vec<&str> = doc["functions"]
            .as_array()
            .unwrap()
            .iter()
            .map(|f| f["id"].as_str().unwrap())
            .collect();
        // `demo.math#M.add` is covered: a spec loads its module and names it
        assert_eq!(
            ids,
            [
                "demo.math#M.sub",
                "demo.math#M.mul",
                "demo.math#M.helped",
                "demo.math#M.idle"
            ]
        );
        let named: Vec<&Value> = doc["functions"]
            .as_array()
            .unwrap()
            .iter()
            .map(|f| &f["named_by"])
            .collect();
        assert_eq!(named, ["name", "none", "name", "none"]);
        assert_eq!(
            doc["functions"][0]["runs"],
            json!([
                { "machine": "fixture-here", "calls": 6, "per_session": 1.5 },
                { "machine": "fixture-there", "calls": 80, "per_session": 40.0 },
            ])
        );
        assert_eq!(
            doc["machines"][0],
            json!({
                "name": "fixture-here", "from": "2026-10-01", "to": "2026-10-20", "sessions": 4,
                "keys": { "no_module": 1, "not_in_source": 2, "ambiguous": 1, "calls_not_placed": 24 },
            })
        );
        assert_eq!(
            doc["unread"],
            json!(["next/2026-11-30/demo.nvim.json", "there/raw/demo.nvim.json"])
        );
        assert_eq!(doc["omitted"], json!({ "none": 0, "name": 0 }));
    }

    #[test]
    fn no_counts_are_no_failure() {
        assert_eq!(parse(NONE.as_bytes(), Some(0)), Ok(None));
        // an engine without the command, one without docmap.nvim, a document of a later version
        assert_eq!(parse(b"", Some(2)), Err(Problem::Unsupported));
        assert_eq!(parse(b"", Some(3)), Err(Problem::Failed));
        let later = EXAMPLE.replace("testing-usage/1", "testing-usage/2");
        assert_eq!(parse(later.as_bytes(), Some(0)), Err(Problem::Failed));
    }

    #[test]
    fn the_first_functions_of_each_list_are_kept_and_the_others_counted() {
        let functions: Vec<Value> = (0..MAX_FUNCTIONS + 3)
            .flat_map(|i| {
                ["name", "none"].map(|by| {
                    json!({ "id": format!("m#{by}{i}"), "file": "lua/m.lua", "line": i, "name": "f",
                        "no_spec_names": by == "none", "no_spec_loads_and_names": true, "machines": [] })
                })
            })
            .collect();
        let doc = read(
            &json!({ "schema": SCHEMA, "available": true, "machines": [], "functions": functions })
                .to_string(),
        );
        assert_eq!(
            doc["functions"].as_array().map(Vec::len),
            Some(2 * MAX_FUNCTIONS)
        );
        assert_eq!(doc["omitted"], json!({ "none": 3, "name": 3 }));
    }

    #[test]
    fn an_id_is_one_value_of_one_argument() {
        let finding = Finding {
            id: "app.core#M:read --yes".to_owned(),
            areas: Some("a.json".into()),
        };
        assert_eq!(
            args(Path::new("r"), Some(Path::new("s")), Some(&finding)),
            [
                "call",
                "usage",
                "--root=r",
                "--state-dir=s",
                "--areas=a.json",
                "--finding=app.core#M:read --yes"
            ]
        );
        assert_eq!(
            args(Path::new("r"), None, None),
            ["call", "usage", "--root=r", "--only=unnamed-strict"]
        );
        for bad in ["", "a\nb", "a\0b", &"x".repeat(MAX_ID + 1)] {
            assert!(!is_id(bad), "{bad:?}");
        }
    }

    #[tokio::test]
    async fn the_wait_for_another_ask_counts_against_the_limit() {
        let mut usage = Usage::new(Some(StepProgram {
            program: "no-such-program".into(),
            args: Vec::new(),
            env: Vec::new(),
            cwd: None,
        }));
        usage.limit = Duration::from_millis(50);
        let _other = usage.busy.lock().await;
        // the guard: without the limit on the wait this would never answer
        let asked = tokio::time::timeout(Duration::from_secs(10), usage.ask(Vec::new(), parse));
        assert_eq!(asked.await, Ok(Err(Problem::Timeout)));
    }

    #[test]
    fn only_a_finding_of_this_kind_is_passed_on() {
        let doc = |kind: &str| json!({ "schema": FINDING_SCHEMA, "kind": kind }).to_string();
        assert!(parse_finding(doc("usage").as_bytes(), Some(0)).is_ok());
        assert_eq!(
            parse_finding(doc("lint").as_bytes(), Some(0)),
            Err(Problem::Failed)
        );
    }
}
