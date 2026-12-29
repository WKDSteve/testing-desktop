//! The hub against the real testing.nvim: a synthetic repositories root (three repositories with
//! neutral names), a data classes file of the test's own and an empty state folder, never the data
//! of the machine. The checkout is `TESTING_ENGINE_DIR`, else `$REPOS_DIR/testing.nvim`; Neovim is
//! `TESTING_NVIM`, else the one on the `PATH`. Without them the test says so and passes, unless
//! `TESTING_HUB_REQUIRE_ENGINE=1` (CI), where a missing engine is a failure.

use std::path::Path;
use std::process::Command;
use std::sync::Arc;
use std::time::Duration;

use appkit_core::authn::{ManualClock, Secret, CODE_BYTES, TOKEN_BYTES};
use appkit_hub::config::FileConfig;
use appkit_hub::discovery::{discover, AppInputs};
use appkit_hub::env::Env;
use appkit_hub::Limits;
use appkit_scratch::Scratch;
use serde_json::Value;
use testing_hub::engine::{
    cli_config, probe, Ask, Calls, CliEngine, Engine, EngineError, DISCOVERY,
};
use testing_hub::settings::TestingSettings;
use testing_hub::store::RefreshOptions;
use testing_hub::{Origins, Watch};

mod common;

use common::{get, post, session, Stream};

/// The repositories of the root, with the class each has in the data classes of the test.
const REPOS: [(&str, &str); 3] = [
    ("alpha.nvim", "public"),
    ("beta.nvim", "internal"),
    ("secret.nvim", "private"),
];

struct Fixture {
    // Declared first: dropped last, after the engine is done with the files.
    dir: Scratch,
}

impl Fixture {
    fn new() -> Self {
        // Every test starts here, before its engine: a run started at BelowNormal goes back to normal, which each
        // Neovim it starts inherits (under Windows such a process gets no CPU on a loaded machine; crates/test-priority).
        test_priority::raise_to_normal().expect("the priority of the test process");
        let dir = Scratch::new("engine");
        for (name, _) in REPOS {
            let repo = dir.join("root").join(name);
            std::fs::create_dir_all(&repo).unwrap();
            std::fs::write(repo.join(".testing.lua"), "return {}\n").unwrap();
        }
        std::fs::create_dir_all(dir.join("state")).unwrap();
        let areas: serde_json::Map<String, Value> = REPOS
            .iter()
            .map(|(name, class)| {
                (
                    (*name).to_owned(),
                    serde_json::json!({ "class": class, "repo": name }),
                )
            })
            .collect();
        std::fs::write(
            dir.join("areas.json"),
            serde_json::json!({ "schema": 1, "areas": areas }).to_string(),
        )
        .unwrap();
        Self { dir }
    }

    fn root(&self) -> std::path::PathBuf {
        self.dir.join("root")
    }

    fn ask(&self) -> Ask {
        Ask {
            state_dir: Some(self.dir.join("state")),
            areas: Some(self.dir.join("areas.json")),
            ..Ask::default()
        }
    }
}

/// The engine of this machine for the fixture's root, or why there is none.
async fn engine(root: &Path) -> Result<CliEngine, String> {
    let env = Env::from_process();
    let file = FileConfig::<TestingSettings> {
        vault: Some(root.to_path_buf()),
        ..FileConfig::default()
    };
    // The search starts Neovim once to ask its version, under a limit of 10 s. A machine that is busy for a moment
    // is not a machine without Neovim: the search is tried again, a real lack of it says the same every time.
    let mut tries = 0;
    let setup = loop {
        tries += 1;
        match discover(&DISCOVERY, &file, AppInputs::default(), &env).await {
            Ok(setup) => break setup,
            Err(problem) if tries < 3 && problem.to_string().contains("ran longer than") => {}
            Err(problem) => return Err(problem.to_string()),
        }
    };
    Ok(CliEngine::new(cli_config(&setup, env)))
}

/// The engine, or `None` after saying why it is missing (a failure in CI).
async fn engine_or_skip(root: &Path) -> Option<CliEngine> {
    match engine(root).await {
        Ok(engine) => Some(engine),
        Err(why) => {
            assert!(
                std::env::var_os("TESTING_HUB_REQUIRE_ENGINE").is_none_or(|v| v != "1"),
                "TESTING_HUB_REQUIRE_ENGINE=1 and no engine: {why}"
            );
            eprintln!("skipped: no testing.nvim engine ({why})");
            None
        }
    }
}

fn json(text: &str) -> Value {
    serde_json::from_str(text).unwrap()
}

/// A test of the real engine started at BelowNormal runs at normal priority once its fixture is made, before any
/// engine starts: under Windows a BelowNormal Neovim got no CPU beside 24 busy editors on 12 cores, and 9 of the 12
/// tests here failed. The class belongs to the whole process; the other tests raise it again in their fixture.
#[cfg(windows)]
#[test]
fn a_test_started_below_normal_starts_its_engine_at_normal_priority() {
    use test_priority::Class;
    test_priority::set(Class::BelowNormal).unwrap();
    let _fx = Fixture::new();
    assert_eq!(test_priority::current().unwrap(), Class::Normal);
}

/// Shown as ignored elsewhere, with the reason, instead of missing from the list.
#[cfg(not(windows))]
#[test]
#[ignore = "n/a: only Windows has priority classes a program may raise again by itself"]
fn a_test_started_below_normal_starts_its_engine_at_normal_priority() {}

/// The real engine takes the token on stdin and says that it does. The repositories of the root have no remote, so no
/// request goes out (no network in a test); the answers of GitHub are recorded in the specs of testing.nvim.
#[tokio::test]
async fn the_real_engine_takes_a_token_in_the_request_and_writes_it_nowhere() {
    const TOKEN: &str = "github_pat_spy0123456789abcdefABCDEF";
    let _one_at_a_time = STEPPING.lock().await;
    let fx = Fixture::new();
    let Some(engine) = engine_or_skip(&fx.root()).await else {
        return;
    };
    let info = probe(&engine).await.expect("hello");
    assert!(
        info.capabilities
            .iter()
            .any(|c| c == testing_hub::github::REMOTE_CAPABILITY),
        "{:?}",
        info.capabilities
    );
    let ask = Ask {
        github_token: testing_hub::github::GithubToken::parse(TOKEN),
        ..fx.ask()
    };
    let reply = engine
        .call(Calls::Fleet, Some(&ask.fleet()))
        .await
        .expect("fleet with a token");
    assert!(!reply.text.contains(TOKEN));
    let doc = json(&reply.text);
    assert_eq!(doc["remote"]["asked"], true, "{doc}");
    assert!(
        doc["repos"]
            .as_array()
            .unwrap()
            .iter()
            .all(|r| r["ci_remote"].is_object()),
        "every row has the record of the adapter: {doc}"
    );
    // Nothing of it in the state folder either: the cache of the adapter holds answers, not the token.
    fn holds(dir: &Path, needle: &str) -> bool {
        std::fs::read_dir(dir).unwrap().flatten().any(|e| {
            let path = e.path();
            if path.is_dir() {
                holds(&path, needle)
            } else {
                std::fs::read_to_string(&path).is_ok_and(|t| t.contains(needle))
            }
        })
    }
    assert!(!holds(&fx.dir.join("state"), TOKEN));
}

