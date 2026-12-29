//! How often the functions of a repository ran (`usage`, `usage/finding`), against a stand-in for the engine's
//! `testing call usage` (`tests/fixtures/fake-usage.lua`, run by the real Neovim; without one the test says so and
//! passes, unless `TESTING_HUB_REQUIRE_ENGINE=1`) and an engine in the process that names the root of a repository.
//! `targets` (`testing call targets`) is asked of the same stand-in.

use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use appkit_core::authn::{ManualClock, Secret, CODE_BYTES, TOKEN_BYTES};
use appkit_hub::engine::{CallFuture, Engine, Method, Reply};
use appkit_hub::{HubStatus, Limits, RunningServer};
use appkit_scratch::Scratch;
use serde_json::{json, Value};
use testing_hub::engine::Ask;
use testing_hub::sheetstep::StepProgram;
use testing_hub::Origins;

use crate::common::{get, post, session};

const EXAMPLE: &str = include_str!("../fixtures/golden/usage.json");
const NONE: &str = include_str!("../fixtures/usage/example-unavailable.json");
const TARGETS: &str = include_str!("../fixtures/targets/example.json");
const KEY: &str = "alpha.nvim-356bf237c7fc";

/// `repo` in the local form with a root; nothing else is asked of it.
struct RootEngine(PathBuf);

impl Engine for RootEngine {
    fn call<'a>(&'a self, method: Method, params: Option<&'a Value>) -> CallFuture<'a> {
        Box::pin(async move {
            assert_eq!(method.as_str(), "repo");
            let params = params.cloned().unwrap_or(Value::Null);
            Ok(Reply {
                kind: method.reply_kind().to_owned(),
                text: json!({
                    "schema": "testing-export/1", "kind": "repo", "form": "local",
                    "repo": { "key": params["repo"], "root": self.0.display().to_string() },
                })
                .to_string(),
            })
        })
    }
}

fn nvim_or_skip() -> Option<PathBuf> {
    let name = if cfg!(windows) { "nvim.exe" } else { "nvim" };
    let found = std::env::var_os("TESTING_NVIM")
        .map(PathBuf::from)
        .or_else(|| {
            std::env::split_paths(&std::env::var_os("PATH")?)
                .map(|dir| dir.join(name))
                .find(|p| p.is_file())
        });
    if found.is_none() {
        assert!(
            std::env::var_os("TESTING_HUB_REQUIRE_ENGINE").is_none_or(|v| v != "1"),
            "TESTING_HUB_REQUIRE_ENGINE=1 and no Neovim"
        );
        eprintln!("skipped: no nvim on the PATH and no TESTING_NVIM");
    }
    found
}

struct Hub {
    server: RunningServer,
    token: String,
    dir: Scratch,
}

/// A hub whose engine says these words in `hello`.
async fn start(nvim: PathBuf, capabilities: &[&str]) -> Hub {
    let dir = Scratch::new("usage");
    std::fs::create_dir_all(dir.join("root")).unwrap();
    let script = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/fake-usage.lua");
    let mut env: Vec<(OsString, OsString)> =
        ["PATH", "SystemRoot", "TEMP", "TMP", "HOME", "USERPROFILE"]
            .iter()
            .filter_map(|n| std::env::var_os(n).map(|v| (OsString::from(n), v)))
            .collect();
    env.push(("FAKE_USAGE_DIR".into(), dir.as_os_str().into()));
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
            capabilities: capabilities.iter().map(|c| (*c).to_owned()).collect(),
        },
        engine: Some(Arc::new(RootEngine(dir.join("root"))) as Arc<dyn Engine>),
        ask: Ask::default(),
        origins: Origins::default(),
        watch: None,
        step: Some(StepProgram {
            program: nvim,
            args: ["--headless", "-u", "NONE", "-i", "NONE", "-n", "-l"]
                .iter()
                .map(OsString::from)
                .chain(std::iter::once(script.into_os_string()))
                .collect(),
            env,
            cwd: None,
        }),
        tasks_vault: None,
        ui: testing_hub::ui::UiFiles::none(),
        warm: false,
        phone: None,
        rerun: None,
        login: None,
        tasks_app: None,
        explain_send: None,
    })
    .await
    .expect("the hub starts");
    let token = session(&server, &control).await;
    Hub { server, token, dir }
}

impl Hub {
    async fn counts(&self) -> Value {
        let path = format!("{}?key={KEY}", testing_hub::IDENTITY.route("usage"));
        let r = get(&self.server, &path, Some(&self.token)).await;
        assert_eq!(r.status, 200, "{r:?}");
        r.json()
    }

    async fn targets(&self) -> Value {
        let path = format!("{}?key={KEY}", testing_hub::IDENTITY.route("targets"));
        let r = get(&self.server, &path, Some(&self.token)).await;
        assert_eq!(r.status, 200, "{r:?}");
        r.json()
    }

