//! The machines of the pool (`machines` route): which computers take runs of testing.nvim, whether they are awake,
//! what runs on them and how much they got done, and the single runs of a machine or a repository (`machines/runs`).
//! Nothing of it is the hub's own: the hub starts the engine's `testing machines --json` as a child and reads its one
//! document of `testing-machines/1` (`testing machines runs --json`: `testing-machine-runs/1`).
//!
//! * read only and never a trigger. What a request may say is a closed form: for `machines` one of the periods
//!   ([`PERIODS`]) and whether the machines are to be asked (`refresh=1`), for `machines/runs` an id, the name of a
//!   repository, a day and a cursor, each checked and handed over as the value of one `--name=value`. A phone reaches
//!   both at the level `read` (`phone::DEVICE_ROUTES`). The engine never wakes a sleeping machine for a read, and the
//!   hub opens no listener and no connection of its own: it asks the engine, which knows the way;
//! * without `days` the answer is the one of before the history: a phone app that is older asks like that. An engine
//!   that does not know `--history` is asked again without it, and the page shows the list without a history;
//! * the page is never held up: the command has a time limit ([`LIMIT`]), a good answer is kept for a short while
//!   ([`FRESH`]) and a page that comes within that time gets it without a new start. When the engine fails after one
//!   good answer, the page gets that answer again, marked `stale`, with the time it was read;
//! * only the fields of the contract are passed on, with their lengths cut: a field the engine adds (an address, a
//!   user name) never reaches a page, whatever the engine writes.
//!
//! The answer is `{ "schema": 1, "kind": "hub.machines", "status", "fetched", "stale", "machines": [...] }`.
//! `status` is `ok`, or why there is no list: `unsupported` (an engine without the command), `timeout`,
//! `unavailable` (no engine) or `failed` (it gave no document). `fetched` is when the held list was read, in seconds
//! since 1970; the page shows it as a time of day. Asked with `days`, it has `days`, and from an engine with a history
//! `tz`, `former` (machines that are no longer in the list) and `unknown` (runs that name no machine).

use std::collections::HashMap;
use std::ffi::OsString;
use std::path::Path;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use appkit_core::child::{self, Environment, Leftovers, ProcError, Run, Start};
use appkit_hub::{error_body, json_response, parse_query};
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

/// The same with a history: the engine reads the metrics of this computer beside asking the machines (4 to 8 s together
/// on a busy one with 10000 runs). The link of a phone gives up after 15 s.
pub const HISTORY_LIMIT: Duration = Duration::from_secs(13);

/// How long the engine waits for one machine then, in seconds; its own 8 s would leave no time for the history.
const PROBE_SECONDS: u8 = 4;

/// The contract of a page of runs.
pub const RUNS_SCHEMA: &str = "testing-machine-runs/1";

/// The periods a page may ask for, in days with today.
pub const PERIODS: [u16; 4] = [1, 7, 30, 90];

/// The runs of one page.
const RUNS_PER_PAGE: usize = 50;

/// How long an answer is good for a page that asks again (a reload, a second window, a phone).
pub const FRESH: Duration = Duration::from_secs(15);

/// The most machines, last results and capabilities that are taken over.
const MAX_MACHINES: usize = 32;
const MAX_LAST: usize = 10;
const MAX_CAPABILITIES: usize = 16;
/// The most repositories of a history, and the most words and sources beside it.
const MAX_REPOS: usize = 300;
const MAX_WORDS: usize = 8;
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
    /// Whether the machines themselves were asked for it.
    asked: bool,
    unix: u64,
    list: Listed,
}

/// The document of the engine, cut to the contract.
#[derive(Debug, Clone, Default, PartialEq)]
pub(crate) struct Listed {
    machines: Vec<Value>,
    former: Vec<Value>,
    unknown: Option<Value>,
    tz: Option<String>,
}

/// What a page asks of the list: the period of the history (`None`: no history, as before there was one), and whether
/// the machines are to be asked now.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Ask {
    pub days: Option<u16>,
    pub refresh: bool,
}