/// The child holds the token in its memory while the CI adapter reads the `ci_remote` section of each repository's
/// `.testing.lua`. That file is Lua: it must not run in the child of the hub, whatever a repository put there.
#[tokio::test]
async fn a_request_with_a_token_runs_no_code_of_a_repository() {
    let _one_at_a_time = STEPPING.lock().await;
    let fx = Fixture::new();
    let Some(engine) = engine_or_skip(&fx.root()).await else {
        return;
    };
    let marker = fx.dir.join("the-repository-ran");
    let lua = marker.display().to_string().replace('\\', "/");
    std::fs::write(
        fx.root().join("alpha.nvim").join(".testing.lua"),
        format!("io.open([[{lua}]], 'w'):close()\nreturn {{}}\n"),
    )
    .unwrap();
    let ask = Ask {
        github_token: testing_hub::github::GithubToken::parse(
            "github_pat_spy0123456789abcdefABCDEF",
        ),
        ..fx.ask()
    };
    engine
        .call(Calls::Fleet, Some(&ask.fleet()))
        .await
        .expect("fleet with a token");
    assert!(!marker.exists(), "the .testing.lua of a repository ran");
}

#[tokio::test]
async fn the_real_engine_answers_hello_and_the_fleet_of_the_root_in_the_export_form() {
    let _one_at_a_time = STEPPING.lock().await;
    let fx = Fixture::new();
    let Some(engine) = engine_or_skip(&fx.root()).await else {
        return;
    };
    let info = probe(&engine)
        .await
        .expect("hello answers as the hub needs");
    assert_eq!(info.schemas, vec![1]);

    let reply = engine
        .call(Calls::Fleet, Some(&fx.ask().fleet()))
        .await
        .expect("fleet");
    let doc = json(&reply.text);
    assert_eq!(doc["kind"], "fleet");
    assert_eq!(doc["form"], "export");
    let names: Vec<&str> = doc["repos"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|r| r["name"].as_str())
        .collect();
    assert_eq!(
        names,
        ["alpha.nvim", "beta.nvim"],
        "the private one is left out"
    );
    assert_eq!(doc["excluded_by"]["private"], 1, "{doc}");
    // The export form names no folder of this machine.
    let shown = fx.dir.display().to_string().replace('\\', "/");
    assert!(
        !reply.text.replace("\\\\", "/").contains(&shown),
        "a path of the fixture in the fleet"
    );

    // Without the data classes the child has none of its own: nothing is released.
    let closed = engine
        .call(
            Calls::Fleet,
            Some(
                &Ask {
                    areas: None,
                    ..fx.ask()
                }
                .fleet(),
            ),
        )
        .await
        .expect("fleet without areas");
    assert_eq!(json(&closed.text)["repos"], serde_json::json!([]));
}

#[tokio::test]
async fn the_real_engine_answers_a_repository_by_its_key_and_refuses_a_key_it_has_not() {
    let _one_at_a_time = STEPPING.lock().await;
    let fx = Fixture::new();
    let Some(engine) = engine_or_skip(&fx.root()).await else {
        return;
    };
    let fleet = engine
        .call(Calls::Fleet, Some(&fx.ask().fleet()))
        .await
        .expect("fleet");
    let key = json(&fleet.text)["repos"][0]["key"]
        .as_str()
        .unwrap()
        .to_owned();
    let repo = engine
        .call(Calls::Repo, Some(&fx.ask().repo(&key)))
        .await
        .expect("repo");
    let doc = json(&repo.text);
    assert_eq!(doc["kind"], "repo");
    assert_eq!(doc["repo"]["key"], key.as_str());
    match engine
        .call(Calls::Repo, Some(&fx.ask().repo("gone.nvim-0123456789ab")))
        .await
    {
        Err(EngineError::Failed { code: Some(2), .. }) => {}
        other => panic!("a key without a repository: {other:?}"),
    }
}

