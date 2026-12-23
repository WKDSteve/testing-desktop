//! The machines of the pool (`machines` route): which computers take runs of testing.nvim, whether they are awake,
//! what runs on them and how much they got done in the last seven days. Nothing of it is the hub's own: the hub
//! starts the engine's `testing machines --json` as a child and reads its one document of `testing-machines/1`.
//!
//! * read only and never a trigger: the argv is fixed (`machines --json`), a request names nothing. A phone reaches
//!   the route at the level `read` (`phone::DEVICE_ROUTES`). The engine never wakes a sleeping machine for a read, and
//!   the hub opens no listener and no connection of its own: it asks the engine, which knows the way;
//! * the page is never held up: the command has a time limit ([`LIMIT`]), a good answer is kept for a short while
//!   ([`FRESH`]) and a page that comes within that time gets it without a new start. When the engine fails after one
//!   good answer, the page gets that answer again, marked `stale`, with the time it was read;
//! * only the fields of the contract are passed on, with their lengths cut: a field the engine adds (an address, a
//!   user name) never reaches a page, whatever the engine writes.
//!
//! The answer is `{ "schema": 1, "kind": "hub.machines", "status", "fetched", "stale", "machines": [...] }`.
//! `status` is `ok`, or why there is no list: `unsupported` (an engine without the command), `timeout`,
//! `unavailable` (no engine) or `failed` (it gave no document). `fetched` is when the held list was read, in seconds
//! since 1970; the page shows it as a time of day.

use std::ffi::OsString;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use appkit_core::child::{self, Environment, Leftovers, ProcError, Run, Start};
use appkit_hub::{json_response, no_query};
use axum::extract::{RawQuery, State};
use axum::http::StatusCode;
use axum::response::Response;
use serde_json::{json, Map, Value};

use crate::routes::Shared;
use crate::sheetstep::StepProgram;

/// The contract of the document the engine prints.
pub const SCHEMA: &str = "testing-machines/1";

/// How long the command may take: a machine that sleeps or does not answer is the engine's to give up on, and the page
/// must not wait for it (less than the 30 seconds the hub gives a request).
pub const LIMIT: Duration = Duration::from_secs(8);

/// How long an answer is good for a page that asks again (a reload, a second window, a phone).
pub const FRESH: Duration = Duration::from_secs(15);

/// The most machines, last results and capabilities that are taken over.
const MAX_MACHINES: usize = 32;
const MAX_LAST: usize = 10;
const MAX_CAPABILITIES: usize = 16;
/// The longest text of a field.
const MAX_TEXT: usize = 80;
/// The largest document: far more than a pool of a few machines writes.
const MAX_OUTPUT: usize = 1024 * 1024;
const MAX_STDERR: usize = 1024 * 1024;

/// Why there is no list.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Problem {
    /// The hub has no engine.
    Unavailable,
    /// The engine does not know `testing machines` (it is older than the command) or gave another document.
    Unsupported,
    /// The time of [`LIMIT`] was up.
    Timeout,
    /// The engine could not be started or gave no document.
    Failed,
}

impl Problem {
    /// The word the page gets in `status`.
    #[must_use]
    pub fn word(self) -> &'static str {
        match self {
            Self::Unavailable => "unavailable",
            Self::Unsupported => "unsupported",
            Self::Timeout => "timeout",
            Self::Failed => "failed",
        }
    }
}

/// A list that was read: what the page shows and when it was read.
#[derive(Debug, Clone)]
struct Held {
    at: Instant,
    unix: u64,
    machines: Vec<Value>,
}

/// The ask of the machines: the program of the engine, the one list that is held, and the one command at a time.
pub struct Machines {
    program: Option<StepProgram>,
    cwd: std::path::PathBuf,
    limit: Duration,
    fresh: Duration,
    busy: tokio::sync::Mutex<()>,
    held: Mutex<Option<Held>>,
    /// Why the last start gave no list, with when: a page that asks again within [`FRESH`] is told the same.
    failed: Mutex<Option<(Instant, Problem)>>,
}

