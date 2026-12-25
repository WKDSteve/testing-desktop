//! The CI state of named commits. Another app names them (`testing-desktop open --commits <repo>@<sha>[,…]`, from the
//! commits of a task in tasks-desktop), the page shows each with the state of its run, and asks for one at a time at
//! `GET ci/commit?key=<key of the fleet>&sha=<sha>`.
//!
//! The hub knows nothing of a commit itself: it asks the engine's `repo` with `sha` ([`CAPABILITY`]), which reads the
//! run of that commit from GitHub with the token of the hub. Read only, and throttled here: at most [`AT_ONCE`]
//! questions run side by side, and an answer is good for [`FRESH`]. For the PC only (`phone::DEVICE_ROUTES`).
//!
//! The answer is `{ "schema": 1, "kind": "hub.commit-ci", "status", "ci" }`. `status` is `ok`, `unknown_commit` (the
//! checkout does not know it), `not_asked` (this hub asks GitHub nothing) or `unsupported` (an older testing.nvim);
//! `ci` is there with `ok` alone: `state`, `sha`, `url` (of the run), `guard` and the state of each system in `os`.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};

use appkit_hub::{error_body, json_response, parse_query};
use axum::extract::{RawQuery, State};
use axum::http::StatusCode;
use axum::response::Response;
use serde_json::{json, Value};

use crate::answer::{engine_failure, engine_unavailable};
use crate::engine::{is_repo_key, Calls, EngineError};
use crate::routes::Shared;

/// What `hello` of an engine says when `repo` takes the commit `ci_remote` is about.
pub const CAPABILITY: &str = "remote_sha";

/// The most commits one link names.
pub const MAX_COMMITS: usize = 20;

/// The longest part of a link that names commits: with the pairing code before it well below what a browser is handed.
const MAX_FRAGMENT: usize = 1500;

/// How many commits are asked about side by side.
const AT_ONCE: usize = 2;

/// How long an answer is good for a page that asks again.
const FRESH: Duration = Duration::from_secs(60);

/// The most answers that are held.
const MAX_HELD: usize = 200;

/// Is this a commit as a task names it: 7 to 40 hex digits?
#[must_use]
pub fn is_sha(text: &str) -> bool {
    (7..=40).contains(&text.len()) && text.bytes().all(|b| b.is_ascii_hexdigit())
}

/// Is this the plain name of a repository, as the fleet names it?
fn is_repo_name(name: &str) -> bool {
    (1..=100).contains(&name.len())
        && name != "."
        && name != ".."
        && !name.starts_with('-')
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b'-'))
}

/// The commits another app asks to show (`open --commits`). The link only names them; the page finds their
/// repositories in the fleet and reads the state of each.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CommitsAsk {
    commits: Vec<(String, String)>,
}

impl CommitsAsk {
    /// From `<repo>@<sha>[,<repo>@<sha>…]`, the form of the field `commits` of a task.
    ///
    /// # Errors
    ///
    /// What is wrong with the list: a text for the person at the terminal.
    pub fn new(list: &str) -> Result<Self, String> {
        let ask = Self::parse(list, '@').ok_or_else(|| {
            format!(
                "--commits takes <repo>@<sha>[,<repo>@<sha>…], 1 to {MAX_COMMITS} commits of 7 to 40 hex digits, not {list:?}"
            )
        })?;
        if ask.fragment().len() > MAX_FRAGMENT {
            return Err("--commits is too long for a link: name fewer commits".to_owned());
        }
        Ok(ask)
    }

    fn parse(list: &str, between: char) -> Option<Self> {
        let commits = list
            .split(',')
            .map(|one| {
                let (repo, sha) = one.split_once(between)?;
                (is_repo_name(repo) && is_sha(sha)).then(|| (repo.to_owned(), sha.to_owned()))
            })
            .collect::<Option<Vec<_>>>()?;
        (commits.len() <= MAX_COMMITS).then_some(Self { commits })
    }