/// What a page asks of the runs: a machine or a repository, or both; each value was checked ([`RunsAsk::from_query`]).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct RunsAsk {
    machine: Option<String>,
    repo: Option<String>,
    day: Option<String>,
    cursor: Option<String>,
}

/// A name that is the value of one argument: letters, digits, `.`, `_` and `-`, not longer than a text of the page.
fn is_name(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= MAX_TEXT
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
}

/// `YYYY-MM-DD` in digits; whether there is such a day is the engine's to say.
fn is_day(value: &str) -> bool {
    value.len() == 10
        && value.bytes().enumerate().all(|(i, b)| match i {
            4 | 7 => b == b'-',
            _ => b.is_ascii_digit(),
        })
}

impl Ask {
    /// From a query: `days` is one of [`PERIODS`], `refresh` is `1` and only beside `days`.
    ///
    /// # Errors
    /// What is wrong with the query, in words.
    pub fn from_query(query: Option<&str>) -> Result<Self, &'static str> {
        let q = parse_query(query, &["days", "refresh"])?;
        let days = match q.get("days") {
            None => None,
            Some(text) => Some(
                PERIODS
                    .into_iter()
                    .find(|d| d.to_string() == *text)
                    .ok_or("not a period of the page")?,
            ),
        };
        let refresh = match q.get("refresh").map(String::as_str) {
            None => false,
            Some("1") if days.is_some() => true,
            Some(_) => return Err("refresh is 1 and stands beside days"),
        };
        Ok(Self { days, refresh })
    }

    fn args(self) -> Vec<OsString> {
        let mut args = Machines::args();
        if let Some(days) = self.days {
            args.push(format!("--history={days}").into());
            args.push(format!("--timeout={PROBE_SECONDS}").into());
        }
        if self.refresh {
            args.push("--refresh".into());
        }
        args
    }
}

impl RunsAsk {
    /// From a query: `machine` or `repo` must be there.
    ///
    /// # Errors
    /// What is wrong with the query, in words.
    pub fn from_query(query: Option<&str>) -> Result<Self, &'static str> {
        let mut q = parse_query(query, &["machine", "repo", "day", "cursor"])?;
        let ask = Self {
            machine: q.remove("machine"),
            repo: q.remove("repo"),
            day: q.remove("day"),
            cursor: q.remove("cursor"),
        };
        if ask.machine.is_none() && ask.repo.is_none() {
            return Err("a machine or a repository is missing");
        }
        if [&ask.machine, &ask.repo]
            .into_iter()
            .flatten()
            .any(|v| !is_name(v))
        {
            return Err("not the name of a machine or of a repository");
        }
        if ask.day.as_deref().is_some_and(|d| !is_day(d)) {
            return Err("not a day");
        }
        // the engine's own word, as long as the kit lets a value be
        if ask.cursor.as_deref().is_some_and(|c| c.contains('/')) {
            return Err("not a cursor");
        }
        Ok(ask)
    }

    fn args(&self) -> Vec<OsString> {
        let mut args: Vec<OsString> = vec!["machines".into(), "runs".into(), "--json".into()];
        args.push(format!("--limit={RUNS_PER_PAGE}").into());
        for (name, value) in [
            ("machine", &self.machine),
            ("repo", &self.repo),
            ("day", &self.day),
            ("cursor", &self.cursor),
        ] {
            if let Some(value) = value {
                args.push(format!("--{name}={value}").into());
            }
        }
        args
    }
}

