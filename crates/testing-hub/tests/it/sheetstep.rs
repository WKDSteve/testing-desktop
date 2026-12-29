//! A stepped run of a sheet from the page (`sheet-step`), against a stand-in for `testing sheets step`
//! (`tests/fixtures/fake-step.lua`, run by the real Neovim as the hub runs the engine: `TESTING_NVIM`, else the
//! `nvim` on the `PATH`; without one the tests say so and pass, unless `TESTING_HUB_REQUIRE_ENGINE=1`) and an engine
//! in the process that names the root of a repository for its key. Every command the hub writes reaches the child
//! as a line in `<root>/commands.txt`, so what the child saw is what is asserted.

use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};

use appkit_core::authn::{ManualClock, Secret, CODE_BYTES, TOKEN_BYTES};
use appkit_hub::engine::{CallFuture, Engine, EngineError, Method, Reply};
use appkit_hub::{HubStatus, Limits, RunningServer};
use appkit_scratch::Scratch;
use serde_json::{json, Value};
use testing_hub::engine::Ask;
use testing_hub::explainsend::SendProgram;
use testing_hub::sheetstep::{StepProgram, GRACE};
use testing_hub::Origins;

use crate::common;

use common::{get, post, session, Stream};

const FLEET: &str = include_str!("../fixtures/golden/fleet.json");
const HELLO: &str = include_str!("../fixtures/golden/hello.json");

/// The key of the one repository the engine of these tests knows.
const KEY: &str = "alpha.nvim-0123456789ab";

/// The root the engine names for `KEY`, and what the child leaves there.
struct Fixture {
    dir: Scratch,
}

impl Fixture {
    fn new() -> Self {
        let dir = Scratch::new("sheetstep");
        let sheets = dir.join("root").join("TESTS").join("sheets");
        std::fs::create_dir_all(&sheets).unwrap();
        for name in ["green", "ask", "ask2", "hang"] {
            std::fs::write(sheets.join(format!("{name}.sheet.lua")), "return {}\n").unwrap();
        }
        std::fs::write(sheets.join("README.md"), "not a sheet\n").unwrap();
        // A file of the root the child never names: the hub must not serve it.
        std::fs::write(dir.join("root").join("secret.png"), b"\x89PNG not reported").unwrap();
        Self { dir }
    }

    fn root(&self) -> PathBuf {
        self.dir.join("root")
    }

    /// The lines the child read on its stdin, in order.
    fn commands(&self) -> Vec<String> {
        std::fs::read_to_string(self.root().join("commands.txt"))
            .unwrap_or_default()
            .lines()
            .map(str::to_owned)
            .collect()
    }

    fn left(&self, name: &str) -> PathBuf {
        self.root().join(name)
    }
}

/// An engine in the process: `hello` and `fleet` as the golden documents, `repo` in the local form with the root
/// of the fixture for `KEY` and exit 2 for any other key.
struct RootEngine {
    root: PathBuf,
}

impl Engine for RootEngine {
    fn call<'a>(&'a self, method: Method, params: Option<&'a Value>) -> CallFuture<'a> {
        Box::pin(async move {
            let text = match method.as_str() {
                "hello" => HELLO.to_owned(),
                "fleet" => FLEET.to_owned(),
                "repo" => {
                    let params = params.cloned().unwrap_or(Value::Null);
                    assert_eq!(params["export"], false, "the local form is asked: {params}");
                    assert!(
                        params.get("areas").is_none() && params.get("github_token").is_none(),
                        "no data classes, no token: {params}"
                    );
                    if params["repo"] != KEY {
                        return Err(EngineError::Failed {
                            code: Some(2),
                            detail: "testing call: no repository below $TESTING_REPOS_ROOT"
                                .to_owned(),
                        });
                    }
                    json!({
                        "schema": "testing-export/1",
                        "kind": "repo",
                        "form": "local",
                        "repo": { "key": KEY, "name": "alpha.nvim", "root": self.root.display().to_string() },
                    })
                    .to_string()
                }
                other => panic!("the engine was asked {other}"),
            };
            Ok(Reply {
                kind: method.reply_kind().to_owned(),
                text: text.trim_end().to_owned(),
            })
        })
    }
}

/// The Neovim that runs the stand-in, or why there is none.
fn nvim() -> Result<PathBuf, String> {
    if let Some(path) = std::env::var_os("TESTING_NVIM") {
        return Ok(PathBuf::from(path));
    }
    let name = if cfg!(windows) { "nvim.exe" } else { "nvim" };
    std::env::var_os("PATH")
        .into_iter()
        .flat_map(|paths| std::env::split_paths(&paths).collect::<Vec<_>>())
        .map(|dir| dir.join(name))
        .find(|p| p.is_file())
        .ok_or_else(|| "no nvim on the PATH and no TESTING_NVIM".to_owned())
}

/// The program of the stand-in, or `None` after saying why (a failure in CI).
fn program_or_skip() -> Option<StepProgram> {
    match nvim() {
        Ok(nvim) => {
            let script = Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("tests")
                .join("fixtures")
                .join("fake-step.lua");
            let env: Vec<(OsString, OsString)> =
                ["PATH", "SystemRoot", "TEMP", "TMP", "HOME", "USERPROFILE"]
                    .iter()
                    .filter_map(|n| std::env::var_os(n).map(|v| (OsString::from(n), v)))
                    .collect();
            Some(StepProgram {
                program: nvim,
                args: ["--headless", "-u", "NONE", "-i", "NONE", "-n", "-l"]
                    .iter()
                    .map(OsString::from)
                    .chain(std::iter::once(script.into_os_string()))
                    .collect(),
                env,
                cwd: None,
            })
        }
        Err(why) => {
            assert!(
                std::env::var_os("TESTING_HUB_REQUIRE_ENGINE").is_none_or(|v| v != "1"),
                "TESTING_HUB_REQUIRE_ENGINE=1 and no Neovim: {why}"
            );
            eprintln!("skipped: {why}");
            None
        }
    }
}

struct Hub {
    server: RunningServer,
    token: String,
}

async fn start_hub(fx: &Fixture, program: Option<StepProgram>) -> Hub {
    start_hub_with(fx, program, None).await
}

/// A hub that can also send the request about a step (`explain_send`).
async fn start_hub_with(
    fx: &Fixture,
    program: Option<StepProgram>,
    explain_send: Option<SendProgram>,
) -> Hub {
    let control = Secret::generate(TOKEN_BYTES).unwrap();
    let server = testing_hub::start(testing_hub::Start {
        addr: "127.0.0.1:0".parse().unwrap(),
        limits: Limits::default(),
        clock: Arc::new(ManualClock::new()),
        pairing_ttl: Duration::from_secs(60),
        control_secret: control.clone(),
        instance: Secret::generate(CODE_BYTES).unwrap(),
        status: HubStatus {
            engine_ready: true,
            problem: None,
            capabilities: vec!["hello".into(), "fleet".into(), "repo".into()],
        },
        engine: Some(Arc::new(RootEngine { root: fx.root() }) as Arc<dyn Engine>),
        ask: Ask::default(),
        origins: Origins::default(),
        watch: None,
        step: program,
        tasks_vault: None,
        ui: testing_hub::ui::UiFiles::none(),
        warm: false,
        phone: None,
        rerun: None,
        login: None,
        tasks_app: None,
        explain_send,
    })
    .await
    .expect("the hub starts");
    let token = session(&server, &control).await;
    Hub { server, token }
}

