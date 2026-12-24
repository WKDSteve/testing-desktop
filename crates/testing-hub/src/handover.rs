//! A finding handed to tasks-desktop, below `/api/testing/handover`. The page makes the intent (`wkd-intent/1`) and
//! puts it on the clipboard; the hub adds what a page cannot know or do:
//!
//! * `GET handover?key=<key of the fleet>`: is tasks-desktop installed and running on this machine, and which tasks
//!   name the findings of the repository already (`testing act --list --json --vault=<tasks_vault>`: the engine of
//!   testing asks the engine of the tasks for the ref `testing-finding:<fp>`; nothing is written back);
//! * `POST handover/open` `{ "task"?: "<area/slug>" }`: start `tasks-desktop open --intent` (its page opens at "Paste an
//!   intent"), or `open --task <id>` (its page opens at that task). A tasks-desktop that knows neither word is opened
//!   with `open` alone.
//!
//! The same way leads to rules-desktop, for the rule a finding names: `handover` also says whether rules-desktop is
//! installed, and `handover/open` `{ "rule": "<FAMILY-nn>" }` starts `rules-desktop open --rule <id>`.
//!
//! Both are for the PC only: no phone reaches them (`phone::DEVICE_ROUTES`). The hub opens a form or a view of
//! another app and never writes into a vault: the task is written by tasks-desktop, after the person saved its form.
//! The intent itself never passes the hub.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use appkit_core::child::{self, Start};
use appkit_core::family::{self, Member};
use appkit_core::launch::{self as starter, LaunchOpts, Window};
use appkit_hub::{error_body, json_response, parse_query, BoxFuture};
use axum::body::Bytes;
use axum::extract::{RawQuery, State};
use axum::http::StatusCode;
use axum::response::Response;
use serde_json::{json, Map, Value};

use crate::engine::is_repo_key;
use crate::launch::{is_task_id, LinksError};
use crate::routes::Shared;
use crate::stepping::root_of;

/// tasks-desktop in the family (appkit `family`): the name of its manifest and the prefix of its variables.
pub const TASKS_MEMBER: Member<'static> = Member {
    app: "tasks-desktop",
    env_prefix: "TASKS_DESKTOP",
};

/// rules-desktop in the family.
pub const RULES_MEMBER: Member<'static> = Member {
    app: "rules-desktop",
    env_prefix: "RULES_DESKTOP",
};

/// Is this the id of a rule as the rule sets write it (`LUA-01`, `NEW-48`): a family of capital letters and digits
/// that begins with a letter, `-`, one to four digits? A finding also names checks that are no rule (`luacheck`);
/// only this form is handed to rules-desktop.
#[must_use]
pub fn is_rule_id(id: &str) -> bool {
    let Some((family, number)) = id.split_once('-') else {
        return false;
    };
    (1..=20).contains(&family.len())
        && family.as_bytes()[0].is_ascii_uppercase()
        && family
            .bytes()
            .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit())
        && (1..=4).contains(&number.len())
        && number.bytes().all(|b| b.is_ascii_digit())
}

/// The most findings of a repository whose tasks are passed on, and the most tasks of one finding.
const MAX_FINDINGS: usize = 500;
const MAX_TASKS: usize = 20;
/// How long `help open` of tasks-desktop may take.
const HELP_LIMIT: Duration = Duration::from_secs(10);
/// The most bytes of that help that are read.
const HELP_BYTES: usize = 16 * 1024;

/// Is tasks-desktop on this machine?
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Presence {
    pub installed: bool,
    pub running: bool,
}

/// What a page of tasks-desktop is opened at.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Open {
    /// "Paste an intent".
    Intent,
    /// The task of this id (checked: [`is_task_id`]).
    Task(String),
    /// The rule of this id, in rules-desktop (checked: [`is_rule_id`]).
    Rule(String),
}

impl Open {
    /// The app that shows it.
    #[must_use]
    pub fn member(&self) -> Member<'static> {
        match self {
            Self::Intent | Self::Task(_) => TASKS_MEMBER,
            Self::Rule(_) => RULES_MEMBER,
        }
    }
}