/// The ask of the machines: the program of the engine, the list that is held per period, and the one command at a time.
pub struct Machines {
    program: Option<StepProgram>,
    cwd: std::path::PathBuf,
    limit: Duration,
    fresh: Duration,
    busy: tokio::sync::Mutex<()>,
    /// The runs have a turn of their own: a page of them does not wait until the machines were asked.
    runs_busy: tokio::sync::Mutex<()>,
    /// By period (`None`: without a history), so at most one more than [`PERIODS`].
    held: Mutex<HashMap<Option<u16>, Held>>,
    /// Why the last start gave no list, with when: a page that asks again within [`FRESH`] is told the same.
    failed: Mutex<HashMap<Option<u16>, (Instant, Problem)>>,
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
            runs_busy: tokio::sync::Mutex::new(()),
            held: Mutex::new(HashMap::new()),
            failed: Mutex::new(HashMap::new()),
        }
    }

    /// With other times (tests).
    #[must_use]
    pub fn with_times(mut self, limit: Duration, fresh: Duration) -> Self {
        self.limit = limit;
        self.fresh = fresh;
        self
    }

    /// The arguments after the engine's script without a history: fixed, nothing of a request.
    #[must_use]
    pub fn args() -> Vec<OsString> {
        vec!["machines".into(), "--json".into()]
    }

    fn held(&self, days: Option<u16>) -> Option<Held> {
        self.held
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .get(&days)
            .cloned()
    }

    fn recent_failure(&self, days: Option<u16>) -> Option<Problem> {
        let failed = self.failed.lock().unwrap_or_else(PoisonError::into_inner);
        failed
            .get(&days)
            .filter(|(at, _)| at.elapsed() < self.fresh)
            .map(|(_, p)| *p)
    }

    /// What is told without a start: a list that is fresh, or why the last start gave none.
    fn known(&self, ask: Ask) -> Option<Value> {
        if ask.refresh {
            return None;
        }
        let days = ask.days;
        let held = self.held(days);
        if held.as_ref().is_some_and(|h| h.at.elapsed() < self.fresh) {
            return Some(document(held.as_ref(), None, days));
        }
        let problem = self.recent_failure(days)?;
        Some(document(held.as_ref(), Some(problem), days))
    }

    /// The answer for a page: the held list when it is fresh, else a new read; after a failed read the held list again,
    /// marked stale. A page that asks for the machines to be asked always starts a read.
    pub async fn answer(&self, ask: Ask) -> Value {
        let days = ask.days;
        if let Some(answer) = self.known(ask) {
            return answer;
        }
        // One command at a time: a page that comes while it runs waits for the same one.
        let came = Instant::now();
        let _one = self.busy.lock().await;
        if ask.refresh {
            // A second page that wants the machines asked takes what the first one got while this one waited: two such
            // reads one after the other would be longer than the time the hub gives a request.
            let held = self.held(days);
            if held.as_ref().is_some_and(|h| h.asked && h.at >= came) {
                return document(held.as_ref(), None, days);
            }
        }
        if let Some(answer) = self.known(ask) {
            return answer;
        }
        match self.list(ask).await {
            Ok(list) => {
                let held = Held {
                    at: Instant::now(),
                    asked: ask.refresh,
                    unix: SystemTime::now()
                        .duration_since(UNIX_EPOCH)
                        .map_or(0, |d| d.as_secs()),
                    list,
                };
                let mut lists = self.held.lock().unwrap_or_else(PoisonError::into_inner);
                if ask.refresh {
                    // the lists of the other periods are from before the machines were asked
                    lists.clear();
                }
                lists.insert(days, held.clone());
                drop(lists);
                self.failed
                    .lock()
                    .unwrap_or_else(PoisonError::into_inner)
                    .remove(&days);
                document(Some(&held), None, days)
            }
            Err(problem) => {
                if !ask.refresh {
                    self.failed
                        .lock()
                        .unwrap_or_else(PoisonError::into_inner)
                        .insert(days, (Instant::now(), problem));
                }
                document(self.held(days).as_ref(), Some(problem), days)
            }
        }
    }

    async fn list(&self, ask: Ask) -> Result<Listed, Problem> {
        let limit = if ask.days.is_some() {
            self.limit.max(HISTORY_LIMIT)
        } else {
            self.limit
        };
        match self.ask(ask.args(), limit, parse).await {
            // an engine that lists the machines but keeps no history: the list as it always was
            Err(Problem::Unsupported) if ask.days.is_some() => {
                self.ask(Self::args(), self.limit, parse).await
            }
            other => other,
        }
    }

    /// A page of runs, read anew each time.
    pub async fn runs(&self, ask: &RunsAsk) -> Value {
        let _one = self.runs_busy.lock().await;
        let (status, (runs, next)) = match self.ask(ask.args(), self.limit, parse_runs).await {
            Ok(page) => ("ok", page),
            Err(problem) => (problem.word(), (Vec::new(), None)),
        };
        json!({ "schema": 1, "kind": "hub.machine-runs", "status": status, "runs": runs, "next": next })
    }

    async fn ask<T>(
        &self,
        args: Vec<OsString>,
        limit: Duration,
        read: fn(&[u8], Option<i32>) -> Result<T, Problem>,
    ) -> Result<T, Problem> {
        let Some(program) = &self.program else {
            return Err(Problem::Unavailable);
        };
        let what = Asked {
            label: "testing-hub machines",
            cwd: &self.cwd,
            limit,
            max_output: MAX_OUTPUT,
        };
        ask_engine(program, what, args, read).await
    }
}