    async fn finding(&self, body: &Value) -> (u16, Value) {
        let r = post(
            &self.server,
            &testing_hub::IDENTITY.route("usage/finding"),
            Some(&self.token),
            &body.to_string(),
        )
        .await;
        (r.status, r.json())
    }

    fn write(&self, name: &str, text: &str) {
        std::fs::write(self.dir.join(name), text).unwrap();
    }

    fn asked(&self) -> Vec<String> {
        std::fs::read_to_string(self.dir.join("argv.txt"))
            .unwrap_or_default()
            .lines()
            .map(str::to_owned)
            .collect()
    }
}

#[tokio::test]
async fn the_page_gets_the_counts_of_the_engine_and_a_word_when_there_are_none() {
    let Some(nvim) = nvim_or_skip() else { return };
    let hub = start(nvim, &["repo", "usage"]).await;
    hub.write("doc.json", EXAMPLE);
    let doc = hub.counts().await;
    assert_eq!(doc["kind"], "hub.usage");
    assert_eq!(doc["status"], "ok", "{doc}");
    assert_eq!(doc["usage"]["functions"][0]["id"], "demo.math#M.sub");
    let root = hub.dir.join("root").display().to_string();
    assert_eq!(
        hub.asked(),
        [format!("call usage --root={root} --only=unnamed-strict")]
    );
    assert!(!doc.to_string().contains("/fixture"), "no path: {doc}");

    hub.write("doc.json", NONE);
    let doc = hub.counts().await;
    assert_eq!(
        (&doc["status"], &doc["usage"]),
        (&json!("no_data"), &Value::Null)
    );
}

#[tokio::test]
async fn an_older_engine_is_not_started_at_all() {
    let Some(nvim) = nvim_or_skip() else { return };
    let hub = start(nvim, &["repo"]).await;
    hub.write("doc.json", EXAMPLE);
    assert_eq!(hub.counts().await["status"], "unsupported");
    let (_, doc) = hub
        .finding(&json!({ "key": KEY, "id": "app.core#M.read" }))
        .await;
    assert_eq!(doc["status"], "unsupported");
    assert!(hub.asked().is_empty());
}

#[tokio::test]
async fn a_finding_is_asked_by_the_id_of_the_function_and_nothing_else() {
    let Some(nvim) = nvim_or_skip() else { return };
    let hub = start(nvim, &["repo", "usage"]).await;
    let ask = json!({ "key": KEY, "id": "app.core#M.read" });
    let (status, doc) = hub.finding(&ask).await;
    assert_eq!((status, &doc["status"]), (200, &json!("refused")), "{doc}");
    let finding =
        json!({ "schema": "testing-finding/1", "kind": "usage", "fp": "0131da64ae656bac" });
    hub.write("finding.json", &finding.to_string());
    let (_, doc) = hub.finding(&ask).await;
    assert_eq!((&doc["status"], &doc["finding"]), (&json!("ok"), &finding));
    let before = hub.asked();
    assert!(
        before[1].ends_with(" --finding=app.core#M.read"),
        "{before:?}"
    );
    for bad in [
        json!({ "key": KEY }),
        json!({ "key": KEY, "id": "" }),
        json!({ "key": KEY, "id": "a\nb" }),
        json!({ "key": "../x", "id": "a#b" }),
        json!({ "key": KEY, "id": "a#b", "root": "/tmp" }),
    ] {
        assert_eq!(hub.finding(&bad).await.0, 400, "{bad}");
    }
    assert_eq!(hub.asked(), before);
}

#[tokio::test]
async fn the_page_gets_the_functions_and_classes_of_a_repository_and_no_path_of_the_machine() {
    let Some(nvim) = nvim_or_skip() else { return };
    let hub = start(nvim.clone(), &["repo", "targets"]).await;
    hub.write("doc.json", TARGETS);
    let doc = hub.targets().await;
    assert_eq!(
        (&doc["kind"], &doc["status"], &doc["omitted"]),
        (&json!("hub.targets"), &json!("ok"), &json!(0)),
        "{doc}"
    );
    assert_eq!(doc["targets"].as_array().map(Vec::len), Some(7));
    assert!(!doc.to_string().contains("/home/me"), "no path: {doc}");
    let root = hub.dir.join("root").display().to_string();
    assert_eq!(hub.asked(), [format!("call targets --root={root}")]);
    // nothing is kept: a function that is gone is gone at the next ask
    hub.write(
        "doc.json",
        &json!({ "schema": "testing-targets/1", "targets": [] }).to_string(),
    );
    assert_eq!(hub.targets().await["targets"], json!([]));

    let older = start(nvim, &["repo", "usage"]).await;
    assert_eq!(older.targets().await["status"], "unsupported");
    assert!(older.asked().is_empty());
}