/// What was opened: the place that was asked for, or only the page (a tasks-desktop that does not know the word).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Opened {
    Place,
    Page,
}

/// Why nothing was opened.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum OpenError {
    NotInstalled,
    /// For the log of the hub, never for the page.
    Failed(String),
}

/// tasks-desktop as this hub reaches it. The program's is [`FamilyTasks`]; a test brings its own.
pub trait TasksApp: Send + Sync {
    fn presence(&self) -> Presence;
    /// rules-desktop on this machine (it is reached the same way, for [`Open::Rule`]).
    fn rules_presence(&self) -> Presence {
        Presence {
            installed: false,
            running: false,
        }
    }
    fn open(&self, what: Open) -> BoxFuture<'_, Result<Opened, OpenError>>;
}

/// The words after the program for `what`, when its help names the word (`knows`); else `open` alone.
#[must_use]
pub fn open_args(what: &Open, help: &str) -> (Vec<String>, Opened) {
    let (word, rest): (&str, Option<&str>) = match what {
        Open::Intent => ("--intent", None),
        Open::Task(id) => ("--task", Some(id)),
        Open::Rule(id) => ("--rule", Some(id)),
    };
    // the word as a word of the help: `open --intent`, never a part of another one
    let knows = help
        .split(|c: char| c.is_whitespace() || matches!(c, '[' | ']' | '|' | ',' | '`'))
        .any(|w| w == word);
    if !knows {
        return (vec!["open".to_owned()], Opened::Page);
    }
    let mut args = vec!["open".to_owned(), word.to_owned()];
    args.extend(rest.map(str::to_owned));
    (args, Opened::Place)
}

/// tasks-desktop found by its manifest in the family folder of this machine, and started as hub-desktop starts an
/// app: its own program, a list of arguments, no shell.
pub struct FamilyTasks {
    vars: Box<VarsOf>,
}

/// The variables of a process: a name, its value as a path.
type VarsOf = dyn Fn(&str) -> Option<PathBuf> + Send + Sync;

impl FamilyTasks {
    /// With the variables of this process.
    #[must_use]
    pub fn system() -> Self {
        Self::with_vars(|name| std::env::var_os(name).map(PathBuf::from))
    }

    /// With the variables `vars` gives (a test names its own family folder).
    #[must_use]
    pub fn with_vars(vars: impl Fn(&str) -> Option<PathBuf> + Send + Sync + 'static) -> Self {
        Self {
            vars: Box::new(vars),
        }
    }

    fn look(&self, member: Member<'static>) -> family::FamilyApp {
        family::family_app(&|name| (self.vars)(name), member)
    }

    fn presence_of(&self, member: Member<'static>) -> Presence {
        let app = self.look(member);
        Presence {
            installed: app.installed,
            running: app.running,
        }
    }
}

/// What `<program> help open` prints, or nothing (an old program, one that does not answer in time). The program
/// gets no variable of this process: it only prints its help.
pub async fn help_of_open(program: &Path) -> String {
    let start = Start::new("testing-hub handover", program).args(["help", "open"]);
    let Ok(mut child) = child::spawn(&start) else {
        return String::new();
    };
    drop(child.take_stdin());
    let stdout = child.take_stdout();
    let out = tokio::spawn(crate::launch::read_capped(stdout, HELP_BYTES));
    let ended = tokio::select! {
        status = child.wait() => status.is_ok(),
        () = tokio::time::sleep(HELP_LIMIT) => {
            child.end().await;
            false
        }
    };
    let text = tokio::time::timeout(Duration::from_secs(2), out)
        .await
        .ok()
        .and_then(Result::ok)
        .unwrap_or_default();
    if ended {
        String::from_utf8_lossy(&text).into_owned()
    } else {
        String::new()
    }
}

impl TasksApp for FamilyTasks {
    fn presence(&self) -> Presence {
        self.presence_of(TASKS_MEMBER)
    }

    fn rules_presence(&self) -> Presence {
        self.presence_of(RULES_MEMBER)
    }