fn route(name: &str) -> String {
    testing_hub::IDENTITY.route(name)
}

impl Hub {
    async fn get(&self, path: &str) -> appkit_testkit::wire::Reply {
        get(&self.server, path, Some(&self.token)).await
    }

    async fn post(&self, name: &str, body: &str) -> appkit_testkit::wire::Reply {
        post(&self.server, &route(name), Some(&self.token), body).await
    }

    async fn start(&self, sheet: &str) -> appkit_testkit::wire::Reply {
        self.post(
            "sheet-step/start",
            &json!({ "key": KEY, "sheet": sheet }).to_string(),
        )
        .await
    }

    async fn start_case(&self, file: &str) -> appkit_testkit::wire::Reply {
        self.post(
            "sheet-step/start",
            &json!({ "key": KEY, "case": file }).to_string(),
        )
        .await
    }

    /// A command to the run. One that sends the run on and names no stop gets the stop the run waits at, as a page
    /// that shows the run sends it (it waits for that stop first); a test of the stops names its own.
    async fn command(&self, mut body: Value) -> appkit_testkit::wire::Reply {
        let advances = matches!(
            body["command"].as_str(),
            Some("next" | "continue" | "until" | "answer")
        );
        if advances && body.get("stop").is_none() {
            body["stop"] = Value::from(self.stop().await);
        }
        self.post("sheet-step/command", &body.to_string()).await
    }