impl Machines {
    /// With the program of the engine (`None`: no engine, the answer says so).
    #[must_use]
    pub fn new(program: Option<StepProgram>) -> Self {
        Self {
            program,
            // Not a checkout, as for the steps of a release.
            cwd: std::env::temp_dir(),
            limit: LIMIT,
            fresh: FRESH,
            busy: tokio::sync::Mutex::new(()),
            held: Mutex::new(None),
            failed: Mutex::new(None),
        }
    }

    /// With other times (tests).
    #[must_use]
    pub fn with_times(mut self, limit: Duration, fresh: Duration) -> Self {
        self.limit = limit;
        self.fresh = fresh;
        self
    }

    /// The arguments after the engine's script: fixed, nothing of a request.
    #[must_use]
    pub fn args() -> Vec<OsString> {
        vec!["machines".into(), "--json".into()]
    }

    fn held(&self) -> Option<Held> {
        self.held
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
    }

    fn recent_failure(&self) -> Option<Problem> {
        let failed = self.failed.lock().unwrap_or_else(PoisonError::into_inner);
        failed
            .filter(|(at, _)| at.elapsed() < self.fresh)
            .map(|(_, p)| p)
    }

    /// The answer for a page: the held list when it is fresh, else a new read; after a failed read the held list again,
    /// marked stale.
    pub async fn answer(&self) -> Value {
        if let Some(held) = self.held().filter(|h| h.at.elapsed() < self.fresh) {
            return document(Some(&held), None);
        }
        if let Some(problem) = self.recent_failure() {
            return document(self.held().as_ref(), Some(problem));
        }
        // One command at a time: a page that comes while it runs waits for the same one.
        let _one = self.busy.lock().await;
        if let Some(held) = self.held().filter(|h| h.at.elapsed() < self.fresh) {
            return document(Some(&held), None);
        }
        if let Some(problem) = self.recent_failure() {
            return document(self.held().as_ref(), Some(problem));
        }
        match self.ask().await {
            Ok(machines) => {
                let held = Held {
                    at: Instant::now(),
                    unix: SystemTime::now()
                        .duration_since(UNIX_EPOCH)
                        .map_or(0, |d| d.as_secs()),
                    machines,
                };
                *self.held.lock().unwrap_or_else(PoisonError::into_inner) = Some(held.clone());
                *self.failed.lock().unwrap_or_else(PoisonError::into_inner) = None;
                document(Some(&held), None)
            }
            Err(problem) => {
                *self.failed.lock().unwrap_or_else(PoisonError::into_inner) =
                    Some((Instant::now(), problem));
                document(self.held().as_ref(), Some(problem))
            }
        }
    }

    async fn ask(&self) -> Result<Vec<Value>, Problem> {
        let Some(program) = &self.program else {
            return Err(Problem::Unavailable);
        };
        let start = Start::as_given("testing-hub machines", &program.program)
            .args(&program.args)
            .args(Self::args())
            .env(Environment::Only(program.env.clone()))
            .cwd(&self.cwd);
        let out = child::run(Run {
            start,
            stdin: Vec::new(),
            timeout: self.limit,
            max_stdout: MAX_OUTPUT,
            max_stderr: MAX_STDERR,
            leftovers: Leftovers::End,
        })
        .await
        .map_err(|error| match error {
            ProcError::Timeout(_) => Problem::Timeout,
            ProcError::Spawn(e) => {
                eprintln!("machines: the engine could not be started: {e}");
                Problem::Failed
            }
            ProcError::TooLarge { .. } | ProcError::Io(_) => Problem::Failed,
        })?;
        let parsed = parse(&out.stdout, out.code);
        if parsed == Err(Problem::Failed) {
            // one line for the log of the hub, never for a page
            let line = String::from_utf8_lossy(&out.stderr);
            let line = line.lines().find(|l| !l.trim().is_empty()).unwrap_or("");
            eprintln!(
                "machines: the engine gave no list (exit {:?}): {}",
                out.code,
                line.chars().take(200).collect::<String>()
            );
        }
        parsed
    }
}