    /// The part of the fragment that names the commits, `&commits=<repo>:<sha>,…`: a link the browser is handed holds
    /// no `@`. Every byte of it is one a fragment carries as it is.
    #[must_use]
    pub fn fragment(&self) -> String {
        let list: Vec<String> = self
            .commits
            .iter()
            .map(|(repo, sha)| format!("{repo}:{sha}"))
            .collect();
        format!("&commits={}", list.join(","))
    }

    /// The commits a fragment part names, read back the way [`CommitsAsk::fragment`] writes them.
    #[must_use]
    pub fn read(tail: &str) -> Option<Self> {
        if tail.len() > MAX_FRAGMENT {
            return None;
        }
        Self::parse(tail.strip_prefix("commits=")?, ':')
    }
}

/// The throttle of the questions, and the answers of the last minute.
pub struct CommitCi {
    turns: tokio::sync::Semaphore,
    held: Mutex<HashMap<(String, String), (Instant, Value)>>,
}

impl Default for CommitCi {
    fn default() -> Self {
        Self {
            turns: tokio::sync::Semaphore::new(AT_ONCE),
            held: Mutex::default(),
        }
    }
}

impl CommitCi {
    fn held(&self, of: &(String, String)) -> Option<Value> {
        self.held
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .get(of)
            .filter(|(at, _)| at.elapsed() < FRESH)
            .map(|(_, ci)| ci.clone())
    }

    /// Drop every held answer: the hub itself just released a commit or started a run again, so they are old.
    pub(crate) fn forget(&self) {
        self.held
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clear();
    }

    fn keep(&self, of: (String, String), ci: Value) {
        let mut held = self.held.lock().unwrap_or_else(PoisonError::into_inner);
        held.retain(|_, (at, _)| at.elapsed() < FRESH);
        if held.len() < MAX_HELD {
            held.insert(of, (Instant::now(), ci));
        }
    }
}

/// What a page gets of `ci_remote`: only these fields, whatever the engine writes beside them.
fn cut(remote: &Value) -> Value {
    let state = |v: &Value| v["state"].as_str().map(str::to_owned);
    json!({
        "state": state(remote),
        "sha": remote["sha"].as_str(),
        "url": remote["run"]["url"].as_str(),
        "guard": remote["guard"].as_str(),
        "os": {
            "ubuntu": state(&remote["os"]["ubuntu"]),
            "windows": state(&remote["os"]["windows"]),
            "macos": state(&remote["os"]["macos"]),
        },
    })
}

/// Whether the engine answered about the commit that was asked for: git takes a short id for a branch or a tag of that
/// name first, and the runs of another commit must not stand at this one.
fn is_about(ci: &Value, sha: &str) -> bool {
    ci["sha"].as_str().is_none_or(|of| of.starts_with(sha))
}

fn answer(status: &str, ci: Option<Value>) -> Response {
    json_response(
        StatusCode::OK,
        json!({ "schema": 1, "kind": "hub.commit-ci", "status": status, "ci": ci }).to_string(),
        None,
    )
}

fn asked(query: Option<&str>) -> Result<(String, String), &'static str> {
    let mut q = parse_query(query, &["key", "sha"])?;
    let key = q.remove("key").ok_or("key is missing")?;
    let sha = q.remove("sha").ok_or("sha is missing")?;
    if !is_repo_key(&key) {
        return Err("key is not a key of the fleet");
    }
    if !is_sha(&sha) {
        return Err("sha is not a commit");
    }
    Ok((key, sha.to_ascii_lowercase()))
}