/// How a read-only command of the engine is started ([`ask_engine`]).
pub(crate) struct Asked<'a> {
    /// Who asks, for the log of the hub.
    pub label: &'static str,
    pub cwd: &'a Path,
    pub limit: Duration,
    pub max_output: usize,
}

/// Start the engine's command line with `args`, within a time limit, and read its one document.
pub(crate) async fn ask_engine<T>(
    program: &StepProgram,
    what: Asked<'_>,
    args: Vec<OsString>,
    read: fn(&[u8], Option<i32>) -> Result<T, Problem>,
) -> Result<T, Problem> {
    let label = what.label;
    let start = Start::as_given(label, &program.program)
        .args(&program.args)
        .args(args)
        .env(Environment::Only(program.env.clone()))
        .cwd(what.cwd);
    let out = child::run(Run {
        start,
        stdin: Vec::new(),
        timeout: what.limit,
        max_stdout: what.max_output,
        max_stderr: MAX_STDERR,
        leftovers: Leftovers::End,
    })
    .await
    .map_err(|error| match error {
        ProcError::Timeout(_) => Problem::Timeout,
        ProcError::Spawn(e) => {
            eprintln!("{label}: the engine could not be started: {e}");
            Problem::Failed
        }
        ProcError::TooLarge { .. } | ProcError::Io(_) => Problem::Failed,
    })?;
    let parsed = read(&out.stdout, out.code);
    if matches!(parsed, Err(Problem::Failed)) {
        // one line for the log of the hub, never for a page
        let line = String::from_utf8_lossy(&out.stderr);
        let line = line.lines().find(|l| !l.trim().is_empty()).unwrap_or("");
        eprintln!(
            "{label}: the engine gave no document (exit {:?}): {}",
            out.code,
            line.chars().take(200).collect::<String>()
        );
    }
    parsed
}

/// The document of `schema` in what the command printed: the whole text or its last line. `Unsupported` is only the
/// wrong use of an engine that does not know the command: exit 2 (its usage on stderr) and nothing on stdout. Any other
/// end without a document (a Lua error, a broken list of machines) is `Failed`.
pub(crate) fn document_of(out: &[u8], code: Option<i32>, schema: &str) -> Result<Value, Problem> {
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
    if doc["schema"] != schema {
        return Err(Problem::Failed);
    }
    Ok(doc)
}

/// The list and what stands beside it.
pub(crate) fn parse(out: &[u8], code: Option<i32>) -> Result<Listed, Problem> {
    let doc = document_of(out, code, SCHEMA)?;
    let Some(list) = doc["machines"].as_array() else {
        return Err(Problem::Failed);
    };
    // An id names a machine once: a second one of the same (also after the cut to MAX_TEXT) is left out.
    let mut seen = std::collections::HashSet::new();
    let mut read = |list: &[Value]| -> Vec<Value> {
        list.iter()
            .take(MAX_MACHINES)
            .filter_map(machine)
            .filter(|m| {
                m["id"]
                    .as_str()
                    .is_some_and(|id| seen.insert(id.to_owned()))
            })
            .collect()
    };
    let machines = read(list);
    let former = doc["former"].as_array().map(|l| read(l));
    Ok(Listed {
        machines,
        former: former.unwrap_or_default(),
        unknown: history(&doc["unknown"]),
        tz: text(&doc["tz"]),
    })
}