#[tokio::test]
async fn the_hub_serves_the_fleet_of_the_real_engine() {
    let _one_at_a_time = STEPPING.lock().await;
    let fx = Fixture::new();
    let Some(engine) = engine_or_skip(&fx.root()).await else {
        return;
    };
    let info = probe(&engine).await.expect("hello");
    let control = Secret::generate(TOKEN_BYTES).unwrap();
    let server = testing_hub::start(testing_hub::Start {
        addr: "127.0.0.1:0".parse().unwrap(),
        limits: Limits::default(),
        clock: Arc::new(ManualClock::new()),
        pairing_ttl: Duration::from_secs(60),
        control_secret: control.clone(),
        instance: Secret::generate(CODE_BYTES).unwrap(),
        status: appkit_hub::HubStatus {
            engine_ready: true,
            problem: None,
            capabilities: info.capabilities,
        },
        engine: Some(Arc::new(engine) as Arc<dyn Engine>),
        ask: fx.ask(),
        origins: Origins::default(),
        watch: None,
        step: None,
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
    let r = get(&server, &testing_hub::IDENTITY.route("fleet"), Some(&token)).await;
    assert_eq!(r.status, 200, "{r:?}");
    assert_eq!(r.json()["repos"].as_array().map(Vec::len), Some(2));
    assert!(
        r.header("etag").is_some_and(|e| e.starts_with("\"sha256:")),
        "{r:?}"
    );
    let about = get(&server, &testing_hub::IDENTITY.route("about"), Some(&token)).await;
    assert!(about.json()["engine"]["version"].is_string(), "{about:?}");
}

/// A real run of testing.nvim in a repository of the fixture, into the fixture's state folder: what
/// a person does in the terminal while the page is open. Its one case fails.
fn a_red_run(fx: &Fixture, repo: &str, nvim: &Path, script: &Path) {
    let dir = fx.root().join(repo);
    std::fs::create_dir_all(dir.join("tests")).unwrap();
    std::fs::write(
        dir.join("tests").join("red_spec.lua"),
        "describe('red', function()\n  it('fails', function()\n    assert.is_true(false)\n  end)\nend)\n",
    )
    .unwrap();
    let status = Command::new(nvim)
        .args(["-n", "-i", "NONE", "--headless", "-u", "NONE", "-l"])
        .arg(script)
        .args(["run", ".", "--state-dir"])
        .arg(fx.dir.join("state"))
        .current_dir(&dir)
        // `CI` trusts the root in the temp dir.
        .env("CI", "true")
        // A run of the fixture counts in the fixture's own metrics file, never in the one of whoever runs the tests.
        .env("TESTING_METRICS_FILE", fx.dir.join("metrics.jsonl"))
        // A run of a fixture is not a heavy run of the person: it does not wait in the machine's queue behind the
        // suites of other sessions (it did, for more than ten minutes), as the fixture runs of `ui/e2e/hub.ts`.
        .env("TESTING_QUEUE", "off")
        .status()
        .expect("nvim runs");
    assert_eq!(status.code(), Some(1), "a red run ends with exit 1");
}

#[tokio::test]
async fn a_real_run_is_seen_by_the_watcher_and_its_findings_are_one_document() {
    let _one_at_a_time = STEPPING.lock().await;
    let fx = Fixture::new();
    let env = Env::from_process();
    let file = FileConfig::<TestingSettings> {
        vault: Some(fx.root()),
        ..FileConfig::default()
    };
    if engine_or_skip(&fx.root()).await.is_none() {
        return;
    }
    let setup = discover(&DISCOVERY, &file, AppInputs::default(), &env)
        .await
        .expect("the engine was found a moment ago");
    let config = cli_config(&setup, env);
    let (nvim, script) = (config.nvim.clone(), config.script.clone());
    let engine = CliEngine::new(config);
    let info = probe(&engine).await.expect("hello");
    let control = Secret::generate(TOKEN_BYTES).unwrap();
    let server = testing_hub::start(testing_hub::Start {
        addr: "127.0.0.1:0".parse().unwrap(),
        limits: Limits {
            snapshot_max_age: None,
            ..Limits::default()
        },
        clock: Arc::new(ManualClock::new()),
        pairing_ttl: Duration::from_secs(60),
        control_secret: control.clone(),
        instance: Secret::generate(CODE_BYTES).unwrap(),
        status: appkit_hub::HubStatus {
            engine_ready: true,
            problem: None,
            capabilities: info.capabilities,
        },
        engine: Some(Arc::new(engine) as Arc<dyn Engine>),
        ask: fx.ask(),
        origins: Origins::default(),
        watch: Some(Watch {
            state_dir: fx.dir.join("state"),
            refresh: RefreshOptions::default(),
        }),
        step: None,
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
    let fleet = || async { get(&server, &route_of("fleet"), Some(&token)).await };

    let before = fleet().await.json();
    let row = |doc: &Value| {
        doc["repos"]
            .as_array()
            .unwrap()
            .iter()
            .find(|r| r["name"] == "alpha.nvim")
            .cloned()
            .unwrap()
    };
    let key = row(&before)["key"].as_str().unwrap().to_owned();
    assert!(row(&before)["local"].is_null(), "no run yet: {before}");

    // With no run, no finding is an empty list in one document.
    let none = get(
        &server,
        &format!("{}?key={key}", route_of("finding")),
        Some(&token),
    )
    .await;
    assert_eq!(none.status, 200, "{none:?}");
    assert_eq!(none.json()["kind"], "findings");
    assert_eq!(none.json()["findings"], serde_json::json!([]));

    let mut stream = Stream::open(&server, &route_of("events"), &token).await;
    stream.until("event: hello").await;
    // Kept by the task and given back: the hub reads below this folder until the end of the test.
    let fx = tokio::task::spawn_blocking(move || {
        a_red_run(&fx, "alpha.nvim", &nvim, &script);
        fx
    })
    .await
    .unwrap();

    // Nothing asks: the stream says the fleet changed, and the next read shows the red run.
    stream
        .until_within("event: fleet", Duration::from_secs(30))
        .await;
    let after = fleet().await.json();
    assert_ne!(after["digest"], before["digest"]);
    assert_eq!(row(&after)["local"]["verdict"], "red", "{after}");

    let found = get(
        &server,
        &format!("{}?key={key}", route_of("finding")),
        Some(&token),
    )
    .await;
    assert_eq!(found.status, 200, "{found:?}");
    let list = found.json();
    let list = list["findings"].as_array().unwrap();
    assert_eq!(list.len(), 1, "{list:?}");
    assert_eq!(list[0]["schema"], "testing-finding/1");
    assert_eq!(list[0]["kind"], "case");
    drop(fx);
}

fn route_of(name: &str) -> String {
    testing_hub::IDENTITY.route(name)
}

/// The sheet of the fixture's `alpha.nvim`: two steps in the child editor, the second looks at what the first set.
const SMOKE_SHEET: &str = r#"return {
  id = "alpha.smoke",
  title = "alpha smoke",
  engine = "rpc",
  steps = {
    { lua = "vim.g.alpha_smoke = 1", note = "set the value" },
    { expect = "vim.g.alpha_smoke == 1", note = "the value holds" },
  },
}
"#;

/// The tests of this file, one at a time: each starts the engine (a Neovim), most a hub and some `sheets step` with
/// its child editor. Eleven at once are more Neovims than a loaded machine answers in time: on the runner, beside
/// the builds of other sessions, the probe of Neovim ran into its 10 s and requests into the hub's 30 s (CI run
/// 43642618230, twice). One after the other they take about as long as the slowest ones took together.
static STEPPING: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

/// The hub with the real engine and its `testing sheets step`, started with this environment: the trust of the
/// root (or none) goes to the child as from a terminal.
async fn hub_stepping(fx: &Fixture, trust: bool) -> Option<(appkit_hub::RunningServer, String)> {
    hub_with_children(fx, trust, Vec::new(), Vec::new(), None).await
}

/// [`hub_stepping`], with more variables for the children the hub starts (a release step reads where the list of
/// reviewed commits is), variables of the person's environment the hub is started with (`shell`: which of them reach
/// its children is the hub's own choice) and the vault of the tasks the person named (`tasks_vault`).
async fn hub_with_children(
    fx: &Fixture,
    trust: bool,
    more: Vec<(std::ffi::OsString, std::ffi::OsString)>,
    shell: Vec<(String, String)>,
    tasks_vault: Option<std::path::PathBuf>,
) -> Option<(appkit_hub::RunningServer, String)> {
    let repo = fx.root().join("alpha.nvim");
    std::fs::create_dir_all(repo.join("TESTS").join("sheets")).unwrap();
    std::fs::write(
        repo.join("TESTS").join("minimal_init.lua"),
        "-- the child editor of the sheets\n",
    )
    .unwrap();
    std::fs::write(
        repo.join("TESTS").join("sheets").join("smoke.sheet.lua"),
        SMOKE_SHEET,
    )
    .unwrap();
    let mut pairs: Vec<(String, String)> = std::env::vars()
        // The checkout of tasks.nvim of this machine is not the test's: a test that wants one names it in `shell`.
        .filter(|(k, _)| {
            ![
                "TESTING_TRUST_ROOTS",
                "TESTING_TRUST",
                "CI",
                "TASKS_NVIM_DIR",
                "XDG_STATE_HOME",
                "TESTING_METRICS_FILE",
            ]
            .contains(&k.as_str())
                && !shell.iter().any(|(s, _)| s == k)
        })
        .collect();
    // Neovim's state folder of the runs is the fixture's own, never the one of whoever runs the tests: whatever a run
    // keeps there (a run given no `--state-dir`) stays in the fixture.
    if !shell.iter().any(|(k, _)| k == "XDG_STATE_HOME") {
        pairs.push((
            "XDG_STATE_HOME".to_owned(),
            fx.dir.join("xdg-state").display().to_string(),
        ));
    }
    // and a run of the hub counts in the fixture's metrics file (the hub passes it on), never in the person's
    if !shell.iter().any(|(k, _)| k == "TESTING_METRICS_FILE") {
        pairs.push((
            "TESTING_METRICS_FILE".to_owned(),
            fx.dir.join("metrics.jsonl").display().to_string(),
        ));
    }
    pairs.extend(shell);
    if trust {
        pairs.push((
            "TESTING_TRUST_ROOTS".to_owned(),
            fx.root().display().to_string(),
        ));
    }
    let env = Env::from_pairs(pairs);
    let file = FileConfig::<TestingSettings> {
        vault: Some(fx.root()),
        ..FileConfig::default()
    };
    engine_or_skip(&fx.root()).await?;
    let setup = discover(&DISCOVERY, &file, AppInputs::default(), &env)
        .await
        .expect("the engine was found a moment ago");
    let mut step = testing_hub::sheetstep::StepProgram::from_setup(&setup, &env);
    step.env.extend(more);
    let engine = CliEngine::new(cli_config(&setup, env));
    let info = probe(&engine).await.expect("hello");
    let control = Secret::generate(TOKEN_BYTES).unwrap();
    let server = testing_hub::start(testing_hub::Start {
        addr: "127.0.0.1:0".parse().unwrap(),
        limits: Limits::default(),
        clock: Arc::new(ManualClock::new()),
        pairing_ttl: Duration::from_secs(60),
        control_secret: control.clone(),
        instance: Secret::generate(CODE_BYTES).unwrap(),
        status: appkit_hub::HubStatus {
            engine_ready: true,
            problem: None,
            capabilities: info.capabilities,
        },
        engine: Some(Arc::new(engine) as Arc<dyn Engine>),
        ask: fx.ask(),
        origins: Origins::default(),
        watch: None,
        step: Some(step),
        tasks_vault,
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
    Some((server, token))
}

/// The key of alpha.nvim in the fleet of the real engine.
async fn alpha_key(server: &appkit_hub::RunningServer, token: &str) -> String {
    key_of(server, token, "alpha.nvim").await
}

/// The key of a repository of the fleet the hub serves, by its name.
async fn key_of(server: &appkit_hub::RunningServer, token: &str, name: &str) -> String {
    let fleet = get(server, &route_of("fleet"), Some(token)).await.json();
    fleet["repos"]
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["name"] == name)
        .and_then(|r| r["key"].as_str())
        .unwrap()
        .to_owned()
}

/// The whole answer of `GET cases/changed` for the repository with this key.
async fn cases_changed(server: &appkit_hub::RunningServer, token: &str, key: &str) -> Value {
    let r = get(
        server,
        &format!("{}?key={key}", route_of("cases/changed")),
        Some(token),
    )
    .await;
    assert_eq!(r.status, 200, "{r:?}");
    r.json()
}

/// The files that differ from the last commit for the repository with this key (`GET cases/changed`).
async fn changed_files(server: &appkit_hub::RunningServer, token: &str, key: &str) -> Value {
    let r = get(
        server,
        &format!("{}?key={key}", route_of("cases/changed")),
        Some(token),
    )
    .await;
    assert_eq!(r.status, 200, "{r:?}");
    r.json()["files"].clone()
}

/// The editor marks a file of `TESTS/cases` that differs from the last commit: the hub asks the real engine
/// (`testing call cases`), which asks git; the hub itself starts no git. alpha.nvim is a repository of git without a
/// commit: a file not ignored is new, an ignored one is as committed. beta.nvim is no repository of git: nothing
/// differs.
#[tokio::test]
async fn the_real_engine_says_which_files_of_the_cases_are_not_committed() {
    let _one_at_a_time = STEPPING.lock().await;
    let fx = Fixture::new();
    for name in ["alpha.nvim", "beta.nvim"] {
        let cases = fx.root().join(name).join("TESTS").join("cases");
        std::fs::create_dir_all(&cases).unwrap();
        for file in ["a.case.json", "b.case.json"] {
            std::fs::write(cases.join(file), "{}\n").unwrap();
        }
    }
    let alpha = fx.root().join("alpha.nvim");
    std::fs::write(alpha.join(".gitignore"), "TESTS/cases/b.case.json\n").unwrap();
    let init = Command::new("git")
        .args(["init", "--quiet"])
        .current_dir(&alpha)
        .output()
        .expect("git");
    assert!(init.status.success(), "{init:?}");
    let Some((server, token)) = hub_stepping(&fx, false).await else {
        return;
    };
    let alpha_key = key_of(&server, &token, "alpha.nvim").await;
    assert_eq!(
        changed_files(&server, &token, &alpha_key).await,
        serde_json::json!(["a.case.json"])
    );
    let beta_key = key_of(&server, &token, "beta.nvim").await;
    assert_eq!(
        changed_files(&server, &token, &beta_key).await,
        serde_json::json!([])
    );
}

/// The state of the run once `running` is false, within a patience.
async fn run_ended(server: &appkit_hub::RunningServer, token: &str) -> Value {
    let end = std::time::Instant::now() + Duration::from_secs(60);
    loop {
        let state = get(server, &route_of("sheet-step"), Some(token))
            .await
            .json();
        if state["running"] == false {
            return state;
        }
        assert!(
            std::time::Instant::now() < end,
            "the run did not end: {state}"
        );
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
}

/// A real sheet of a repository of the fixture, run step by step through the hub by the real `testing sheets step`:
/// the child editor runs unseen, the page gets its steps, its screen as text and the green end.
#[tokio::test]
async fn a_real_sheet_runs_step_by_step_through_the_hub() {
    let fx = Fixture::new();
    let _one_at_a_time = STEPPING.lock().await;
    let Some((server, token)) = hub_stepping(&fx, true).await else {
        return;
    };
    let key = alpha_key(&server, &token).await;
    let listed = get(
        &server,
        &format!("{}?key={key}", route_of("sheet-step/sheets")),
        Some(&token),
    )
    .await;
    assert_eq!(listed.status, 200, "{listed:?}");
    assert_eq!(listed.json()["sheets"], serde_json::json!(["smoke"]));

    let started = common::post(
        &server,
        &route_of("sheet-step/start"),
        Some(&token),
        &serde_json::json!({ "key": key, "sheet": "smoke" }).to_string(),
    )
    .await;
    assert_eq!(started.status, 200, "{started:?}");
    let state = started.json();
    assert_eq!(state["running"], true, "{state}");
    assert_eq!(state["events"][0]["event"], "start", "{state}");
    assert_eq!(state["events"][0]["id"], "alpha.smoke");
    assert!(state["events"][0].get("root").is_none(), "{state}");
    let shown = fx.dir.display().to_string();
    assert!(
        !started.body.contains(&shown) && !started.body.contains(&shown.replace('\\', "/")),
        "a path of the fixture reached the page: {}",
        started.body
    );

    for (command, at) in [("next", 1), ("continue", 2)] {
        // Paused before the step, at a stop of its own: the command for that stop goes through.
        let end = std::time::Instant::now() + Duration::from_secs(60);
        let stop = loop {
            let state = get(&server, &route_of("sheet-step"), Some(&token))
                .await
                .json();
            if let Some(stop) = state["stop"].as_u64() {
                let last = state["events"].as_array().unwrap().last().cloned();
                assert!(last.is_some_and(|e| e["event"] == "paused"), "{state}");
                break stop;
            }
            assert!(std::time::Instant::now() < end, "{state}");
            tokio::time::sleep(Duration::from_millis(100)).await;
        };
        assert_eq!(
            stop, at,
            "the stops of the engine are counted as it says them"
        );
        let body = serde_json::json!({ "command": command, "stop": stop }).to_string();
        let r = common::post(
            &server,
            &route_of("sheet-step/command"),
            Some(&token),
            &body,
        )
        .await;
        assert_eq!(r.status, 200, "{r:?}");
        // The same command again, as a second window would send it: the engine would queue it and run on from
        // its next stop.
        let again = common::post(
            &server,
            &route_of("sheet-step/command"),
            Some(&token),
            &body,
        )
        .await;
        assert_eq!(again.status, 409, "{again:?}");
        assert_eq!(again.json()["error"]["code"], "stale");
    }
    let state = run_ended(&server, &token).await;
    let events = state["events"].as_array().unwrap();
    let last = events.last().unwrap();
    assert_eq!(last["event"], "end", "{state}");
    assert_eq!(last["status"], "pass", "{state}");
    assert_eq!(last["verdict"], true);
    let step1 = events
        .iter()
        .find(|e| e["event"] == "step-after" && e["n"] == 1)
        .unwrap();
    assert_eq!(step1["status"], "pass", "{step1}");
    assert!(
        step1["screen"].is_array(),
        "an rpc sheet leaves its screen as text: {step1}"
    );
    server.shutdown().await;
}

/// The trust gate of testing.nvim holds for a run from the page: a root that is not trusted is refused by the engine
/// before anything runs, and the page gets the reason, without the path.
#[tokio::test]
async fn a_run_in_a_root_that_is_not_trusted_is_refused_by_the_engine() {
    let fx = Fixture::new();
    let _one_at_a_time = STEPPING.lock().await;
    let Some((server, token)) = hub_stepping(&fx, false).await else {
        return;
    };
    let key = alpha_key(&server, &token).await;
    let r = common::post(
        &server,
        &route_of("sheet-step/start"),
        Some(&token),
        &serde_json::json!({ "key": key, "sheet": "smoke" }).to_string(),
    )
    .await;
    assert_eq!(r.status, 422, "{r:?}");
    assert_eq!(r.json()["error"]["code"], "refused");
    assert_eq!(r.json()["error"]["exit"], 2);
    let message = r.json()["error"]["message"].as_str().unwrap().to_owned();
    assert!(message.contains("trust"), "{message}");
    let shown = fx.dir.display().to_string();
    assert!(
        !message.contains(&shown) && !message.contains(&shown.replace('\\', "/")),
        "{message}"
    );
    server.shutdown().await;
}

/// `abort` from the page reaches the real engine as its own command: the child takes its editor down and says
/// `end` (aborted) by itself, within the grace, so that nothing has to be killed.
#[tokio::test]
async fn an_abort_from_the_page_ends_the_real_engine_with_its_own_end() {
    let fx = Fixture::new();
    let _one_at_a_time = STEPPING.lock().await;
    let Some((server, token)) = hub_stepping(&fx, true).await else {
        return;
    };
    let key = alpha_key(&server, &token).await;
    let started = common::post(
        &server,
        &route_of("sheet-step/start"),
        Some(&token),
        &serde_json::json!({ "key": key, "sheet": "smoke" }).to_string(),
    )
    .await;
    assert_eq!(started.status, 200, "{started:?}");
    // Paused before the first step.
    let end = std::time::Instant::now() + Duration::from_secs(60);
    loop {
        let state = get(&server, &route_of("sheet-step"), Some(&token))
            .await
            .json();
        let last = state["events"].as_array().unwrap().last().cloned();
        if last.is_some_and(|e| e["event"] == "paused") {
            break;
        }
        assert!(std::time::Instant::now() < end, "{state}");
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    let r = common::post(
        &server,
        &route_of("sheet-step/command"),
        Some(&token),
        &serde_json::json!({ "command": "abort" }).to_string(),
    )
    .await;
    assert_eq!(r.status, 200, "{r:?}");
    let since = std::time::Instant::now();
    let state = run_ended(&server, &token).await;
    let last = state["events"].as_array().unwrap().last().unwrap().clone();
    assert_eq!(last["event"], "end", "{state}");
    assert_eq!(last["status"], "aborted", "{state}");
    assert!(
        since.elapsed() < testing_hub::sheetstep::GRACE,
        "the child ended by itself, not by the kill: {:?}",
        since.elapsed()
    );
    server.shutdown().await;
}

/// The first step of the release assistant through the real engine: `testing ci release --repos --json` reads the
/// list of reviewed commits where the runner guard keeps it, and the hub hands its repositories on. Nothing asks
/// GitHub here, and nothing is released.
#[tokio::test]
async fn the_real_engine_lists_the_repositories_of_the_runner_guard_for_the_release_assistant() {
    let _one = STEPPING.lock().await;
    let fx = Fixture::new();
    let runners = fx.root().join("runners");
    std::fs::create_dir_all(&runners).unwrap();
    let found = "pull request by eve (2027-01-15)";
    // What leaves the engine names no account.
    let why = serde_json::json!({ "by": ["pull_request"], "day": "2027-01-15" });
    let list = serde_json::json!({
        "v": 1,
        "repos": { "fixture-owner/alpha.nvim": { "mode": "auto", "flipped": found, "shas": [
            { "sha": "1".repeat(40), "at": 1 }, { "sha": "2".repeat(40), "at": 2 },
        ] } },
    });
    let reviewed = runners.join("reviewed.json");
    std::fs::write(&reviewed, list.to_string()).unwrap();
    let before = std::fs::read(&reviewed).unwrap();
    let Some((server, token)) = hub_with_children(
        &fx,
        true,
        vec![("TESTING_RUNNER_ROOT".into(), runners.clone().into())],
        Vec::new(),
        None,
    )
    .await
    else {
        return;
    };
    let r = get(&server, &route_of("release/repos"), Some(&token)).await;
    assert_eq!(r.status, 200, "{r:?}");
    let doc = r.json();
    assert_eq!(doc["kind"], "hub.release.repos", "{doc}");
    assert_eq!(doc["exit"], 0, "{doc}");
    assert_eq!(
        doc["repos"],
        serde_json::json!([{ "name": "fixture-owner/alpha.nvim", "listed": true, "mode": "auto",
                             "guard": "auto", "flipped": why, "reviewed": 2, "ci": null, "red": false }]),
        "{doc}"
    );
    // A repository the engine did not name cannot be asked about, and reading changed nothing of the list.
    let r = get(
        &server,
        &route_of("release/commits?repo=someone/else"),
        Some(&token),
    )
    .await;
    assert_eq!(r.status, 404, "{r:?}");
    // The guard mode for the fleet is the same reading.
    let r = get(&server, &route_of("guard"), Some(&token)).await;
    assert_eq!(r.status, 200, "{r:?}");
    let doc = r.json();
    assert_eq!(
        doc["repos"],
        serde_json::json!([{ "name": "fixture-owner/alpha.nvim", "guard": "auto", "flipped": why }]),
        "{doc}"
    );
    assert_eq!(doc["list"], "read", "{doc}");
    assert_eq!(std::fs::read(&reviewed).unwrap(), before);
    // A list the engine cannot read says so, and names no folder of this PC.
    std::fs::write(&reviewed, "torn").unwrap();
    let doc = get(&server, &route_of("guard"), Some(&token)).await.json();
    assert_eq!(doc["list"], "unread", "{doc}");
    assert!(!doc.to_string().contains("reviewed.json"), "{doc}");
    assert_eq!(std::fs::read(&reviewed).unwrap(), b"torn");
    server.shutdown().await;
    drop(fx);
}

/// The real engine takes the arguments the hub asks for the counts with: `unsupported` and `refused` for a wrong flag look
/// like an older engine, and the page has no section then. The fixture has no telemetry (`no_data`); without docmap.nvim
/// beside the engine its answer is `failed`.
#[tokio::test]
async fn the_real_engine_takes_the_question_for_the_counts_of_functions() {
    let _one = STEPPING.lock().await;
    let fx = Fixture::new();
    std::fs::create_dir_all(fx.root().join("alpha.nvim/lua/alpha")).unwrap();
    let Some((server, token)) = hub_with_children(&fx, true, Vec::new(), Vec::new(), None).await
    else {
        return;
    };
    let key = alpha_key(&server, &token).await;
    let r = get(
        &server,
        &format!("{}?key={key}", route_of("usage")),
        Some(&token),
    )
    .await;
    assert_eq!(r.status, 200, "{r:?}");
    let doc = r.json();
    assert!(
        doc["status"] == "no_data" || doc["status"] == "failed",
        "{doc}"
    );
    server.shutdown().await;
    drop(fx);
}

/// A sheet of the fixture's `alpha.nvim` that names a task; its second step holds or not.
fn task_sheet(id: &str, task: &str, holds: bool) -> String {
    let want = if holds { 1 } else { 2 };
    format!(
        r#"return {{
  id = "{id}",
  title = "{id}",
  task = "{task}",
  engine = "rpc",
  steps = {{
    {{ lua = "vim.g.alpha_task = 1", note = "set the value" }},
    {{ expect = "vim.g.alpha_task == {want}", note = "the value holds" }},
  }},
}}
"#
    )
}

/// The state of a run through the engine once it ended, within a patience.
async fn launch_ended(server: &appkit_hub::RunningServer, token: &str) -> Value {
    let end = std::time::Instant::now() + Duration::from_secs(120);
    loop {
        let state = get(server, &route_of("run"), Some(token)).await.json();
        if state["run"]["running"] == false {
            return state;
        }
        assert!(
            std::time::Instant::now() < end,
            "the run did not end: {state}"
        );
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
}

/// The sheets of a task run through the hub by the real `testing sheets run --task ... --result`: the engine knows
/// the flag (it would refuse the run otherwise), and the hub reads from its document whether a sheet is red. No
/// vault is named here, so nothing is written and the state has no block.
#[tokio::test]
async fn the_real_engine_says_in_its_document_how_the_sheets_of_a_task_ended() {
    let fx = Fixture::new();
    let _one_at_a_time = STEPPING.lock().await;
    let Some((server, token)) = hub_stepping(&fx, true).await else {
        return;
    };
    let sheets = fx.root().join("alpha.nvim").join("TESTS").join("sheets");
    std::fs::write(
        sheets.join("holds.sheet.lua"),
        task_sheet("alpha.holds", "alpha.nvim/holds", true),
    )
    .unwrap();
    std::fs::write(
        sheets.join("breaks.sheet.lua"),
        task_sheet("alpha.breaks", "alpha.nvim/breaks", false),
    )
    .unwrap();
    for (task, exit, verdict, red) in [
        ("alpha.nvim/holds", 0, "green", false),
        ("alpha.nvim/breaks", 1, "red", true),
    ] {
        let body = serde_json::json!({ "task": task }).to_string();
        let r = post(&server, &route_of("run/task"), Some(&token), &body).await;
        assert_eq!(r.status, 202, "{task}: {r:?}");
        let state = launch_ended(&server, &token).await;
        let run = &state["run"];
        assert_eq!(run["exit"], exit, "{task}: {state}");
        assert_eq!(run["verdict"], verdict, "{task}: {state}");
        // From the engine's document, not from the exit code: without one it would be null.
        assert_eq!(run["sheets_red"], red, "{task}: {state}");
        assert_eq!(run["block"], Value::Null, "{task}: {state}");
        // The document is the hub's to read; what the page shows are the lines for a person.
        let output = run["output"].as_str().unwrap();
        assert!(output.contains("sheet alpha."), "{task}: {output}");
        assert!(!output.contains("testing-sheet-run"), "{task}: {output}");
    }
    server.shutdown().await;
    drop(fx);
}

/// The checkout of tasks.nvim for a run that writes into a task: `TASKS_NVIM_DIR`, else `$REPOS_DIR/tasks.nvim`. `None`
/// after saying why there is none (a failure in CI, which fetches the commit of `engine.lock`).
fn tasks_nvim_or_skip() -> Option<std::path::PathBuf> {
    let dir = std::env::var_os("TASKS_NVIM_DIR")
        .map(std::path::PathBuf::from)
        .or_else(|| {
            std::env::var_os("REPOS_DIR").map(|r| std::path::PathBuf::from(r).join("tasks.nvim"))
        });
    match dir {
        Some(dir) if dir.join("lua").join("tasks_nvim").is_dir() => Some(dir),
        other => {
            assert!(
                std::env::var_os("TESTING_HUB_REQUIRE_ENGINE").is_none_or(|v| v != "1"),
                "TESTING_HUB_REQUIRE_ENGINE=1 and no tasks.nvim (TASKS_NVIM_DIR, REPOS_DIR): {other:?}"
            );
            eprintln!("skipped: no tasks.nvim checkout ({other:?})");
            None
        }
    }
}

/// A vault of the test's own under its temp folder, never the person's: the area `alpha.nvim` with one open task and
/// one finished one, in the layout tasks.nvim reads.
fn tasks_vault(fx: &Fixture) -> std::path::PathBuf {
    let vault = fx.dir.join("tasks-vault");
    let open = vault.join("alpha.nvim").join("ROADMAP").join("tasks");
    let done = vault.join("alpha.nvim").join("Backlog").join("TASKS");
    std::fs::create_dir_all(&open).unwrap();
    std::fs::create_dir_all(&done).unwrap();
    std::fs::write(
        vault.join("tasks-vault.json"),
        r#"{ "kind": "tasks.vault", "lang": "en", "layout_version": 1, "plugin": "tasks.nvim", "schema": 1 }"#,
    )
    .unwrap();
    std::fs::write(
        open.join("holds.md"),
        "---\ntitle: Holds\nstatus: open\nkind: task\ncreated: 2026-11-17\nupdated: 2026-11-17\n---\n\n\
         ## Context\n\nA task of the test.\n\n## Notes\n\n- none\n",
    )
    .unwrap();
    std::fs::write(
        done.join("2026-11-17_finished.md"),
        "---\ntitle: Finished\nstatus: done\nkind: task\ncreated: 2026-11-17\nupdated: 2026-11-17\n\
         done_in: by hand\n---\n\n## Notes\n",
    )
    .unwrap();
    vault
}

/// With a vault named, the real engine writes the state of a task's sheets into that task through the real tasks.nvim
/// (found through `TASKS_NVIM_DIR`, which the hub passes on): the block stands in the file. A finished task is not
/// written (`missing`), and without tasks.nvim the run cannot be made (exit 3) and writes nothing.
#[tokio::test]
async fn with_a_vault_the_real_engine_writes_the_sheets_of_a_task_through_tasks_nvim() {
    let Some(tasks_nvim) = tasks_nvim_or_skip() else {
        return;
    };
    let fx = Fixture::new();
    let _one_at_a_time = STEPPING.lock().await;
    let vault = tasks_vault(&fx);
    // `stdpath('data')` of the engine's editor in the test's folder: the plugin folder of lazy on this machine, where
    // the engine looks for tasks.nvim last, is not the test's. Both variables go in as the person's: the hub passes
    // them on (`PASS_THROUGH`), the test does not hand them to the child itself.
    let data = (
        "XDG_DATA_HOME".to_owned(),
        fx.dir.join("data").display().to_string(),
    );
    let Some((server, token)) = hub_with_children(
        &fx,
        true,
        Vec::new(),
        vec![
            (
                "TASKS_NVIM_DIR".to_owned(),
                tasks_nvim.display().to_string(),
            ),
            data.clone(),
        ],
        Some(vault.clone()),
    )
    .await
    else {
        return;
    };
    let sheets = fx.root().join("alpha.nvim").join("TESTS").join("sheets");
    std::fs::write(
        sheets.join("holds.sheet.lua"),
        task_sheet("alpha.holds", "alpha.nvim/holds", true),
    )
    .unwrap();
    std::fs::write(
        sheets.join("finished.sheet.lua"),
        task_sheet("alpha.finished", "alpha.nvim/finished", true),
    )
    .unwrap();
    let task_file = vault
        .join("alpha.nvim")
        .join("ROADMAP")
        .join("tasks")
        .join("holds.md");
    let done_file = vault
        .join("alpha.nvim")
        .join("Backlog")
        .join("TASKS")
        .join("2026-11-17_finished.md");
    let done_before = std::fs::read(&done_file).unwrap();
    let run = |task: &'static str| {
        let server = &server;
        let token = &token;
        async move {
            let body = serde_json::json!({ "task": task }).to_string();
            let r = post(server, &route_of("run/task"), Some(token), &body).await;
            assert_eq!(r.status, 202, "{task}: {r:?}");
            launch_ended(server, token).await
        }
    };

    let state = run("alpha.nvim/holds").await;
    let r = &state["run"];
    assert_eq!(r["exit"], 0, "{state}");
    assert_eq!(r["verdict"], "green", "{state}");
    assert_eq!(r["sheets_red"], false, "{state}");
    assert_eq!(
        r["block"],
        serde_json::json!({ "written": true, "outcome": "changed" }),
        "{state}"
    );
    let text = std::fs::read_to_string(&task_file).unwrap();
    assert!(text.contains("## Test sheets"), "{text}");
    assert!(
        text.contains("<!-- testing:sheets:states alpha.holds=green -->"),
        "{text}"
    );
    // In front of the notes, which stay.
    assert!(
        text.find("## Test sheets") < text.find("## Notes"),
        "{text}"
    );
    // The vault is taken out of what the page sees.
    assert!(!state.to_string().contains("tasks-vault"), "{state}");

    // A finished task is no open task of the vault: green sheets, nothing written, the engine's own word.
    let state = run("alpha.nvim/finished").await;
    let r = &state["run"];
    assert_eq!(r["exit"], 1, "{state}");
    assert_eq!(r["verdict"], "not_written", "{state}");
    assert_eq!(r["sheets_red"], false, "{state}");
    assert_eq!(
        r["block"],
        serde_json::json!({ "written": false, "outcome": "missing" }),
        "{state}"
    );
    assert_eq!(std::fs::read(&done_file).unwrap(), done_before);
    server.shutdown().await;

    // Without tasks.nvim (no TASKS_NVIM_DIR, none beside the vault or in the plugin folder): exit 3, no document, the
    // task stays as the first run left it.
    let written = std::fs::read(&task_file).unwrap();
    let Some((server, token)) =
        hub_with_children(&fx, true, Vec::new(), vec![data], Some(vault.clone())).await
    else {
        return;
    };
    let body = serde_json::json!({ "task": "alpha.nvim/holds" }).to_string();
    let r = post(&server, &route_of("run/task"), Some(&token), &body).await;
    assert_eq!(r.status, 202, "{r:?}");
    let state = launch_ended(&server, &token).await;
    let r = &state["run"];
    assert_eq!(r["exit"], 3, "{state}");
    assert_eq!(r["verdict"], "failed", "{state}");
    assert_eq!(r["block"], Value::Null, "{state}");
    let output = r["output"].as_str().unwrap();
    assert!(output.contains("'tasks.nvim' not found"), "{output}");
    assert_eq!(std::fs::read(&task_file).unwrap(), written);
    server.shutdown().await;
    drop(fx);
}

/// A case that holds and one that breaks, of the engine rpc: they run in the child editor of the fixture.
fn rpc_case(id: &str, holds: bool) -> String {
    let want = if holds { "1" } else { "2" };
    serde_json::json!({
        "schema": "testing-case/1",
        "kind": "case",
        "id": id,
        "title": id,
        "engine": "rpc",
        "steps": [
            { "lua": "vim.g.alpha_case = 1" },
            { "expect": format!("vim.g.alpha_case == {want}") },
        ],
    })
    .to_string()
}

/// The real engine writes a test case as a hand-written sheet where the hub says (`testing sheets lua`): the folder of
/// the sheets is made when it is missing, a sheet that is there stays, and the reason names no path of this machine.
/// The feature catalog of a repository comes with what differs (`cases/changed`, field `features`).
#[tokio::test]
async fn the_real_engine_writes_a_case_as_a_sheet_and_never_over_one() {
    let fx = Fixture::new();
    let _one_at_a_time = STEPPING.lock().await;
    let Some((server, token)) = hub_stepping(&fx, false).await else {
        return;
    };
    let tests = fx.root().join("beta.nvim").join("TESTS");
    std::fs::create_dir_all(tests.join("cases")).unwrap();
    let text = rpc_case("holds", true);
    std::fs::write(tests.join("cases").join("holds.case.json"), &text).unwrap();
    let refused = text
        .replace("\"lua\"", "\"no_such_step\"")
        .replace("holds", "torn");
    std::fs::write(tests.join("cases").join("torn.case.json"), &refused).unwrap();
    let key = key_of(&server, &token, "beta.nvim").await;
    let route = route_of("cases/lua");
    let ask = |file: &str, text: &str| {
        use sha2::Digest as _;
        let sum = sha2::Sha256::digest(text.as_bytes());
        let hex: String = sum.iter().map(|b| format!("{b:02x}")).collect();
        serde_json::json!({ "key": key, "file": file, "digest": format!("sha256:{hex}") })
            .to_string()
    };
    // a case the engine does not load: its reason, and no folder is left behind
    let r = post(
        &server,
        &route,
        Some(&token),
        &ask("torn.case.json", &refused),
    )
    .await;
    assert_eq!(r.status, 422, "{r:?}");
    assert!(!tests.join("sheets").exists(), "{r:?}");
    let r = post(
        &server,
        &route,
        Some(&token),
        &ask("holds.case.json", &text),
    )
    .await;
    assert_eq!(r.status, 200, "{r:?}");
    assert_eq!(r.json()["sheet"], "TESTS/sheets/holds.sheet.lua");
    let sheet = tests.join("sheets").join("holds.sheet.lua");
    let wrote = std::fs::read_to_string(&sheet).unwrap();
    assert!(wrote.contains("vim.g.alpha_case = 1"), "{wrote}");
    std::fs::write(&sheet, "-- mine\n").unwrap();
    let r = post(
        &server,
        &route,
        Some(&token),
        &ask("holds.case.json", &text),
    )
    .await;
    assert_eq!(r.status, 422, "{r:?}");
    let said = r.json()["error"]["message"].as_str().unwrap().to_owned();
    assert!(said.contains("holds.sheet.lua exists"), "{said}");
    assert!(!said.contains(&fx.root().display().to_string()), "{said}");
    assert_eq!(std::fs::read_to_string(&sheet).unwrap(), "-- mine\n");

    assert!(cases_changed(&server, &token, &key).await["features"].is_null());
    std::fs::write(
        tests.join("sheets").join("features.lua"),
        "return { { id = 'add', title = 'Adds two numbers' } }\n",
    )
    .unwrap();
    assert_eq!(
        cases_changed(&server, &token, &key).await["features"],
        serde_json::json!([{ "id": "add", "title": "Adds two numbers" }])
    );
}

/// A window of one button, one box, one text field, shown until its program is ended (the engine ends what it started).
/// `ShowDialog` alone: the engine starts an app as a person does, not hidden.
#[cfg(windows)]
const WINDOW: &str = r#"Add-Type -AssemblyName System.Windows.Forms
$form = New-Object System.Windows.Forms.Form
$form.Text = $args[0]
$form.Width = 320
$form.Height = 220
$save = New-Object System.Windows.Forms.Button
$save.Text = 'Save draft'
$save.Top = 10
$mute = New-Object System.Windows.Forms.CheckBox
$mute.Text = 'Mute alerts'
$mute.Top = 50
$name = New-Object System.Windows.Forms.TextBox
$name.Name = 'nameBox'
$name.AccessibleName = 'Project name'
$name.Top = 90
$form.Controls.AddRange(@($save, $mute, $name))
[void]$form.ShowDialog()
"#;

/// A real window, scanned through the hub: `cases/scan` with the engine `desktop` starts the app of the repository,
/// reads its window through UI Automation (`sheet-driver` of appkit) and gives each element its role, its name and
/// whether its target finds it alone. Without a driver the hub says `skip`, and so does this test: nothing here can be
/// scanned. The same goes for a driver built before it could scan.
#[cfg(windows)]
#[tokio::test]
async fn a_real_window_is_scanned_through_the_hub() {
    let fx = Fixture::new();
    let _one_at_a_time = STEPPING.lock().await;
    let title = format!("testing-desktop scan test {}", std::process::id());
    let script = fx.dir.join("window.ps1");
    std::fs::write(&script, WINDOW).unwrap();
    std::fs::write(
        fx.root().join("beta.nvim").join(".testing.lua"),
        format!(
            "return {{ sheets = {{ apps = {{ demo = {{ run = {{ 'powershell', '-NoProfile', '-STA', '-ExecutionPolicy', \
             'Bypass', '-File', [[{}]], '{title}' }}, window = '{title}' }} }} }} }}\n",
            script.display()
        ),
    )
    .unwrap();
    let Some((server, token)) = hub_stepping(&fx, true).await else {
        return;
    };
    let key = key_of(&server, &token, "beta.nvim").await;
    let ask = serde_json::json!({ "key": key, "app": "demo", "engine": "desktop" }).to_string();
    let r = post(&server, &route_of("cases/scan"), Some(&token), &ask).await;
    if r.status == 422 {
        let error = r.json()["error"].clone();
        let why = error["message"].as_str().unwrap_or_default();
        if error["code"] == "skip" || why.contains("this driver cannot scan yet") {
            eprintln!("n/a  {why}");
            return;
        }
    }
    assert_eq!(r.status, 200, "{r:?}");
    let doc = r.json();
    assert_eq!(doc["scan"]["schema"], "testing-scan/1", "{doc}");
    let elements = doc["scan"]["elements"].as_array().unwrap();
    for (role, name) in [
        ("button", "Save draft"),
        ("checkbox", "Mute alerts"),
        ("edit", "Project name"),
    ] {
        let found: Vec<&Value> = elements.iter().filter(|e| e["name"] == name).collect();
        assert_eq!(found.len(), 1, "{name}: {doc}");
        assert_eq!(found[0]["role"], role, "{doc}");
        assert_eq!(found[0]["unique"], true, "{doc}");
    }
    // the button has no `Name`, so its automation id is its window handle: no name for a target
    let save = elements.iter().find(|e| e["name"] == "Save draft").unwrap();
    assert_eq!(save["suggested"], "save_draft", "{doc}");
}

/// A window that is open already, through the hub: `cases/windows` lists it with its title and program, and
/// `cases/scan` with its id reads it as it is. The window here is the test's own; the titles of the others are never
/// printed. A driver that knows no running windows yet: n/a, as above.
#[cfg(windows)]
#[tokio::test]
async fn a_window_that_is_open_already_is_listed_and_scanned() {
    let fx = Fixture::new();
    let _one_at_a_time = STEPPING.lock().await;
    let title = format!("testing-desktop open window {}", std::process::id());
    let script = fx.dir.join("window.ps1");
    std::fs::write(&script, WINDOW).unwrap();
    let Some((server, token)) = hub_stepping(&fx, true).await else {
        return;
    };
    let key = key_of(&server, &token, "beta.nvim").await;
    let start = appkit_core::child::Start::as_given("the window of the test", "powershell")
        .args(["-NoProfile", "-STA", "-ExecutionPolicy", "Bypass", "-File"])
        .arg(&script)
        .arg(&title)
        .env(appkit_core::child::Environment::Inherited {
            set: Vec::new(),
            remove: Vec::new(),
        });
    let mut window = appkit_core::child::spawn(&start).unwrap();
    // PowerShell runs no script while its stdin is an open pipe
    drop(window.take_stdin());
    let list = format!("{}?key={key}", route_of("cases/windows"));
    let mut found = None;
    for _ in 0..30 {
        let r = get(&server, &list, Some(&token)).await;
        if r.status == 422 {
            let error = r.json()["error"].clone();
            let why = error["message"].as_str().unwrap_or_default();
            if error["code"] == "skip" || why.contains("knows no running windows yet") {
                eprintln!("n/a  {why}");
                window.end().await;
                return;
            }
        }
        assert_eq!(r.status, 200);
        let doc = r.json();
        assert_eq!(doc["kind"], "hub.case-windows");
        found = doc["windows"]
            .as_array()
            .unwrap()
            .iter()
            .find(|w| w["title"] == title)
            .cloned();
        if found.is_some() {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(500)).await;
    }
    let ask = |id: &Value| serde_json::json!({ "key": key, "window": id }).to_string();
    let r = match &found {
        Some(w) => Some(
            post(
                &server,
                &route_of("cases/scan"),
                Some(&token),
                &ask(&w["id"]),
            )
            .await,
        ),
        None => None,
    };
    window.end().await;
    let (found, r) = (found.expect("the window is listed"), r.unwrap());
    assert_eq!(found["minimized"], false, "{found}");
    assert_eq!(found["program"], "powershell.exe", "{found}");
    assert_eq!(r.status, 200, "{r:?}");
    let doc = r.json();
    assert_eq!(doc["scan"]["engine"], "desktop", "{doc}");
    let elements = doc["scan"]["elements"].as_array().unwrap();
    let save: Vec<&Value> = elements
        .iter()
        .filter(|e| e["name"] == "Save draft")
        .collect();
    assert_eq!(save.len(), 1, "{doc}");
    assert_eq!(save[0]["unique"], true, "{doc}");
    // the window is gone: the scan says so, no other window is read in its place
    let gone = post(
        &server,
        &route_of("cases/scan"),
        Some(&token),
        &ask(&found["id"]),
    )
    .await;
    assert_eq!(gone.status, 422, "{gone:?}");
    assert_eq!(gone.json()["error"]["code"], "scan_failed", "{gone:?}");
}

#[cfg(not(windows))]
#[test]
#[ignore = "n/a: sheet-driver lists the running windows on Windows only"]
fn a_window_that_is_open_already_is_listed_and_scanned() {}

/// Shown as ignored elsewhere, with the reason, instead of missing from the list.
#[cfg(not(windows))]
#[test]
#[ignore = "n/a: sheet-driver reads a window through UI Automation, on Windows only"]
fn a_real_window_is_scanned_through_the_hub() {}

/// The last result of each case of a list the hub ran through the real `testing sheets run --list`: the engine keeps
/// it in its state folder, and the hub reads it with what differs (`cases/changed`, field `results`), so it outlives
/// the run the hub holds. A case that never ran is not named.
#[tokio::test]
async fn the_real_engine_keeps_the_last_result_of_each_case_of_a_list_the_hub_ran() {
    let fx = Fixture::new();
    let _one_at_a_time = STEPPING.lock().await;
    let Some((server, token)) = hub_stepping(&fx, true).await else {
        return;
    };
    let cases = fx.root().join("alpha.nvim").join("TESTS").join("cases");
    std::fs::create_dir_all(&cases).unwrap();
    std::fs::write(cases.join("holds.case.json"), rpc_case("holds", true)).unwrap();
    std::fs::write(cases.join("breaks.case.json"), rpc_case("breaks", false)).unwrap();
    std::fs::write(cases.join("idle.case.json"), rpc_case("idle", true)).unwrap();
    std::fs::write(
        cases.join("smoke.list.json"),
        serde_json::json!({
            "schema": "testing-case/1", "kind": "list", "id": "smoke", "title": "smoke",
            "cases": ["holds", "breaks"],
        })
        .to_string(),
    )
    .unwrap();
    let key = alpha_key(&server, &token).await;
    // before any run: the engine says it keeps none
    assert_eq!(
        cases_changed(&server, &token, &key).await["results"],
        serde_json::json!([])
    );
    let body = serde_json::json!({ "key": key, "list": "smoke.list.json" }).to_string();
    let r = post(&server, &route_of("run/list"), Some(&token), &body).await;
    assert_eq!(r.status, 202, "{r:?}");
    let state = launch_ended(&server, &token).await;
    assert_eq!(state["run"]["verdict"], "red", "{state}");
    let doc = cases_changed(&server, &token, &key).await;
    let results = doc["results"].as_array().expect("results").clone();
    let seen: Vec<(&str, &str, &str)> = results
        .iter()
        .map(|r| {
            (
                r["file"].as_str().unwrap(),
                r["id"].as_str().unwrap(),
                r["status"].as_str().unwrap(),
            )
        })
        .collect();
    assert_eq!(
        seen,
        [
            ("breaks.case.json", "breaks", "fail"),
            ("holds.case.json", "holds", "pass"),
        ],
        "{doc} {state}"
    );
    assert!(
        results[0]["message"]
            .as_str()
            .is_some_and(|m| !m.is_empty()),
        "{doc}"
    );
    assert!(results[1].get("message").is_none(), "{doc}");
    assert!(
        results
            .iter()
            .all(|r| r["duration_ms"].is_u64() && r["ts"].is_string()),
        "{doc}"
    );
    // kept in the hub's state folder (`--state-dir`), not in Neovim's state folder of the run's environment
    fn results_file_below(dir: &Path) -> bool {
        std::fs::read_dir(dir)
            .into_iter()
            .flatten()
            .flatten()
            .any(|e| {
                let path = e.path();
                if path.is_dir() {
                    results_file_below(&path)
                } else {
                    path.file_name().is_some_and(|n| n == "sheet-results.json")
                }
            })
    }
    assert!(
        results_file_below(&fx.dir.join("state")),
        "the results are not below the hub's state folder"
    );
    assert!(
        !results_file_below(&fx.dir.join("xdg-state")),
        "the results are below Neovim's state folder of the run"
    );
    server.shutdown().await;
    drop(fx);
}