    fn open(&self, what: Open) -> BoxFuture<'_, Result<Opened, OpenError>> {
        Box::pin(async move {
            let app = self.look(what.member());
            let program = app
                .program
                .filter(|_| app.installed)
                .ok_or(OpenError::NotInstalled)?;
            let cwd = program
                .parent()
                .ok_or_else(|| OpenError::Failed("the program has no folder".to_owned()))?
                .to_path_buf();
            let help = help_of_open(&program).await;
            let (args, opened) = open_args(&what, &help);
            let args: Vec<&str> = args.iter().map(String::as_str).collect();
            let opts = LaunchOpts {
                cwd: &cwd,
                window: Window::Default,
            };
            starter::spawn(&program, &args, &opts).map_err(OpenError::Failed)?;
            Ok(opened)
        })
    }
}

/// Is this the fingerprint of a finding (hex digits, as the engine writes it)?
fn is_fp(fp: &str) -> bool {
    (8..=64).contains(&fp.len()) && fp.bytes().all(|b| b.is_ascii_hexdigit())
}

/// A status of a task as a plain word, else nothing.
fn status_word(v: &Value) -> Option<&str> {
    v.as_str().filter(|s| {
        (1..=20).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_lowercase() || b == b'-')
    })
}

/// The tasks of each finding in what `testing act --list --json` printed: a line of JSON per finding. Only what has
/// the form of a fingerprint and of a task id is passed on; a finding without a task is left out.
#[must_use]
pub fn links_of(out: &str) -> Map<String, Value> {
    let mut links: BTreeMap<String, Vec<Value>> = BTreeMap::new();
    for line in out.lines() {
        let Ok(doc) = serde_json::from_str::<Value>(line.trim()) else {
            continue;
        };
        let (Some(fp), Some(tasks)) = (doc["fp"].as_str(), doc["tasks"].as_array()) else {
            continue;
        };
        if !is_fp(fp) || (links.len() >= MAX_FINDINGS && !links.contains_key(fp)) {
            continue;
        }
        let found: Vec<Value> = tasks
            .iter()
            .filter_map(|t| {
                let id = t["id"].as_str().filter(|id| is_task_id(id))?;
                Some(json!({ "id": id, "status": status_word(&t["status"]) }))
            })
            .take(MAX_TASKS)
            .collect();
        if !found.is_empty() {
            links.entry(fp.to_owned()).or_default().extend(found);
        }
    }
    links
        .into_iter()
        .map(|(fp, mut tasks)| {
            tasks.truncate(MAX_TASKS);
            (fp, Value::Array(tasks))
        })
        .collect()
}

/// `GET /api/testing/handover?key=<key>`: `{ tasks_app: { installed, running } | null, rules_app: the same, links: { <fp>: [{ id,
/// status }] } | null, why: null | "no_vault" | "no_engine" | "busy" | "failed" }`. `links` is `null` when the hub
/// could not ask (then `why` says so): the page then shows no task and does not say there is none.
pub(crate) async fn state(State(st): State<Arc<Shared>>, RawQuery(query): RawQuery) -> Response {
    let key = match parse_query(query.as_deref(), &["key"]) {
        Ok(q) => match q.get("key").filter(|k| is_repo_key(k)) {
            Some(key) => key.clone(),
            None => {
                return error_body(StatusCode::BAD_REQUEST, "bad_key", "not a key of the fleet")
            }
        },
        Err(why) => return error_body(StatusCode::BAD_REQUEST, "bad_query", why),
    };
    let rt = st.rt();
    let said = |p: Presence| json!({ "installed": p.installed, "running": p.running });
    let tasks_app = rt.tasks_app.as_ref().map(|app| said(app.presence()));
    let rules_app = rt.tasks_app.as_ref().map(|app| said(app.rules_presence()));
    let answer = |links: Option<Map<String, Value>>, why: Option<&str>| {
        json_response(
            StatusCode::OK,
            json!({ "tasks_app": tasks_app, "rules_app": rules_app, "links": links, "why": why })
                .to_string(),
            None,
        )
    };
    if !rt.launch.has_vault() {
        return answer(None, Some("no_vault"));
    }
    if !rt.launch.available() {
        return answer(None, Some("no_engine"));
    }
    let root = match root_of(&st, &key).await {
        Ok(root) => root,
        Err(response) => return *response,
    };
    match rt.launch.task_links(&root).await {
        Ok(out) => answer(Some(links_of(&out)), None),
        Err(LinksError::Busy) => answer(None, Some("busy")),
        Err(LinksError::Unavailable) => answer(None, Some("no_engine")),
        Err(LinksError::Failed(detail)) => {
            eprintln!("handover: the engine named no tasks: {detail}");
            answer(None, Some("failed"))
        }
    }
}