/// `GET /api/testing/ci/commit?key=<key>&sha=<sha>`.
pub(crate) async fn route(State(st): State<Arc<Shared>>, RawQuery(query): RawQuery) -> Response {
    let of = match asked(query.as_deref()) {
        Ok(of) => of,
        Err(why) => return error_body(StatusCode::BAD_REQUEST, "bad_query", why),
    };
    let rt = st.rt();
    let Some(engine) = &rt.engine else {
        return engine_unavailable(&rt);
    };
    let Some(request) = rt.ask.commit(&of.0, &of.1) else {
        return answer("not_asked", None);
    };
    if !rt.status.capabilities.iter().any(|c| c == CAPABILITY) {
        return answer("unsupported", None);
    }
    if let Some(ci) = rt.commit_ci.held(&of) {
        return answer("ok", Some(ci));
    }
    // never closed: a permit always comes
    let _turn = rt.commit_ci.turns.acquire().await;
    // a second page may have asked the same while this one waited
    if let Some(ci) = rt.commit_ci.held(&of) {
        return answer("ok", Some(ci));
    }
    match engine.call(Calls::Repo, Some(&request)).await {
        Ok(reply) => {
            let doc: Value = serde_json::from_str(&reply.text).unwrap_or(Value::Null);
            let remote = &doc["repo"]["ci_remote"];
            if !remote.is_object() {
                return error_body(
                    StatusCode::BAD_GATEWAY,
                    "engine_protocol",
                    "the engine said nothing about the commit",
                );
            }
            let ci = cut(remote);
            if !is_about(&ci, &of.1) {
                return answer("unknown_commit", None);
            }
            // GitHub did not answer: the next question asks again
            if ci["state"] != "unknown" {
                rt.commit_ci.keep(of, ci.clone());
            }
            answer("ok", Some(ci))
        }
        // The page takes the key from the fleet, so what the engine does not find is the commit.
        Err(EngineError::Failed { code: Some(2), .. }) => answer("unknown_commit", None),
        Err(error) => engine_failure(error),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn commits_are_named_as_a_task_names_them_and_read_back_from_the_link() {
        let ask = CommitsAsk::new("lib.nvim@abc1234,testing-desktop@ABCDEF1234").unwrap();
        assert_eq!(
            ask.fragment(),
            "&commits=lib.nvim:abc1234,testing-desktop:ABCDEF1234"
        );
        assert_eq!(CommitsAsk::read(&ask.fragment()[1..]), Some(ask));
    }

    #[test]
    fn a_list_of_another_form_is_refused_whole() {
        let many = vec!["a@abc1234"; MAX_COMMITS + 1].join(",");
        let long = vec![format!("{}@{}", "a".repeat(100), "b".repeat(40)); MAX_COMMITS].join(",");
        for bad in [
            "",
            "abc1234",
            "lib.nvim@",
            "lib.nvim@abc123",
            "lib.nvim@abc12345z",
            "lib.nvim:abc1234",
            "lib.nvim@abc1234,",
            "../x@abc1234",
            "..@abc1234",
            "--json@abc1234",
            "a b@abc1234",
            "a@abc1234&run=x",
            &many,
            &long,
        ] {
            assert!(CommitsAsk::new(bad).is_err(), "{bad:?}");
        }
        for bad in [
            "commits=",
            "commits=a@abc1234",
            "run=a:abc1234",
            "commits=a:abc1234&x=1",
        ] {
            assert!(CommitsAsk::read(bad).is_none(), "{bad:?}");
        }
    }

    #[test]
    fn an_answer_about_another_commit_is_none_about_this_one() {
        let of = |sha: Value| is_about(&json!({ "sha": sha }), "abc1234");
        assert!(of(json!("abc1234def")));
        assert!(!of(json!("def1234abc1234")));
        // no run, or no answer of GitHub: nothing is said about another one
        assert!(of(Value::Null));
    }

    #[test]
    fn only_the_fields_of_the_page_are_passed_on() {
        let ci = cut(&json!({
            "state": "failure", "sha": "abc", "note": "C:/Users/x", "guard": "refused",
            "run": { "url": "https://github.com/o/r/actions/runs/1", "event": "push" },
            "os": { "ubuntu": { "state": "success", "job": "secret" }, "windows": null },
        }));
        assert_eq!(
            ci,
            json!({
                "state": "failure", "sha": "abc", "guard": "refused",
                "url": "https://github.com/o/r/actions/runs/1",
                "os": { "ubuntu": "success", "windows": null, "macos": null },
            })
        );
    }
}