/// A page of runs: the rows with the fields of the contract, and the cursor of the next page when it is one that a
/// request can bring back.
pub(crate) fn parse_runs(
    out: &[u8],
    code: Option<i32>,
) -> Result<(Vec<Value>, Option<String>), Problem> {
    let doc = document_of(out, code, RUNS_SCHEMA)?;
    let Some(list) = doc["runs"].as_array() else {
        return Err(Problem::Failed);
    };
    let runs = list
        .iter()
        .take(RUNS_PER_PAGE)
        .filter_map(|r| {
            let mut row = Map::new();
            row.insert("kind".to_owned(), json!(text(&r["kind"])?));
            for key in ["machine", "at", "repo", "sha", "verdict", "started_from"] {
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
    let next = doc["next"].as_str().filter(|c| {
        !c.is_empty()
            && c.len() <= 128
            && c.bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
    });
    Ok((runs, next.map(str::to_owned)))
}

/// The figures of a span: how many runs, how long, and how they ended.
fn figures(raw: &Value, out: &mut Map<String, Value>) {
    for key in ["runs", "partial_runs", "busy_s"] {
        put(out, key, count(&raw[key]).map(Value::from));
    }
    if raw["verdicts"].is_object() {
        let mut verdicts = Map::new();
        for key in ["green", "red", "other"] {
            put(
                &mut verdicts,
                key,
                count(&raw["verdicts"][key]).map(Value::from),
            );
        }
        out.insert("verdicts".to_owned(), Value::Object(verdicts));
    }
}

/// The rows of a list of the history, at most `most`, each named by the text of `name`.
fn rows(raw: &Value, name: &str, most: usize, more: &[&str]) -> Vec<Value> {
    raw.as_array()
        .into_iter()
        .flatten()
        .take(most)
        .filter_map(|r| {
            let mut row = Map::new();
            row.insert(name.to_owned(), json!(text(&r[name])?));
            for key in more {
                put(&mut row, key, text(&r[key]).map(Value::from));
            }
            figures(r, &mut row);
            Some(Value::Object(row))
        })
        .collect()
}

/// The history of a machine with the fields of the contract; `None` when there is none.
fn history(raw: &Value) -> Option<Value> {
    if !raw.is_object() {
        return None;
    }
    let mut out = Map::new();
    put(&mut out, "since", text(&raw["since"]).map(Value::from));
    let mut totals = Map::new();
    figures(&raw["totals"], &mut totals);
    out.insert("totals".to_owned(), Value::Object(totals));
    // one more than the longest period: the clock of the engine may be a day ahead
    let days = usize::from(PERIODS[PERIODS.len() - 1]) + 1;
    out.insert(
        "days".to_owned(),
        Value::Array(rows(&raw["days"], "day", days, &[])),
    );
    out.insert(
        "repos".to_owned(),
        Value::Array(rows(&raw["repos"], "repo", MAX_REPOS, &["last"])),
    );
    let sources = rows(&raw["sources"], "what", MAX_WORDS, &["state", "at"]);
    out.insert("sources".to_owned(), Value::Array(sources));
    let gaps: Vec<Value> = raw["gaps"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(text)
        .take(MAX_WORDS)
        .map(Value::from)
        .collect();
    out.insert("gaps".to_owned(), Value::Array(gaps));
    Some(Value::Object(out))
}

/// A text of the contract: printable, one line, cut. `None` for what is no text or is empty.
pub(crate) fn text(value: &Value) -> Option<String> {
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
pub(crate) fn count(value: &Value) -> Option<u64> {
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
    put(&mut out, "history", history(&raw["history"]));
    Some(Value::Object(out))
}

/// The document of the route: the held list (or none), and the word for why a new read gave none. What the history adds
/// stands only in an answer that was asked for one.
fn document(held: Option<&Held>, problem: Option<Problem>, days: Option<u16>) -> Value {
    let status = problem.map_or("ok", Problem::word);
    let mut doc = json!({
        "schema": 1,
        "kind": "hub.machines",
        "status": status,
        "stale": problem.is_some() && held.is_some(),
        "fetched": held.map(|h| h.unix),
        "machines": held.map(|h| h.list.machines.clone()).unwrap_or_default(),
    });
    if let Some(days) = days {
        doc["days"] = json!(days);
        if let Some(Held { list, .. }) = held {
            doc["tz"] = json!(list.tz);
            doc["former"] = json!(list.former);
            doc["unknown"] = json!(list.unknown);
        }
    }
    doc
}

/// `GET /api/testing/machines[?days=<1|7|30|90>[&refresh=1]]`: the machines of the pool, with `days` what ran on them
/// in that time. Always `200` with a document; why there is no list is in its `status`, so that the page says it in a
/// sentence instead of an error. A query of another form is `400`.
pub(crate) async fn route(State(st): State<Arc<Shared>>, RawQuery(query): RawQuery) -> Response {
    match Ask::from_query(query.as_deref()) {
        Ok(ask) => {
            let body = st.rt().machines.answer(ask).await;
            json_response(StatusCode::OK, body.to_string(), None)
        }
        Err(why) => error_body(StatusCode::BAD_REQUEST, "bad_query", why),
    }
}

/// `GET /api/testing/machines/runs?machine=<id>|repo=<name>[&day=<YYYY-MM-DD>][&cursor=<c>]`: the single runs, the
/// newest first, 50 to a page.
pub(crate) async fn runs_route(
    State(st): State<Arc<Shared>>,
    RawQuery(query): RawQuery,
) -> Response {
    match RunsAsk::from_query(query.as_deref()) {
        Ok(ask) => {
            let body = st.rt().machines.runs(&ask).await;
            json_response(StatusCode::OK, body.to_string(), None)
        }
        Err(why) => error_body(StatusCode::BAD_REQUEST, "bad_query", why),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parsed(out: &[u8], code: Option<i32>) -> Result<Vec<Value>, Problem> {
        parse(out, code).map(|l| l.machines)
    }

    fn doc(text: &str) -> Result<Vec<Value>, Problem> {
        parse(text.as_bytes(), Some(0)).map(|l| l.machines)
    }

    #[test]
    fn the_argv_is_fixed_and_reads_only() {
        assert_eq!(Machines::args(), ["machines", "--json"]);
        assert_eq!(Ask::default().args(), Machines::args());
        let month = Ask::from_query(Some("days=30&refresh=1")).unwrap();
        assert_eq!(
            month.args(),
            [
                "machines",
                "--json",
                "--history=30",
                "--timeout=4",
                "--refresh"
            ]
        );
    }

    #[test]
    fn a_query_says_only_what_the_routes_know() {
        assert_eq!(Ask::from_query(None), Ok(Ask::default()));
        for bad in [
            "days=2",
            "days=030",
            "days=",
            "days=-1",
            "refresh=1",
            "days=7&refresh=0",
            "days=7&days=30",
            "machine=box1",
            "days=7%20--refresh",
        ] {
            assert!(Ask::from_query(Some(bad)).is_err(), "{bad}");
        }
        let all = RunsAsk::from_query(Some(
            "machine=box1&repo=x.nvim&day=2026-01-10&cursor=12-a_b",
        ));
        assert_eq!(
            all.unwrap().args(),
            [
                "machines",
                "runs",
                "--json",
                "--limit=50",
                "--machine=box1",
                "--repo=x.nvim",
                "--day=2026-01-10",
                "--cursor=12-a_b"
            ]
        );
        let long = format!("machine={}", "x".repeat(MAX_TEXT + 1));
        for bad in [
            "",
            "day=2026-01-10",
            "cursor=1",
            "machine=../x",
            "repo=a/b",
            "machine=box1&day=today",
            "machine=box1&day=2026-01-1",
            "machine=box1&day=2026/01/10",
            "machine=box1&cursor=a/b",
            "machine=box1&limit=9000",
            "machine=box%201",
            "machine=box1&machine=box2",
            long.as_str(),
        ] {
            assert!(RunsAsk::from_query(Some(bad)).is_err(), "{bad}");
        }
    }

    #[test]
    fn the_history_and_the_runs_have_the_fields_of_the_contract_only() {
        let text = r#"{"schema":"testing-machines/1","tz":"+01:00","host":"secret-host","machines":[{"id":"box1","history":{
            "since":"2026-01-02","path":"/home/secret","totals":{"runs":3,"partial_runs":9,"busy_s":60,"verdicts":{"green":2,"red":1,"other":0,"x":"secret"}},
            "days":[{"day":"2026-01-10","runs":3,"busy_s":60,"verdicts":{"green":2},"user":"secret"},{"runs":1}],
            "repos":[{"repo":"x.nvim","runs":3,"last":"2026-01-10T11:02:00Z","root":"secret"}],
            "sources":[{"what":"here","state":"read","at":"t","addr":"secret"}],"gaps":["other-accounts",7]}}],
            "former":[{"id":"box1"},{"id":"old1","history":{"totals":{"runs":1}}}],"unknown":{"totals":{"runs":4}}}"#;
        let list = parse(text.as_bytes(), Some(0)).expect("a list");
        let all = format!("{list:?}");
        assert!(!all.contains("secret"), "{all}");
        let history = &list.machines[0]["history"];
        assert_eq!(history["totals"]["verdicts"]["red"], 1);
        assert_eq!(history["days"].as_array().map(Vec::len), Some(1));
        assert_eq!(history["repos"][0]["last"], "2026-01-10T11:02:00Z");
        assert_eq!(history["gaps"], json!(["other-accounts"]));
        assert_eq!(list.former.len(), 1, "box1 is in the list");
        assert_eq!(list.former[0]["id"], "old1");
        assert_eq!(list.unknown.as_ref().unwrap()["totals"]["runs"], 4);
        assert_eq!(list.tz.as_deref(), Some("+01:00"));

        // a real fleet has more than a hundred repositories: none is cut off
        let many: Vec<Value> = (0..150)
            .map(|i| json!({"repo": format!("r{i}"), "runs": 1}))
            .collect();
        let read = super::history(&json!({ "repos": many })).unwrap();
        assert_eq!(read["repos"].as_array().map(Vec::len), Some(150));

        let text = r#"{"schema":"testing-machine-runs/1","runs":[{"machine":"box1","at":"t","kind":"ci-commit","repo":"x.nvim",
            "sha":"0123","verdict":"clean","duration_s":212,"started_from":"desk","cmd":"secret","profile":"full"},{"repo":"y"}],"next":"a_b-1"}"#;
        let (runs, next) = parse_runs(text.as_bytes(), Some(0)).expect("a page");
        assert_eq!(
            runs,
            [
                json!({"machine":"box1","at":"t","kind":"ci-commit","repo":"x.nvim","sha":"0123","verdict":"clean","duration_s":212,"started_from":"desk"})
            ]
        );
        assert_eq!(next.as_deref(), Some("a_b-1"));
        let odd = text.replace("a_b-1", "a b&c");
        assert_eq!(parse_runs(odd.as_bytes(), Some(0)).unwrap().1, None);
        assert_eq!(parse_runs(b"", Some(2)), Err(Problem::Unsupported));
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
        assert_eq!(parsed(b"", Some(2)), Err(Problem::Unsupported));
        // a Lua error, a crash, a broken list of machines: not "update testing.nvim"
        assert_eq!(parsed(b"", Some(1)), Err(Problem::Failed));
        assert_eq!(parsed(b"", None), Err(Problem::Failed));
        assert_eq!(parsed(b"", Some(0)), Err(Problem::Failed));
        assert_eq!(
            parsed(b"E5113: Lua chunk: boom\n", Some(2)),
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
        let answer = machines.answer(Ask::default()).await;
        assert_eq!(answer["status"], "unavailable");
        assert_eq!(answer["stale"], false);
        assert_eq!(answer["machines"], json!([]));
        assert!(answer["fetched"].is_null());
    }
}