/// `POST /api/testing/handover/open` with `{}`, `{ "task": id }` or `{ "rule": id }`: `200 { opened: "intent" | "task"
/// | "rule" | "page" }`, `400 bad_body | bad_task | bad_rule`, `404 not_installed`,
/// `502 open_failed`, `503 no_tasks_app` (this hub looks for no tasks-desktop).
pub(crate) async fn open(State(st): State<Arc<Shared>>, body: Bytes) -> Response {
    let bad = || error_body(StatusCode::BAD_REQUEST, "bad_body", "invalid request body");
    let Ok(Value::Object(map)) = serde_json::from_slice::<Value>(&body) else {
        return bad();
    };
    if map.len() > 1 || map.keys().any(|k| k != "task" && k != "rule") {
        return bad();
    }
    let what = match (map.get("task"), map.get("rule")) {
        (None, None) => Open::Intent,
        (Some(Value::String(id)), None) if is_task_id(id) => Open::Task(id.clone()),
        (None, Some(Value::String(id))) if is_rule_id(id) => Open::Rule(id.clone()),
        (Some(_), _) => {
            return error_body(StatusCode::BAD_REQUEST, "bad_task", "not the id of a task")
        }
        (None, Some(_)) => {
            return error_body(StatusCode::BAD_REQUEST, "bad_rule", "not the id of a rule")
        }
    };
    let app_name = what.member().app;
    let Some(app) = st.rt().tasks_app.clone() else {
        return error_body(
            StatusCode::SERVICE_UNAVAILABLE,
            "no_tasks_app",
            "this hub looks for no tasks-desktop",
        );
    };
    let word = match what {
        Open::Intent => "intent",
        Open::Task(_) => "task",
        Open::Rule(_) => "rule",
    };
    match app.open(what).await {
        Ok(opened) => {
            let opened = match opened {
                Opened::Place => word,
                Opened::Page => "page",
            };
            json_response(
                StatusCode::OK,
                json!({ "opened": opened }).to_string(),
                None,
            )
        }
        Err(OpenError::NotInstalled) => error_body(
            StatusCode::NOT_FOUND,
            "not_installed",
            &format!("{app_name} is not installed on this machine"),
        ),
        Err(OpenError::Failed(detail)) => {
            eprintln!("handover: {app_name} could not be started: {detail}");
            error_body(
                StatusCode::BAD_GATEWAY,
                "open_failed",
                &format!("{app_name} could not be started"),
            )
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const HELP: &str =
        "usage: tasks-desktop open [--phone [--no-window]] | [--intent] | [--task <area/slug>]\n";

    #[test]
    fn the_place_is_asked_for_only_when_the_help_of_the_program_names_the_word() {
        assert_eq!(
            open_args(&Open::Intent, HELP),
            (
                vec!["open".to_owned(), "--intent".to_owned()],
                Opened::Place
            )
        );
        assert_eq!(
            open_args(&Open::Task("a.nvim/b-c".to_owned()), HELP),
            (
                vec![
                    "open".to_owned(),
                    "--task".to_owned(),
                    "a.nvim/b-c".to_owned()
                ],
                Opened::Place
            )
        );
        // an older program, a help that names another word, no help at all
        for help in [
            "usage: tasks-desktop open [--phone]",
            "open --intentional",
            "",
        ] {
            assert_eq!(
                open_args(&Open::Intent, help),
                (vec!["open".to_owned()], Opened::Page),
                "{help:?}"
            );
            assert_eq!(
                open_args(&Open::Task("a/b".to_owned()), help),
                (vec!["open".to_owned()], Opened::Page),
                "{help:?}"
            );
        }
    }

    #[test]
    fn a_rule_goes_to_rules_desktop_and_only_in_the_form_of_a_rule_id() {
        assert_eq!(Open::Rule("LUA-01".to_owned()).member(), RULES_MEMBER);
        assert_eq!(Open::Intent.member(), TASKS_MEMBER);
        assert_eq!(
            open_args(
                &Open::Rule("LUA-01".to_owned()),
                "rules-desktop open\n  rules-desktop open --rule <id>"
            ),
            (
                vec!["open".to_owned(), "--rule".to_owned(), "LUA-01".to_owned()],
                Opened::Place
            )
        );
        assert_eq!(
            open_args(&Open::Rule("LUA-01".to_owned()), "rules-desktop open"),
            (vec!["open".to_owned()], Opened::Page)
        );
        for id in ["LUA-01", "NEW-48", "A-1", "TRISUPCASE-15", "K8S-0001"] {
            assert!(is_rule_id(id), "{id}");
        }
        for id in [
            "",
            "luacheck",
            "lua-01",
            "LUA-",
            "-01",
            "LUA-00001",
            "LUA-0a",
            "8K-01",
            "LUA_01",
            "LUA-01-02",
            "--rule",
            "LUA-01 ",
            "../x",
            "LUA/01",
            "ÄB-01",
        ] {
            assert!(!is_rule_id(id), "{id:?}");
        }
    }

    #[test]
    fn only_a_fingerprint_and_the_id_of_a_task_are_passed_on() {
        let out = [
            r#"{"fp":"0131da64ae656bac","kind":"case","title":"x","tasks":[{"id":"alpha.nvim/fix-it","status":"open"},{"id":"../escape","status":"open"},{"id":"alpha.nvim/odd","status":"A B"}]}"#,
            r#"{"fp":"87cb590a26d45ba9","kind":"case","title":"y","tasks":[]}"#,
            r#"{"fp":"not hex","tasks":[{"id":"alpha.nvim/no","status":"open"}]}"#,
            "note: a line that is no document",
            r#"{"fp":"aaaaaaaaaaaaaaaa","tasks":"none"}"#,
        ]
        .join("\n");
        let links = Value::Object(links_of(&out));
        assert_eq!(
            links,
            json!({ "0131da64ae656bac": [
                { "id": "alpha.nvim/fix-it", "status": "open" },
                { "id": "alpha.nvim/odd", "status": null },
            ] })
        );
        assert_eq!(links_of(""), Map::new());
    }

    #[test]
    fn the_tasks_of_a_finding_and_the_findings_are_bounded() {
        let many: Vec<Value> = (0..MAX_TASKS + 5)
            .map(|i| json!({ "id": format!("a/t{i}"), "status": "open" }))
            .collect();
        let mut out = json!({ "fp": "0131da64ae656bac", "tasks": many }).to_string();
        for i in 0..MAX_FINDINGS + 5 {
            out.push('\n');
            out.push_str(
                &json!({ "fp": format!("{i:016x}"), "tasks": [{ "id": "a/b", "status": "open" }] })
                    .to_string(),
            );
        }
        let links = links_of(&out);
        assert_eq!(
            links["0131da64ae656bac"].as_array().unwrap().len(),
            MAX_TASKS
        );
        assert_eq!(links.len(), MAX_FINDINGS);
    }

    #[test]
    fn without_a_manifest_tasks_desktop_is_not_installed_and_nothing_is_started() {
        let dir = appkit_scratch::Scratch::new("handover-family");
        let family = dir.path().to_path_buf();
        let app = FamilyTasks::with_vars(move |name| {
            (name == "APPKIT_FAMILY_DIR").then(|| family.clone())
        });
        assert_eq!(
            app.presence(),
            Presence {
                installed: false,
                running: false
            }
        );
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        assert_eq!(
            rt.block_on(app.open(Open::Intent)),
            Err(OpenError::NotInstalled)
        );
    }
}