/// The list in what the command printed: the document is the whole text or its last line. `Unsupported` is only the
/// wrong use of an engine that does not know the command: exit 2 (its usage on stderr) and nothing on stdout. Any other
/// end without a document (a Lua error, a broken list of machines) is `Failed`.
pub(crate) fn parse(out: &[u8], code: Option<i32>) -> Result<Vec<Value>, Problem> {
    let text = std::str::from_utf8(out).map_err(|_| Problem::Failed)?;
    // One line, as the engine writes it; a document over several lines is read whole.
    let doc = serde_json::from_str::<Value>(text.trim()).or_else(|_| {
        let line = text.lines().rev().find(|l| !l.trim().is_empty());
        serde_json::from_str::<Value>(line.unwrap_or_default())
    });
    let Ok(doc) = doc else {
        return Err(if code == Some(2) && text.trim().is_empty() {
            Problem::Unsupported
        } else {
            Problem::Failed
        });
    };
    if doc["schema"] != SCHEMA {
        return Err(Problem::Failed);
    }
    let Some(list) = doc["machines"].as_array() else {
        return Err(Problem::Failed);
    };
    // An id names a machine once: a second one of the same (also after the cut to MAX_TEXT) is left out.
    let mut seen = std::collections::HashSet::new();
    Ok(list
        .iter()
        .take(MAX_MACHINES)
        .filter_map(machine)
        .filter(|m| {
            m["id"]
                .as_str()
                .is_some_and(|id| seen.insert(id.to_owned()))
        })
        .collect())
}

/// A text of the contract: printable, one line, cut. `None` for what is no text or is empty.
fn text(value: &Value) -> Option<String> {
    let raw = value.as_str()?;
    let clean: String = raw
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .take(MAX_TEXT)
        .collect();
    let clean = clean.trim().to_owned();
    (!clean.is_empty()).then_some(clean)
}

/// A whole number that is not negative.
fn count(value: &Value) -> Option<u64> {
    value.as_u64().or_else(|| {
        // `12.0` of a writer that has only floats; nothing else is a count
        value
            .as_f64()
            .filter(|f| f.is_finite() && *f >= 0.0 && f.fract() == 0.0 && *f < 1e12)
            .map(|f| f as u64)
    })
}

fn put(map: &mut Map<String, Value>, key: &str, value: Option<Value>) {
    if let Some(value) = value {
        map.insert(key.to_owned(), value);
    }
}