    /// The stop the run waits at, once it waits at one.
    async fn stop(&self) -> u64 {
        let end = Instant::now() + Duration::from_secs(15);
        loop {
            let state = self.state().await;
            if let Some(stop) = state["stop"].as_u64() {
                return stop;
            }
            assert!(Instant::now() < end, "the run waits at no stop: {state}");
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    }

    /// The stop after `stop`, once the run waits there.
    async fn stop_after(&self, stop: u64) -> u64 {
        let end = Instant::now() + Duration::from_secs(15);
        loop {
            let state = self.state().await;
            match state["stop"].as_u64() {
                Some(next) if next > stop => return next,
                _ => {}
            }
            assert!(Instant::now() < end, "no stop after {stop}: {state}");
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    }

    async fn state(&self) -> Value {
        let r = self.get(&route("sheet-step")).await;
        assert_eq!(r.status, 200, "{r:?}");
        r.json()
    }

    /// The state once `running` is false, within a patience.
    async fn ended(&self) -> Value {
        let end = Instant::now() + Duration::from_secs(15);
        loop {
            let state = self.state().await;
            if state["running"] == false {
                return state;
            }
            assert!(Instant::now() < end, "the run did not end: {state}");
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    }
}

/// The names of the events of a state, in order.
fn events(state: &Value) -> Vec<String> {
    state["events"]
        .as_array()
        .unwrap()
        .iter()
        .map(|e| e["event"].as_str().unwrap().to_owned())
        .collect()
}

/// Wait until a file is there.
async fn appears(path: &Path) {
    let end = Instant::now() + Duration::from_secs(15);
    while !path.exists() {
        assert!(Instant::now() < end, "{} did not appear", path.display());
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
}

#[tokio::test]
async fn the_sheets_of_a_repository_are_listed_by_name_and_nothing_else() {
    let fx = Fixture::new();
    let Some(program) = program_or_skip() else {
        return;
    };
    let hub = start_hub(&fx, Some(program)).await;
    let r = hub
        .get(&format!("{}?key={KEY}", route("sheet-step/sheets")))
        .await;
    assert_eq!(r.status, 200, "{r:?}");
    assert_eq!(r.json()["sheets"], json!(["ask", "ask2", "green", "hang"]));
    assert_eq!(r.json()["key"], KEY);
    assert!(
        !r.body
            .contains(&fx.root().display().to_string().replace('\\', "/"))
            && !r.body.contains(&fx.root().display().to_string()),
        "a path in the answer: {}",
        r.body
    );
    // Another key: the engine knows none. A query that is no key never reaches it.
    let gone = hub
        .get(&format!(
            "{}?key=gone.nvim-0123456789ab",
            route("sheet-step/sheets")
        ))
        .await;
    assert_eq!(gone.status, 404, "{gone:?}");
    for bad in ["", "?key=..", "?key=C:/td", "?root=x"] {
        let r = hub
            .get(&format!("{}{bad}", route("sheet-step/sheets")))
            .await;
        assert_eq!(r.status, 400, "{bad}: {r:?}");
    }
}

#[tokio::test]
async fn a_run_goes_step_by_step_and_its_lines_come_on_the_stream_without_a_path() {
    let fx = Fixture::new();
    let Some(program) = program_or_skip() else {
        return;
    };
    let hub = start_hub(&fx, Some(program)).await;
    let before = hub.state().await;
    assert_eq!(before["running"], false);
    assert_eq!(before["available"], true);
    assert!(before["session"].is_null());

    let mut stream = Stream::open(&hub.server, &route("events"), &hub.token).await;
    stream.until("event: hello").await;

    let started = hub.start("green").await;
    assert_eq!(started.status, 200, "{started:?}");
    let state = started.json();
    assert_eq!(state["running"], true);
    assert_eq!(state["sheet"], "green");
    assert_eq!(state["key"], KEY);
    // The answer comes with the first event; what follows comes on the stream.
    assert_eq!(events(&state)[0], "start");
    assert_eq!(
        state["events"][0]["steps"].as_array().map(Vec::len),
        Some(2)
    );
    // Nothing of the root reaches the page: `root` and `path` of `start` are taken out.
    let root_text = fx.root().display().to_string();
    for shown in [root_text.clone(), root_text.replace('\\', "/")] {
        assert!(!started.body.contains(&shown), "a path: {}", started.body);
    }
    assert!(state["events"][0].get("root").is_none());
    assert!(state["events"][0].get("path").is_none());
    stream.until(r#""event":"paused""#).await;

    // One step, as an `until` to the step after it: its picture is named as a yes, never as a file.
    let r = hub.command(json!({ "command": "until", "n": 2 })).await;
    assert_eq!(r.status, 200, "{r:?}");
    stream
        .until(r#""event":"step-after","image":true,"ms":5,"n":1"#)
        .await;
    assert!(!stream.seen.contains("evidence"), "{}", stream.seen);
    assert!(stream.seen.contains(r#""image":true"#), "{}", stream.seen);

    // A breakpoint, cleared again, and the last step: the lines the child reads are built by the hub.
    assert_eq!(
        hub.command(json!({ "command": "break", "n": 2 }))
            .await
            .status,
        200
    );
    // A page that reads the state now, after a reload, knows the breakpoint.
    assert_eq!(hub.state().await["events"][0]["breaks"], json!([2]));
    assert_eq!(
        hub.command(json!({ "command": "clear", "n": 2 }))
            .await
            .status,
        200
    );
    assert_eq!(hub.state().await["events"][0]["breaks"], json!([]));
    assert_eq!(hub.command(json!({ "command": "next" })).await.status, 200);
    let state = hub.ended().await;
    assert_eq!(
        events(&state),
        ["start", "size", "step-after", "step-after", "end"]
    );
    assert_eq!(state["events"][4]["status"], "pass");
    assert_eq!(state["events"][3]["screen"], json!(["~", "float", "~"]));
    assert_eq!(fx.commands(), ["until 2", "break 2", "clear 2", "next"]);
    // The stream carried every line, numbered, of this run.
    stream.until(r#""event":"end""#).await;
    assert!(
        stream.seen.contains(r#""seq":1,"session":1}"#),
        "{}",
        stream.seen
    );
    // A path inside a line of the engine is no path on the page either, in the state or on the stream.
    assert_eq!(
        state["events"][4]["snapshots"],
        json!(["screenshot <path>/TESTS/sheets/out/fake.80x24.png"])
    );
    let state_text = state.to_string();
    for shown in [root_text.clone(), root_text.replace('\\', "/")] {
        assert!(!state_text.contains(&shown), "a path: {state_text}");
        assert!(!stream.seen.contains(&shown), "a path: {}", stream.seen);
    }

    // The picture of step 1 is served by its step; a step without one, and a request that names a file, are not.
    let image = hub
        .get(&format!(
            "{}?size=80x24&n=1&kind=image",
            route("sheet-step/image")
        ))
        .await;
    assert_eq!(image.status, 200, "{image:?}");
    assert_eq!(image.header("content-type"), Some("image/png"));
    assert!(
        image.body.starts_with("\u{fffd}PNG") || image.body.starts_with("\u{89}PNG"),
        "{:?}",
        &image.body[..8]
    );
    for (query, status) in [
        ("size=80x24&n=2&kind=image", 404),
        ("size=80x24&n=1&kind=shot", 404),
        ("size=80x24&n=3&kind=image", 404),
        ("size=80x24&n=1&kind=secret", 400),
        ("size=80x24&n=1", 400),
        ("path=secret.png", 400),
        ("size=80x24&n=1&kind=image&path=secret.png", 400),
        ("size=../&n=1&kind=image", 400),
        ("", 400),
    ] {
        let r = hub
            .get(&format!("{}?{query}", route("sheet-step/image")))
            .await;
        assert_eq!(r.status, status, "{query}: {r:?}");
    }

    // A command after the end is refused; the state of the run that ended stays for the page.
    let late = hub.command(json!({ "command": "next", "stop": 2 })).await;
    assert_eq!(late.status, 409, "{late:?}");
    assert_eq!(hub.state().await["sheet"], "green");
}

#[tokio::test]
async fn a_second_run_is_refused_while_one_runs_and_abort_closes_the_childs_stdin() {
    let fx = Fixture::new();
    let Some(program) = program_or_skip() else {
        return;
    };
    let hub = start_hub(&fx, Some(program)).await;
    let r = hub.start("hang").await;
    assert_eq!(r.status, 200, "{r:?}");
    appears(&fx.left("started")).await;
    let again = hub.start("green").await;
    assert_eq!(again.status, 409, "{again:?}");
    assert_eq!(again.json()["error"]["code"], "busy");
    assert!(again.json()["error"]["message"]
        .as_str()
        .unwrap()
        .contains("hang"));
    // Abort: the child is told, its stdin closes, it sees its end and leaves nothing behind.
    let r = hub.command(json!({ "command": "abort" })).await;
    assert_eq!(r.status, 200, "{r:?}");
    appears(&fx.left("ended")).await;
    let state = hub.ended().await;
    assert_eq!(
        state["events"].as_array().unwrap().last().unwrap()["status"],
        "aborted"
    );
    assert_eq!(fx.commands(), ["abort"]);
    // And a run can start again.
    let next = hub.start("green").await;
    assert_eq!(next.status, 200, "{next:?}");
    assert_eq!(next.json()["session"], 2);
    hub.command(json!({ "command": "abort" })).await;
    hub.ended().await;
}

/// Two windows show the same stop, and `next` is pressed in both (or twice in one, before the first answer is back).
/// The child queues what it reads: without the stop in the command the second `next` would run the step after. A
/// stop takes one command that sends the run on.
#[tokio::test]
async fn a_stop_takes_one_next_and_the_second_from_another_window_runs_no_step() {
    let fx = Fixture::new();
    let Some(program) = program_or_skip() else {
        return;
    };
    let hub = start_hub(&fx, Some(program)).await;
    let mut stream = Stream::open(&hub.server, &route("events"), &hub.token).await;
    stream.until("event: hello").await;
    let r = hub.start("green").await;
    assert_eq!(r.status, 200, "{r:?}");
    // The stop comes with its number on the stream, and the state names it for a window that comes now.
    stream.until(r#""event":"paused""#).await;
    assert!(stream.seen.contains(r#""stop":1}"#), "{}", stream.seen);
    let first = hub.stop().await;
    assert_eq!(first, 1);

    // A command that names no stop, or another one, is not passed on.
    let none = hub
        .post(
            "sheet-step/command",
            &json!({ "command": "next" }).to_string(),
        )
        .await;
    assert_eq!(none.status, 400, "{none:?}");
    let other = hub.command(json!({ "command": "next", "stop": 2 })).await;
    assert_eq!(other.status, 409, "{other:?}");
    assert_eq!(other.json()["error"]["code"], "stale");
    // A question is not what the run waits for here: an answer is refused, and the stop still takes its command.
    let answer = hub
        .command(json!({ "command": "answer", "stop": first, "yes": true }))
        .await;
    assert_eq!(answer.status, 409, "{answer:?}");

    // Both windows say `next` for the stop they show.
    let one = hub
        .command(json!({ "command": "next", "stop": first }))
        .await;
    assert_eq!(one.status, 200, "{one:?}");
    // The answer says that the stop is taken, and so does the stream, for the other window.
    assert!(one.json()["stop"].is_null(), "{one:?}");
    stream.until(r#""event":"taken","stop":1"#).await;
    let two = hub
        .command(json!({ "command": "next", "stop": first }))
        .await;
    assert_eq!(two.status, 409, "{two:?}");
    assert_eq!(two.json()["error"]["code"], "stale");

    // Step 1 ran, and the run waits before step 2: the second `next` ran nothing.
    let second = hub.stop_after(first).await;
    assert_eq!(second, 2);
    let state = hub.state().await;
    assert_eq!(state["running"], true, "{state}");
    assert_eq!(
        events(&state),
        ["start", "size", "step-after", "paused"],
        "{state}"
    );
    assert_eq!(state["events"][3]["n"], 2);
    assert_eq!(fx.commands(), ["next"]);
    // What does not send the run on is free at any time: a breakpoint from the window that lost.
    let free = hub.command(json!({ "command": "break", "n": 2 })).await;
    assert_eq!(free.status, 200, "{free:?}");
    // An `until` the child would refuse is not passed on: the stop would be spent on it.
    for n in [1, 2, 3] {
        let r = hub
            .command(json!({ "command": "until", "stop": second, "n": n }))
            .await;
        assert_eq!(r.status, 400, "until {n}: {r:?}");
    }
    assert_eq!(hub.state().await["stop"], second);
    let r = hub
        .command(json!({ "command": "next", "stop": second }))
        .await;
    assert_eq!(r.status, 200, "{r:?}");
    let state = hub.ended().await;
    assert_eq!(
        state["events"].as_array().unwrap().last().unwrap()["status"],
        "pass"
    );
    assert!(state["stop"].is_null(), "{state}");
    assert_eq!(fx.commands(), ["next", "break 2", "next"]);
}

/// The serious case: a yes that comes late. Two windows show the first question, both say yes; the child goes
/// straight on to the second question and would read the queued yes as its answer. Nobody looked at that question.
#[tokio::test]
async fn an_answer_that_comes_late_does_not_answer_the_next_question() {
    let fx = Fixture::new();
    let Some(program) = program_or_skip() else {
        return;
    };
    let hub = start_hub(&fx, Some(program)).await;
    let r = hub.start("ask2").await;
    assert_eq!(r.status, 200, "{r:?}");
    let first = hub.stop().await;
    // A question takes an answer and nothing else.
    let next = hub
        .command(json!({ "command": "next", "stop": first }))
        .await;
    assert_eq!(next.status, 409, "{next:?}");
    let one = hub
        .command(json!({ "command": "answer", "stop": first, "yes": true }))
        .await;
    assert_eq!(one.status, 200, "{one:?}");
    let late = hub
        .command(json!({ "command": "answer", "stop": first, "yes": true }))
        .await;
    assert_eq!(late.status, 409, "{late:?}");
    assert_eq!(late.json()["error"]["code"], "stale");
    // The second question stands, unanswered, and is a stop of its own.
    let second = hub.stop_after(first).await;
    let state = hub.state().await;
    assert_eq!(state["running"], true, "{state}");
    let current = state["events"].as_array().unwrap().last().unwrap().clone();
    assert_eq!(current["event"], "ask", "{state}");
    assert_eq!(current["text"], "Is the level right?");
    assert_eq!(fx.commands(), ["answer yes"]);
    // The late yes again, still for the first question: no.
    let late = hub
        .command(json!({ "command": "answer", "stop": first, "yes": true }))
        .await;
    assert_eq!(late.status, 409, "{late:?}");
    let r = hub
        .command(json!({ "command": "answer", "stop": second, "yes": false }))
        .await;
    assert_eq!(r.status, 200, "{r:?}");
    let state = hub.ended().await;
    assert_eq!(
        state["events"].as_array().unwrap().last().unwrap()["status"],
        "fail"
    );
    assert_eq!(fx.commands(), ["answer yes", "answer no"]);
}

#[tokio::test]
async fn a_refusal_of_the_engine_is_the_answer_of_start_without_a_path() {
    let fx = Fixture::new();
    let Some(program) = program_or_skip() else {
        return;
    };
    let hub = start_hub(&fx, Some(program)).await;
    let r = hub.start("refused").await;
    assert_eq!(r.status, 422, "{r:?}");
    let error = r.json()["error"].clone();
    assert_eq!(error["code"], "refused");
    assert_eq!(error["exit"], 2);
    let message = error["message"].as_str().unwrap();
    assert!(message.contains("refused on the workstation"), "{message}");
    assert!(message.contains("<path>"), "{message}");
    assert!(!message.contains("sheetstep"), "{message}");
    // Nothing is left of it: no run, and the next start is free.
    assert!(hub.state().await["session"].is_null());
    let r = hub.start("green").await;
    assert_eq!(r.status, 200, "{r:?}");
    hub.command(json!({ "command": "abort" })).await;
    hub.ended().await;
}

#[tokio::test]
async fn a_question_waits_for_its_answer_and_the_text_goes_as_one_line() {
    let fx = Fixture::new();
    let Some(program) = program_or_skip() else {
        return;
    };
    let hub = start_hub(&fx, Some(program)).await;
    let r = hub.start("ask").await;
    assert_eq!(r.status, 200, "{r:?}");
    // The state names the question, for a page that comes now.
    let end = Instant::now() + Duration::from_secs(15);
    let state = loop {
        let state = hub.state().await;
        if events(&state).contains(&"ask".to_owned()) {
            break state;
        }
        assert!(Instant::now() < end, "{state}");
        tokio::time::sleep(Duration::from_millis(50)).await;
    };
    assert_eq!(
        state["events"].as_array().unwrap().last().unwrap()["text"],
        "Does it sound right?"
    );
    let r = hub
        .command(json!({ "command": "answer", "yes": false, "text": "  the sound stutters  " }))
        .await;
    assert_eq!(r.status, 200, "{r:?}");
    // The failed step pauses; `next` ends it.
    let end = Instant::now() + Duration::from_secs(15);
    loop {
        let state = hub.state().await;
        if events(&state).contains(&"paused".to_owned()) {
            break;
        }
        assert!(Instant::now() < end, "{state}");
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    hub.command(json!({ "command": "next" })).await;
    let state = hub.ended().await;
    assert_eq!(events(&state), ["start", "size", "step-after", "end"]);
    assert_eq!(state["events"][2]["status"], "fail");
    assert_eq!(state["events"][2]["reason"], "the sound stutters");
    assert_eq!(state["events"][3]["status"], "fail");
    assert_eq!(fx.commands(), ["answer no the sound stutters", "next"]);
}

/// `explain`: the page asks the run for the request an AI would get about a step. The child's answer comes on the
/// stream with the folder of the run taken out, is no part of what a later page is told, and the run stays where it
/// was. The hub sends nothing anywhere: all it did was write one line of its closed list to the child.
#[tokio::test]
async fn a_request_for_an_ai_is_built_by_the_child_and_only_shown() {
    let fx = Fixture::new();
    let Some(program) = program_or_skip() else {
        return;
    };
    let hub = start_hub(&fx, Some(program)).await;
    let mut stream = Stream::open(&hub.server, &route("events"), &hub.token).await;
    let r = hub.start("green").await;
    assert_eq!(r.status, 200, "{r:?}");
    stream.until("\"reason\":\"start\"").await;
    let r = hub
        .command(json!({ "command": "explain", "n": 1, "kind": "what" }))
        .await;
    assert_eq!(r.status, 200, "{r:?}");
    let seen = stream.until("\"event\":\"explain\"").await;
    let line = seen
        .lines()
        .find(|l| l.starts_with("data: ") && l.contains("\"event\":\"explain\""))
        .expect("the line of the request");
    let event: Value = serde_json::from_str(line.trim_start_matches("data: ")).unwrap();
    let event = &event["event"];
    assert_eq!(event["n"], 1);
    assert_eq!(event["kind"], "what");
    assert_eq!(event["system"], "You explain one step of a test sheet.");
    // The folder of the run is not in what the page gets.
    assert_eq!(
        event["prompt"],
        "Sheet fake.green\nsee <path>/TESTS/sheets/green.sheet.lua\nQuestion: what"
    );
    assert!(!seen.contains(&fx.root().display().to_string()), "{seen}");
    // The run stands where it stood, and a page that comes now is not told a request of before.
    let state = hub.state().await;
    assert_eq!(state["running"], true);
    assert_eq!(events(&state), ["start", "size", "paused"]);
    // What is not one of the three questions never reaches the child.
    for bad in [
        json!({ "command": "explain", "n": 1, "kind": "why" }),
        json!({ "command": "explain", "n": 1, "kind": "what", "text": "and send it" }),
        json!({ "command": "explain", "kind": "what" }),
    ] {
        let r = hub.command(bad.clone()).await;
        assert_eq!(r.status, 400, "{bad}: {r:?}");
    }
    hub.command(json!({ "command": "abort" })).await;
    hub.ended().await;
    assert_eq!(fx.commands(), ["explain 1 what", "abort"]);
}

#[tokio::test]
async fn what_is_not_a_command_of_the_list_never_reaches_the_child() {
    let fx = Fixture::new();
    let Some(program) = program_or_skip() else {
        return;
    };
    let hub = start_hub(&fx, Some(program)).await;
    // No run: a command is refused, whatever it is.
    let r = hub.command(json!({ "command": "next", "stop": 1 })).await;
    assert_eq!(r.status, 409, "{r:?}");
    let r = hub.start("green").await;
    assert_eq!(r.status, 200, "{r:?}");
    for bad in [
        json!({ "command": "retry" }),
        json!({ "command": "next; abort" }),
        json!({ "command": "answer", "yes": true, "text": "a\nabort" }),
        json!({ "command": "until", "n": "2" }),
        json!({ "command": "next", "n": 1 }),
        json!(["next"]),
        json!("next"),
    ] {
        let r = hub.command(bad.clone()).await;
        assert_eq!(r.status, 400, "{bad}: {r:?}");
    }
    let r = hub.post("sheet-step/command", "not json").await;
    assert_eq!(r.status, 400, "{r:?}");
    let r = hub
        .post(
            "sheet-step/start",
            &json!({ "key": KEY, "sheet": "../x" }).to_string(),
        )
        .await;
    assert_eq!(r.status, 400, "{r:?}");
    let r = hub
        .post(
            "sheet-step/start",
            &json!({ "key": "C:/td", "sheet": "green" }).to_string(),
        )
        .await;
    assert_eq!(r.status, 400, "{r:?}");
    let r = hub
        .post(
            "sheet-step/start",
            &json!({ "key": KEY, "sheet": "green", "root": "C:/" }).to_string(),
        )
        .await;
    assert_eq!(r.status, 400, "{r:?}");
    // A case names a file of a test case below TESTS/cases, and nothing else; never a sheet and a case at once.
    for (body, code) in [
        (
            json!({ "key": KEY, "case": "../green.case.json" }),
            "bad_case",
        ),
        (
            json!({ "key": KEY, "case": "green.module.json" }),
            "bad_case",
        ),
        (json!({ "key": KEY, "case": "green" }), "bad_case"),
        (
            json!({ "key": KEY, "case": "sub/green.case.json" }),
            "bad_case",
        ),
        (json!({ "key": KEY, "case": 1 }), "bad_case"),
        (
            json!({ "key": KEY, "sheet": "green", "case": "green.case.json" }),
            "bad_body",
        ),
        (json!({ "key": KEY }), "bad_sheet"),
    ] {
        let r = hub.post("sheet-step/start", &body.to_string()).await;
        assert_eq!(r.status, 400, "{body}: {r:?}");
        assert_eq!(r.json()["error"]["code"], code, "{body}");
    }
    hub.command(json!({ "command": "abort" })).await;
    hub.ended().await;
    assert_eq!(fx.commands(), ["abort"]);
}

/// A test case of the editor runs by the path of its file (so a sheet of the same name never runs in its place); the
/// state names the file, and nothing of the root reaches the page.
#[tokio::test]
async fn a_case_of_the_editor_runs_by_the_path_of_its_file() {
    let fx = Fixture::new();
    let Some(program) = program_or_skip() else {
        return;
    };
    let hub = start_hub(&fx, Some(program)).await;
    let started = hub.start_case("green.case.json").await;
    assert_eq!(started.status, 200, "{started:?}");
    let state = started.json();
    assert_eq!(state["sheet"], "green.case.json");
    assert_eq!(events(&state)[0], "start");
    let root_text = fx.root().display().to_string();
    for shown in [root_text.clone(), root_text.replace('\\', "/")] {
        assert!(!started.body.contains(&shown), "a path: {}", started.body);
    }
    let given = std::fs::read_to_string(fx.root().join("target.txt")).unwrap();
    assert_eq!(
        PathBuf::from(given),
        fx.root()
            .join("TESTS")
            .join("cases")
            .join("green.case.json")
    );
    hub.command(json!({ "command": "abort" })).await;
    hub.ended().await;
}

/// The time of the last life sign of the child, and whether it stops.
async fn heartbeat_stops(alive: &Path) {
    appears(alive).await;
    goes_quiet(alive, "the child still writes").await;
}

/// Past the grace the child is killed: its file (rewritten every 100 ms while it lives) stops changing. Not a fixed
/// wait: a loaded runner kills and reaps later, so this waits for a whole second without a change, up to a deadline
/// that a child nobody kills never meets.
async fn goes_quiet(alive: &Path, what: &str) {
    tokio::time::sleep(GRACE).await;
    let end = Instant::now() + Duration::from_secs(30);
    let mut last = std::fs::read_to_string(alive).unwrap();
    let mut since = Instant::now();
    loop {
        tokio::time::sleep(Duration::from_millis(100)).await;
        let now = std::fs::read_to_string(alive).unwrap_or_default();
        if now != last {
            last = now;
            since = Instant::now();
        } else if since.elapsed() >= Duration::from_secs(1) {
            return;
        }
        assert!(Instant::now() < end, "{what}");
    }
}

#[tokio::test]
async fn a_child_that_ignores_its_stdin_is_killed_on_abort_and_when_the_hub_stops() {
    let fx = Fixture::new();
    let Some(program) = program_or_skip() else {
        return;
    };
    let hub = start_hub(&fx, Some(program)).await;
    let r = hub.start("deaf").await;
    assert_eq!(r.status, 200, "{r:?}");
    appears(&fx.left("grandchild")).await;
    hub.command(json!({ "command": "abort" })).await;
    heartbeat_stops(&fx.left("alive")).await;
    // Not only the child: what it started is gone too.
    goes_quiet(
        &fx.left("grandchild"),
        "a process of the child outlived the abort",
    )
    .await;
    let state = hub.ended().await;
    // No `end` of the child: the hub's own note says it went.
    assert_eq!(events(&state).last().map(String::as_str), Some("exit"));

    for name in ["alive", "grandchild"] {
        std::fs::remove_file(fx.left(name)).unwrap();
    }
    let r = hub.start("deaf").await;
    assert_eq!(r.status, 200, "{r:?}");
    appears(&fx.left("alive")).await;
    appears(&fx.left("grandchild")).await;
    hub.server.shutdown().await;
    goes_quiet(&fx.left("alive"), "the child outlived the hub").await;
    goes_quiet(
        &fx.left("grandchild"),
        "a process of the child outlived the hub",
    )
    .await;
}

#[tokio::test]
async fn a_child_that_writes_a_line_beyond_the_limit_is_ended() {
    let fx = Fixture::new();
    let Some(program) = program_or_skip() else {
        return;
    };
    let hub = start_hub(&fx, Some(program)).await;
    let r = hub.start("chatty").await;
    assert_eq!(r.status, 200, "{r:?}");
    let state = hub.ended().await;
    assert_eq!(events(&state).last().map(String::as_str), Some("exit"));
    // The page is told why the run went.
    let detail = state["events"].as_array().unwrap().last().unwrap()["detail"]
        .as_str()
        .unwrap()
        .to_owned();
    assert!(detail.contains("longer than the limit"), "{detail}");
}

#[tokio::test]
async fn a_process_the_child_left_behind_does_not_hold_the_run() {
    let fx = Fixture::new();
    let Some(program) = program_or_skip() else {
        return;
    };
    let hub = start_hub(&fx, Some(program)).await;
    let r = hub.start("orphan").await;
    assert_eq!(r.status, 200, "{r:?}");
    // The process left behind keeps the pipes for 25 s; the run is over long before that, and the next one can start.
    let state = hub.ended().await;
    assert_eq!(events(&state).last().map(String::as_str), Some("end"));
    let again = hub.start("hang").await;
    assert_eq!(again.status, 200, "{again:?}");
    hub.command(json!({ "command": "abort" })).await;
    hub.ended().await;
}

#[tokio::test]
async fn the_post_routes_need_a_session_and_a_hub_without_an_engine_says_so() {
    let fx = Fixture::new();
    let hub = start_hub(&fx, None).await;
    for name in ["sheet-step/start", "sheet-step/command"] {
        let r = post(&hub.server, &route(name), None, "{}").await;
        assert_eq!(r.status, 401, "{name}: {r:?}");
    }
    // With a session but no program: the state says so, a start is refused.
    assert_eq!(hub.state().await["available"], false);
    let r = hub.start("green").await;
    assert_eq!(r.status, 503, "{r:?}");
    assert_eq!(r.json()["error"]["code"], "step_unavailable");
    let r = hub
        .get(&format!("{}?key={KEY}", route("sheet-step/sheets")))
        .await;
    assert_eq!(r.status, 503, "{r:?}");
}

/// The program of the stand-in for the headless entry of ai.nvim (`tests/fixtures/fake-headless.lua`), with the
/// policy file and the log of what the child saw in the folder of the fixture. `provider` picks its behaviour.
fn send_program(fx: &Fixture, nvim: &Path, provider: &str) -> SendProgram {
    let script = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests")
        .join("fixtures")
        .join("fake-headless.lua");
    let policy = fx.dir.join("policy.json");
    std::fs::write(
        &policy,
        "{\n  \"classes\": { \"internal\": { \"providers\": [\"ollama\"] } }\n}\n",
    )
    .unwrap();
    let mut env: Vec<(OsString, OsString)> =
        ["PATH", "SystemRoot", "TEMP", "TMP", "HOME", "USERPROFILE"]
            .iter()
            .filter_map(|n| std::env::var_os(n).map(|v| (OsString::from(n), v)))
            .collect();
    env.push((
        OsString::from("FAKE_HEADLESS_LOG"),
        fx.dir.join("headless.jsonl").into_os_string(),
    ));
    env.push((
        OsString::from("FAKE_HEADLESS_BEAT"),
        fx.dir.join("headless.beat").into_os_string(),
    ));
    SendProgram {
        program: nvim.to_path_buf(),
        args: ["-n", "-i", "NONE", "--headless", "-u", "NONE", "-l"]
            .iter()
            .map(OsString::from)
            .chain(std::iter::once(script.into_os_string()))
            .collect(),
        env,
        cwd: None,
        policy_file: policy,
        data_class: "internal".to_owned(),
        provider: provider.to_owned(),
        model: Some("qwen3".to_owned()),
        hide: vec![fx.dir.to_path_buf()],
    }
}

/// What the stand-in of the entry was given, a document per call.
fn headless_calls(fx: &Fixture) -> Vec<Value> {
    std::fs::read_to_string(fx.dir.join("headless.jsonl"))
        .unwrap_or_default()
        .lines()
        .map(|l| serde_json::from_str(l).expect("a line of the log"))
        .collect()
}

/// What names the request of the last `explain` line of the stream, as a page names it to send it.
fn asked(seen: &str) -> Value {
    let line = seen
        .lines()
        .rev()
        .find(|l| l.starts_with("data:") && l.contains("\"event\":\"explain\""))
        .expect("an explain line");
    let doc: Value =
        serde_json::from_str(line["data:".len()..].trim()).expect("a line of the stream");
    assert!(doc["session"].is_u64() && doc["seq"].is_u64(), "{doc}");
    json!({ "session": doc["session"], "seq": doc["seq"], "n": doc["event"]["n"], "kind": doc["event"]["kind"] })
}

/// A hub with a paused run of `green` that built the request about step 1 (`what`), and the entry `provider`; with
/// what names that request.
async fn hub_with_request(fx: &Fixture, provider: &str) -> Option<(Hub, Stream, Value)> {
    let program = program_or_skip()?;
    let send = send_program(fx, &program.program, provider);
    let hub = start_hub_with(fx, Some(program), Some(send)).await;
    let mut stream = Stream::open(&hub.server, &route("events"), &hub.token).await;
    let r = hub.start("green").await;
    assert_eq!(r.status, 200, "{r:?}");
    stream.until("\"reason\":\"start\"").await;
    let r = hub
        .command(json!({ "command": "explain", "n": 1, "kind": "what" }))
        .await;
    assert_eq!(r.status, 200, "{r:?}");
    let seen = stream.until("\"event\":\"explain\"").await;
    let ask = asked(&seen);
    assert_eq!(ask["n"], 1, "{ask}");
    assert_eq!(ask["kind"], "what", "{ask}");
    Some((hub, stream, ask))
}

/// A well-formed body for a hub that holds no such request.
const SEND: &str = "{\"session\":1,\"seq\":1,\"n\":1,\"kind\":\"what\"}";
const CANCEL: &str = "{\"session\":1,\"seq\":1}";

/// Without the setting the hub says so, asks no entry and sends nothing, whatever a page posts.
#[tokio::test]
async fn without_the_setting_nothing_is_sent() {
    let fx = Fixture::new();
    let Some(program) = program_or_skip() else {
        return;
    };
    let hub = start_hub(&fx, Some(program)).await;
    let r = hub.get(&route("sheet-step/explain-target")).await;
    assert_eq!(r.status, 200, "{r:?}");
    assert_eq!(r.json(), json!({ "configured": false }));
    let r = hub.post("sheet-step/explain-send", SEND).await;
    assert_eq!(r.status, 503, "{r:?}");
    assert_eq!(r.json()["error"]["code"], "not_configured");
    let r = hub.post("sheet-step/explain-cancel", CANCEL).await;
    assert_eq!(r.json(), json!({ "cancelled": false }));
    assert!(headless_calls(&fx).is_empty());
}

/// The target is asked of the entry with `dry_run`: the class, the provider and the model of the setting, the policy
/// of the file, no prompt.
#[tokio::test]
async fn the_target_is_asked_of_the_entry_without_sending() {
    let fx = Fixture::new();
    let Some((hub, _stream, _ask)) = hub_with_request(&fx, "ollama").await else {
        return;
    };
    let r = hub.get(&route("sheet-step/explain-target")).await;
    assert_eq!(r.status, 200, "{r:?}");
    assert_eq!(
        r.json(),
        json!({ "configured": true, "data_class": "internal", "provider": "ollama", "model": "qwen3" })
    );
    let calls = headless_calls(&fx);
    assert_eq!(calls.len(), 1, "{calls:?}");
    assert_eq!(
        calls[0]["request"],
        json!({ "v": 1, "data_class": "internal", "provider": "ollama", "model": "qwen3", "dry_run": true })
    );
    let policy: Value = serde_json::from_str(calls[0]["policy"].as_str().unwrap()).unwrap();
    assert_eq!(
        policy,
        json!({ "classes": { "internal": { "providers": ["ollama"] } } })
    );
    // a query is no part of the question
    let r = hub
        .get(&format!(
            "{}?provider=claude",
            route("sheet-step/explain-target")
        ))
        .await;
    assert_eq!(r.status, 400, "{r:?}");
    hub.command(json!({ "command": "abort" })).await;
    hub.ended().await;
}

/// A send carries exactly the request the page was shown (the one the run built, the folder of the run hidden), with
/// the class and the provider of the setting, and the whole answer comes back. The body of the POST names the
/// request and can add nothing to it.
#[tokio::test]
async fn a_send_carries_the_shown_request_and_brings_the_answer() {
    let fx = Fixture::new();
    let Some((hub, mut stream, ask)) = hub_with_request(&fx, "ollama").await else {
        return;
    };
    let r = hub.post("sheet-step/explain-send", &ask.to_string()).await;
    assert_eq!(r.status, 200, "{r:?}");
    assert_eq!(
        r.json(),
        json!({ "target": { "provider": "ollama", "model": "qwen3" }, "text": "It opens the file." })
    );
    let calls = headless_calls(&fx);
    assert_eq!(calls.len(), 1, "{calls:?}");
    assert_eq!(
        calls[0]["request"],
        json!({
            "v": 1,
            "data_class": "internal",
            "provider": "ollama",
            "model": "qwen3",
            "system": "You explain one step of a test sheet.",
            "prompt": "Sheet fake.green\nsee <path>/TESTS/sheets/green.sheet.lua\nQuestion: what",
            "timeout_ms": 120_000,
        })
    );
    // the child got the environment of the program and the policy, nothing of the hub's own
    let env: Vec<&str> = calls[0]["env"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(Value::as_str)
        .collect();
    assert!(env.contains(&"AI_HEADLESS_POLICY"), "{env:?}");
    assert!(
        !env.iter()
            .any(|n| n.starts_with("CARGO") || n.starts_with("TESTING_")),
        "{env:?}"
    );

    // What names another request (another step or kind, an older or a later line, another run), or carries a
    // text, is not sent.
    let with = |name: &str, value: Value| {
        let mut body = ask.clone();
        body[name] = value;
        body
    };
    let without = |name: &str| {
        let mut body = ask.clone();
        body.as_object_mut().unwrap().remove(name);
        body
    };
    let seq = ask["seq"].as_u64().unwrap();
    let session = ask["session"].as_u64().unwrap();
    for (body, status) in [
        (with("n", json!(2)), 409),
        (with("kind", json!("watch")), 409),
        (with("seq", json!(seq - 1)), 409),
        (with("seq", json!(seq + 1)), 409),
        (with("session", json!(session + 1)), 409),
        (with("kind", json!("why")), 400),
        (with("n", json!(0)), 400),
        (with("seq", json!("3")), 400),
        (without("kind"), 400),
        (without("seq"), 400),
        (without("session"), 400),
        (with("prompt", json!("send this instead")), 400),
        (with("provider", json!("claude")), 400),
        (json!([]), 400),
    ] {
        let r = hub.post("sheet-step/explain-send", &body.to_string()).await;
        assert_eq!(r.status, status, "{body}: {r:?}");
    }
    assert_eq!(headless_calls(&fx).len(), 1);

    // The same question asked again is another request: the page that still shows the first one sends nothing.
    let r = hub
        .command(json!({ "command": "explain", "n": 1, "kind": "what" }))
        .await;
    assert_eq!(r.status, 200, "{r:?}");
    let marker = format!("\"seq\":{}", seq + 1);
    stream.until(&marker).await;
    let r = hub.post("sheet-step/explain-send", &ask.to_string()).await;
    assert_eq!(r.status, 409, "{r:?}");
    assert_eq!(r.json()["error"]["code"], "stale");
    assert_eq!(headless_calls(&fx).len(), 1);

    // Once the run is over the hub holds no request any more.
    hub.command(json!({ "command": "abort" })).await;
    hub.ended().await;
    let r = hub.post("sheet-step/explain-send", &ask.to_string()).await;
    assert_eq!(r.status, 409, "{r:?}");
    assert_eq!(r.json()["error"]["code"], "stale");
    assert_eq!(headless_calls(&fx).len(), 1);
}

/// Before the run built a request there is nothing to send.
#[tokio::test]
async fn without_a_request_of_the_run_nothing_is_sent() {
    let fx = Fixture::new();
    let Some(program) = program_or_skip() else {
        return;
    };
    let send = send_program(&fx, &program.program, "ollama");
    let hub = start_hub_with(&fx, Some(program), Some(send)).await;
    let r = hub.post("sheet-step/explain-send", SEND).await;
    assert_eq!(r.status, 409, "{r:?}");
    let mut stream = Stream::open(&hub.server, &route("events"), &hub.token).await;
    hub.start("green").await;
    stream.until("\"reason\":\"start\"").await;
    let r = hub.post("sheet-step/explain-send", SEND).await;
    assert_eq!(r.status, 409, "{r:?}");
    assert!(headless_calls(&fx).is_empty());
    hub.command(json!({ "command": "abort" })).await;
    hub.ended().await;
}

/// What the entry refuses is told with its reason, for the target and for a send; a policy file that is gone or no
/// JSON object refuses before a child is started.
#[tokio::test]
async fn a_refusal_of_the_entry_or_a_bad_policy_file_is_told() {
    let fx = Fixture::new();
    let Some((hub, _stream, ask)) = hub_with_request(&fx, "refuse").await else {
        return;
    };
    let send = ask.to_string();
    let r = hub.get(&route("sheet-step/explain-target")).await;
    assert_eq!(r.status, 200, "{r:?}");
    assert_eq!(
        r.json()["refused"],
        json!({ "kind": "policy", "message": "class internal may not reach refuse" })
    );
    let r = hub.post("sheet-step/explain-send", &send).await;
    assert_eq!(r.status, 422, "{r:?}");
    assert_eq!(r.json()["error"]["code"], "refused");
    assert_eq!(r.json()["error"]["kind"], "policy");

    let calls = headless_calls(&fx).len();
    for bad in ["[1, 2]", "not json"] {
        std::fs::write(fx.dir.join("policy.json"), bad).unwrap();
        let r = hub.post("sheet-step/explain-send", &send).await;
        assert_eq!(r.status, 422, "{bad}: {r:?}");
        assert_eq!(r.json()["error"]["kind"], "policy_file");
    }
    std::fs::remove_file(fx.dir.join("policy.json")).unwrap();
    let r = hub.get(&route("sheet-step/explain-target")).await;
    assert_eq!(r.json()["refused"]["kind"], "policy_file");
    let text = r.body.clone();
    assert!(
        !text.contains(&fx.dir.join("policy.json").display().to_string()),
        "no path in the reason: {text}"
    );
    assert_eq!(
        headless_calls(&fx).len(),
        calls,
        "no child without a policy"
    );
    hub.command(json!({ "command": "abort" })).await;
    hub.ended().await;
}

/// A provider that fails after the request went out is not a refusal: `502 provider`, with its reason and without
/// a folder of this machine in it. An entry that ends without a line is `502 send_failed`.
#[tokio::test]
async fn a_provider_that_fails_is_told_without_a_folder_of_this_machine() {
    let fx = Fixture::new();
    let Some((hub, _stream, ask)) = hub_with_request(&fx, "fail").await else {
        return;
    };
    let r = hub.post("sheet-step/explain-send", &ask.to_string()).await;
    assert_eq!(r.status, 502, "{r:?}");
    let error = r.json()["error"].clone();
    assert_eq!(error["code"], "provider");
    assert_eq!(error["kind"], "http");
    let message = error["message"].as_str().unwrap();
    assert!(
        message.starts_with("the provider answered 500, see <path>"),
        "{message}"
    );
    for folder in [
        fx.dir.display().to_string(),
        fx.dir.display().to_string().replace('\\', "/"),
    ] {
        assert!(!r.body.contains(&folder), "{folder} in {}", r.body);
    }
    hub.command(json!({ "command": "abort" })).await;
    hub.ended().await;

    let fx = Fixture::new();
    let Some((hub, _stream, ask)) = hub_with_request(&fx, "silent").await else {
        return;
    };
    let r = hub.post("sheet-step/explain-send", &ask.to_string()).await;
    assert_eq!(r.status, 502, "{r:?}");
    assert_eq!(r.json()["error"]["code"], "send_failed");
    hub.command(json!({ "command": "abort" })).await;
    hub.ended().await;
}

/// How many times the child of a hanging send said that it lives.
fn beats(fx: &Fixture) -> u64 {
    std::fs::metadata(fx.dir.join("headless.beat")).map_or(0, |m| m.len())
}

/// One request at a time; a cancel ends the one under way and its child, a cancel for another request ends
/// nothing, and the place is free again for the next send.
#[tokio::test]
async fn one_request_at_a_time_and_a_cancel_ends_it() {
    let fx = Fixture::new();
    let Some((hub, _stream, ask)) = hub_with_request(&fx, "hang").await else {
        return;
    };
    let hub = Arc::new(hub);
    let send = ask.to_string();
    let cancel = json!({ "session": ask["session"], "seq": ask["seq"] }).to_string();
    let other =
        json!({ "session": ask["session"], "seq": ask["seq"].as_u64().unwrap() + 1 }).to_string();
    for round in 1..=2 {
        let sent = {
            let (hub, send) = (Arc::clone(&hub), send.clone());
            tokio::spawn(async move { hub.post("sheet-step/explain-send", &send).await })
        };
        // the child of the send is up once it wrote its log
        let end = Instant::now() + Duration::from_secs(15);
        while headless_calls(&fx).len() < round {
            assert!(
                Instant::now() < end,
                "round {round}: the entry was not started"
            );
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        let r = hub.post("sheet-step/explain-send", &send).await;
        assert_eq!(r.status, 409, "{r:?}");
        assert_eq!(r.json()["error"]["code"], "busy");
        for bad in ["{}", "{\"all\":true}", "{\"session\":1}"] {
            let r = hub.post("sheet-step/explain-cancel", bad).await;
            assert_eq!(r.status, 400, "{bad}: {r:?}");
        }
        // a cancel that names another request (one that is over, one of another window) ends nothing
        let r = hub.post("sheet-step/explain-cancel", &other).await;
        assert_eq!(r.json(), json!({ "cancelled": false }));
        assert!(!sent.is_finished());
        let r = hub.post("sheet-step/explain-cancel", &cancel).await;
        assert_eq!(r.json(), json!({ "cancelled": true }));
        let r = tokio::time::timeout(Duration::from_secs(15), sent)
            .await
            .expect("the cancelled send answers")
            .unwrap();
        assert_eq!(r.status, 409, "{r:?}");
        assert_eq!(r.json()["error"]["code"], "cancelled");
        // its child is gone: it says no more that it lives
        tokio::time::sleep(Duration::from_millis(300)).await;
        let before = beats(&fx);
        assert!(before > 0, "the child lived");
        tokio::time::sleep(Duration::from_millis(600)).await;
        assert_eq!(beats(&fx), before, "round {round}: the child still lives");
        // nothing is under way; the second round shows that the place is free for a send
        let r = hub.post("sheet-step/explain-cancel", &cancel).await;
        assert_eq!(r.json(), json!({ "cancelled": false }));
    }
    hub.command(json!({ "command": "abort" })).await;
    hub.ended().await;
}

/// The three routes are the PC's: a request without the session of the page is refused before anything is asked.
#[tokio::test]
async fn sending_needs_the_session_of_the_page() {
    let fx = Fixture::new();
    let Some((hub, _stream, _ask)) = hub_with_request(&fx, "ollama").await else {
        return;
    };
    let r = get(&hub.server, &route("sheet-step/explain-target"), None).await;
    assert_eq!(r.status, 401, "{r:?}");
    for name in ["sheet-step/explain-send", "sheet-step/explain-cancel"] {
        let r = post(&hub.server, &route(name), None, SEND).await;
        assert_eq!(r.status, 401, "{name}: {r:?}");
    }
    assert!(headless_calls(&fx).is_empty());
    hub.command(json!({ "command": "abort" })).await;
    hub.ended().await;
}