/// One machine with the fields of `testing-machines/1` and no other. A machine without an id is none. An `state` the
/// page does not know is `unknown`.
fn machine(raw: &Value) -> Option<Value> {
    let id = text(&raw["id"])?;
    let mut out = Map::new();
    out.insert(
        "label".to_owned(),
        json!(text(&raw["label"]).unwrap_or_else(|| id.clone())),
    );
    out.insert("id".to_owned(), json!(id));
    let kind = text(&raw["kind"]).filter(|k| matches!(k.as_str(), "local" | "wsl" | "ssh"));
    put(&mut out, "kind", kind.map(Value::from));
    let state = text(&raw["state"])
        .filter(|s| matches!(s.as_str(), "online" | "asleep" | "offline" | "unknown"))
        .unwrap_or_else(|| "unknown".to_owned());
    out.insert("state".to_owned(), json!(state));
    put(&mut out, "checked", text(&raw["checked"]).map(Value::from));
    let caps: Vec<Value> = raw["capabilities"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(text)
        .take(MAX_CAPABILITIES)
        .map(Value::from)
        .collect();
    out.insert("capabilities".to_owned(), Value::Array(caps));
    put(&mut out, "slots", count(&raw["slots"]).map(Value::from));
    put(&mut out, "wake", raw["wake"].as_bool().map(Value::from));
    if raw["load"].is_object() {
        let mut load = Map::new();
        put(
            &mut load,
            "cpu_percent",
            count(&raw["load"]["cpu_percent"]).map(|n| json!(n.min(100))),
        );
        put(
            &mut load,
            "mem_free_mb",
            count(&raw["load"]["mem_free_mb"]).map(Value::from),
        );
        if !load.is_empty() {
            out.insert("load".to_owned(), Value::Object(load));
        }
    }
    if raw["current"].is_object() {
        let mut cur = Map::new();
        for key in ["what", "repo", "sha", "since"] {
            put(&mut cur, key, text(&raw["current"][key]).map(Value::from));
        }
        if !cur.is_empty() {
            out.insert("current".to_owned(), Value::Object(cur));
        }
    }
    if let Some(list) = raw["last"].as_array() {
        let last: Vec<Value> = list
            .iter()
            .take(MAX_LAST)
            .filter_map(|r| {
                let verdict = text(&r["verdict"])?;
                let mut row = Map::new();
                row.insert("verdict".to_owned(), json!(verdict));
                for key in ["repo", "sha", "at"] {
                    put(&mut row, key, text(&r[key]).map(Value::from));
                }
                put(
                    &mut row,
                    "duration_s",
                    count(&r["duration_s"]).map(Value::from),
                );
                Some(Value::Object(row))
            })
            .collect();
        out.insert("last".to_owned(), Value::Array(last));
    }
    if raw["stats"].is_object() {
        let mut stats = Map::new();
        for key in ["runs_7d", "busy_s_7d", "green_7d"] {
            put(&mut stats, key, count(&raw["stats"][key]).map(Value::from));
        }
        if !stats.is_empty() {
            out.insert("stats".to_owned(), Value::Object(stats));
        }
    }
    Some(Value::Object(out))
}

/// The document of the route: the held list (or none), and the word for why a new read gave none.
fn document(held: Option<&Held>, problem: Option<Problem>) -> Value {
    let status = problem.map_or("ok", Problem::word);
    json!({
        "schema": 1,
        "kind": "hub.machines",
        "status": status,
        "stale": problem.is_some() && held.is_some(),
        "fetched": held.map(|h| h.unix),
        "machines": held.map(|h| h.machines.clone()).unwrap_or_default(),
    })
}

/// `GET /api/testing/machines`: the machines of the pool. Always `200` with a document; why there is no list is in its
/// `status`, so that the page says it in a sentence instead of an error.
pub(crate) async fn route(State(st): State<Arc<Shared>>, RawQuery(query): RawQuery) -> Response {
    if let Some(response) = no_query(query.as_deref()) {
        return response;
    }
    let body = st.rt().machines.answer().await;
    json_response(StatusCode::OK, body.to_string(), None)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn doc(text: &str) -> Result<Vec<Value>, Problem> {
        parse(text.as_bytes(), Some(0))
    }

    #[test]
    fn the_argv_is_fixed_and_reads_only() {
        assert_eq!(Machines::args(), ["machines", "--json"]);
    }

    #[test]
    fn only_the_fields_of_the_contract_are_passed_on() {
        let list = doc(
            r#"{"schema":"testing-machines/1","machines":[{"id":"box1","label":"box1","kind":"ssh","state":"online",
            "addr":"192.0.2.10","user":"tester","mac":"02:00:00:00:00:01","capabilities":["linux","rust"],"slots":1,
            "wake":true,"load":{"cpu_percent":12,"mem_free_mb":4100,"host":"x"},
            "current":{"what":"ci commit","repo":"x.nvim","sha":"0123abcd","since":"2026-12-23T18:58:00Z","cmd":"rm"},
            "last":[{"repo":"x.nvim","sha":"0123abcd","verdict":"CLEAN","at":"t","duration_s":164,"path":"/home/x"}],
            "stats":{"runs_7d":12,"busy_s_7d":4200,"green_7d":11,"token":"s"}}]}"#,
        )
        .expect("a list");
        let text = serde_json::to_string(&list).expect("json");
        for leaked in [
            "192.0.2.10",
            "tester",
            "02:00",
            "/home/x",
            "\"rm\"",
            "token",
            "host",
        ] {
            assert!(!text.contains(leaked), "{leaked} in {text}");
        }
        assert_eq!(list[0]["stats"]["runs_7d"], 12);
        assert_eq!(list[0]["load"]["cpu_percent"], 12);
        assert_eq!(list[0]["last"][0]["duration_s"], 164);
    }

    #[test]
    fn a_state_the_page_does_not_know_is_unknown_and_a_missing_part_stays_missing() {
        let list = doc(
            r#"{"schema":"testing-machines/1","machines":[{"id":"a","state":"hibernating"},{"id":"b","state":"asleep"},{"label":"no id"}]}"#,
        )
        .expect("a list");
        assert_eq!(list.len(), 2, "a machine without an id is none");
        assert_eq!(list[0]["state"], "unknown");
        assert_eq!(list[0]["label"], "a");
        assert_eq!(list[1]["state"], "asleep");
        for part in ["load", "current", "last", "stats"] {
            assert!(list[1].get(part).is_none(), "{part}");
        }
    }

    #[test]
    fn texts_are_cut_and_numbers_are_sane() {
        let long = "x".repeat(500);
        let doc_text = format!(
            r#"{{"schema":"testing-machines/1","machines":[{{"id":"{long}","state":"online","load":{{"cpu_percent":900,"mem_free_mb":-5}},"stats":{{"runs_7d":"many"}}}}]}}"#
        );
        let list = doc(&doc_text).expect("a list");
        assert_eq!(list[0]["id"].as_str().map(str::len), Some(MAX_TEXT));
        assert_eq!(list[0]["load"]["cpu_percent"], 100);
        assert!(list[0]["load"].get("mem_free_mb").is_none());
        assert!(list[0].get("stats").is_none());
    }

    #[test]
    fn only_the_wrong_use_of_an_old_engine_is_unsupported_everything_else_is_failed() {
        // an engine without the command: its usage on stderr, nothing on stdout, exit 2
        assert_eq!(parse(b"", Some(2)), Err(Problem::Unsupported));
        // a Lua error, a crash, a broken list of machines: not "update testing.nvim"
        assert_eq!(parse(b"", Some(1)), Err(Problem::Failed));
        assert_eq!(parse(b"", None), Err(Problem::Failed));
        assert_eq!(parse(b"", Some(0)), Err(Problem::Failed));
        assert_eq!(
            parse(b"E5113: Lua chunk: boom\n", Some(2)),
            Err(Problem::Failed)
        );
        assert_eq!(doc("usage: testing <command>\n"), Err(Problem::Failed));
        assert_eq!(
            doc(r#"{"schema":"testing-export/1","machines":[]}"#),
            Err(Problem::Failed)
        );
        assert_eq!(
            doc(r#"{"schema":"testing-machines/1"}"#),
            Err(Problem::Failed)
        );
        assert_eq!(
            doc(r#"{"schema":"testing-machines/1","machines":[]}"#),
            Ok(vec![])
        );
    }

    #[test]
    fn an_id_names_a_machine_once_also_after_the_cut() {
        let long_a = format!("{}a", "x".repeat(MAX_TEXT));
        let long_b = format!("{}b", "x".repeat(MAX_TEXT));
        let text = format!(
            r#"{{"schema":"testing-machines/1","machines":[{{"id":"a"}},{{"id":"a","state":"online"}},{{"id":"{long_a}"}},{{"id":"{long_b}"}}]}}"#
        );
        let list = doc(&text).expect("a list");
        let ids: Vec<&str> = list.iter().filter_map(|m| m["id"].as_str()).collect();
        assert_eq!(ids.len(), 2, "{ids:?}");
        assert_eq!(list[0]["state"], "unknown", "the first one of an id stays");
    }

    #[tokio::test]
    async fn without_an_engine_the_answer_says_so_in_a_word() {
        let machines = Machines::new(None);
        let answer = machines.answer().await;
        assert_eq!(answer["status"], "unavailable");
        assert_eq!(answer["stale"], false);
        assert_eq!(answer["machines"], json!([]));
        assert!(answer["fetched"].is_null());
    }
}
