//! The machines of the pool (`machines`), against a stand-in for the engine's `testing machines --json`
//! (`tests/fixtures/fake-machines.lua`, run by the real Neovim as the hub runs the engine; without one the tests say so
//! and pass, unless `TESTING_HUB_REQUIRE_ENGINE=1`). What is asserted: the argv is the fixed one, the page gets the
//! fields of the contract and no other, a second ask within the fresh time does not start the engine again, and an
//! engine that is slow, old or gone gives a word and, after a good read, the old list marked stale.

use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde_json::Value;
use testing_hub::machines::{Ask, Machines, RunsAsk};
use testing_hub::sheetstep::StepProgram;

const DOC: &str = r#"{ "schema": "testing-machines/1", "generated": "2026-12-23T19:00:00Z",
  "machines": [ { "id": "box1", "label": "box1", "kind": "ssh", "state": "online", "addr": "192.0.2.10",
    "checked": "2026-12-23T19:00:00Z", "capabilities": ["linux","rust"], "slots": 1, "wake": true,
    "load": { "cpu_percent": 12, "mem_free_mb": 4100 },
    "current": { "what": "ci commit", "repo": "x.nvim", "sha": "0123abcd", "since": "2026-12-23T18:58:00Z" },
    "last": [ { "repo": "x.nvim", "sha": "0123abcd", "verdict": "CLEAN", "at": "2026-12-23T18:50:00Z", "duration_s": 164 } ],
    "stats": { "runs_7d": 12, "busy_s_7d": 4200, "green_7d": 11 } },
  { "id": "box2", "state": "asleep", "wake": true } ] }"#;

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

struct Fixture {
    dir: appkit_scratch::Scratch,
}

impl Fixture {
    fn new() -> Self {
        let dir = appkit_scratch::Scratch::new("machines");
        std::fs::write(dir.join("doc.json"), DOC).unwrap();
        Self { dir }
    }

    fn program_or_skip(&self) -> Option<StepProgram> {
        match nvim() {
            Ok(nvim) => {
                let script = Path::new(env!("CARGO_MANIFEST_DIR"))
                    .join("tests")
                    .join("fixtures")
                    .join("fake-machines.lua");
                let mut env: Vec<(OsString, OsString)> =
                    ["PATH", "SystemRoot", "TEMP", "TMP", "HOME", "USERPROFILE"]
                        .iter()
                        .filter_map(|n| std::env::var_os(n).map(|v| (OsString::from(n), v)))
                        .collect();
                env.push((
                    OsString::from("FAKE_MACHINES_DIR"),
                    self.dir.as_os_str().into(),
                ));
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

    fn asked(&self) -> Vec<String> {
        std::fs::read_to_string(self.dir.join("argv.txt"))
            .unwrap_or_default()
            .lines()
            .map(str::to_owned)
            .collect()
    }

    fn mode(&self, mode: &str) {
        std::fs::write(self.dir.join("mode.txt"), mode).unwrap();
    }
}

#[tokio::test]
async fn the_hub_asks_the_fixed_command_once_and_passes_on_the_contract_only() {
    let fixture = Fixture::new();
    let Some(program) = fixture.program_or_skip() else {
        return;
    };
    let machines = Machines::new(Some(program));
    let first = machines.answer(Ask::default()).await;
    assert_eq!(first["status"], "ok", "{first}");
    assert_eq!(first["stale"], false);
    assert!(first["fetched"].as_u64().is_some_and(|t| t > 1_700_000_000));
    let list = first["machines"].as_array().expect("a list");
    assert_eq!(list.len(), 2);
    assert_eq!(list[0]["stats"]["runs_7d"], 12);
    assert_eq!(list[1]["state"], "asleep");
    assert!(!first.to_string().contains("192.0.2.10"), "{first}");
    // A second page within the fresh time does not start the engine again.
    let second = machines.answer(Ask::default()).await;
    assert_eq!(second["fetched"], first["fetched"]);
    assert_eq!(fixture.asked(), ["machines --json"]);
}

#[tokio::test]
async fn an_engine_without_the_command_is_told_in_a_word() {
    let fixture = Fixture::new();
    let Some(program) = fixture.program_or_skip() else {
        return;
    };
    fixture.mode("old");
    let answer = Machines::new(Some(program)).answer(Ask::default()).await;
    assert_eq!(answer["status"], "unsupported", "{answer}");
    assert_eq!(answer["machines"], Value::Array(vec![]));
    assert!(answer["fetched"].is_null());
}

#[tokio::test]
async fn a_command_that_fails_by_itself_is_not_told_as_an_old_engine() {
    let fixture = Fixture::new();
    let Some(program) = fixture.program_or_skip() else {
        return;
    };
    fixture.mode("broken");
    let answer = Machines::new(Some(program)).answer(Ask::default()).await;
    assert_eq!(answer["status"], "failed", "{answer}");
    assert!(!answer.to_string().contains("boom"), "{answer}");
}

#[tokio::test]
async fn a_slow_engine_does_not_hold_the_page_and_the_old_list_comes_back_stale() {
    let fixture = Fixture::new();
    let Some(program) = fixture.program_or_skip() else {
        return;
    };
    // fresh time zero: every ask reads again
    let machines =
        Machines::new(Some(program)).with_times(Duration::from_secs(6), Duration::from_millis(0));
    let good = machines.answer(Ask::default()).await;
    assert_eq!(good["status"], "ok", "{good}");
    fixture.mode("slow");
    let began = std::time::Instant::now();
    let late = machines.answer(Ask::default()).await;
    assert!(began.elapsed() < Duration::from_secs(20), "the page waited");
    assert_eq!(late["status"], "timeout", "{late}");
    assert_eq!(late["stale"], true);
    assert_eq!(late["fetched"], good["fetched"]);
    assert_eq!(late["machines"].as_array().map(Vec::len), Some(2));
}

const HISTORY: &str = r#"{ "schema": "testing-machines/1", "tz": "+01:00", "machines": [ { "id": "box1", "state": "asleep",
  "history": { "since": "2026-01-02", "totals": { "runs": 3, "busy_s": 60 }, "days": [ { "day": "2026-01-10", "runs": 3 } ] } } ] }"#;

fn month() -> Ask {
    Ask::from_query(Some("days=30")).unwrap()
}

#[tokio::test]
async fn a_period_asks_for_the_history_and_only_the_button_asks_the_machines() {
    let fixture = Fixture::new();
    let Some(program) = fixture.program_or_skip() else {
        return;
    };
    std::fs::write(fixture.dir.join("history.json"), HISTORY).unwrap();
    let machines = Machines::new(Some(program));
    let first = machines.answer(month()).await;
    assert_eq!(first["days"], 30, "{first}");
    assert_eq!(first["tz"], "+01:00");
    assert_eq!(first["machines"][0]["history"]["totals"]["runs"], 3);
    // Another period, and none, are lists of their own; the same one is held.
    machines.answer(month()).await;
    let plain = machines.answer(Ask::default()).await;
    assert!(plain.get("days").is_none(), "{plain}");
    assert!(plain["machines"][0].get("history").is_none(), "{plain}");
    let fresh = machines
        .answer(Ask::from_query(Some("days=30&refresh=1")).unwrap())
        .await;
    assert_eq!(fresh["status"], "ok", "{fresh}");
    assert_eq!(
        fixture.asked(),
        [
            "machines --json --history=30 --timeout=4",
            "machines --json",
            "machines --json --history=30 --timeout=4 --refresh"
        ]
    );
}

#[tokio::test]
async fn two_pages_that_want_the_machines_asked_at_once_ask_them_once() {
    let fixture = Fixture::new();
    let Some(program) = fixture.program_or_skip() else {
        return;
    };
    std::fs::write(fixture.dir.join("history.json"), HISTORY).unwrap();
    let machines = Machines::new(Some(program));
    let again = Ask::from_query(Some("days=30&refresh=1")).unwrap();
    let (one, two) = tokio::join!(machines.answer(again), machines.answer(again));
    assert_eq!(one["status"], "ok", "{one}");
    assert_eq!(one, two);
    assert_eq!(
        fixture.asked(),
        ["machines --json --history=30 --timeout=4 --refresh"]
    );
    // One that comes later asks anew.
    machines.answer(again).await;
    assert_eq!(fixture.asked().len(), 2);
}

#[tokio::test]
async fn an_engine_without_a_history_gives_the_list_as_before() {
    let fixture = Fixture::new();
    let Some(program) = fixture.program_or_skip() else {
        return;
    };
    // no history.json: the stand-in refuses `--history`, as the engine of before does
    let machines = Machines::new(Some(program));
    let answer = machines.answer(month()).await;
    assert_eq!(answer["status"], "ok", "{answer}");
    assert_eq!(answer["machines"][0]["stats"]["runs_7d"], 12);
    assert!(answer["machines"][0].get("history").is_none());
    assert_eq!(
        fixture.asked(),
        [
            "machines --json --history=30 --timeout=4",
            "machines --json"
        ]
    );
    // the single runs are told as not supported, in the same way
    let runs = machines
        .runs(&RunsAsk::from_query(Some("machine=box1")).unwrap())
        .await;
    assert_eq!(runs["status"], "unsupported", "{runs}");
}

#[tokio::test]
async fn the_runs_are_a_page_with_the_cursor_of_the_next() {
    let fixture = Fixture::new();
    let Some(program) = fixture.program_or_skip() else {
        return;
    };
    std::fs::write(
        fixture.dir.join("runs.json"),
        r#"{ "schema": "testing-machine-runs/1", "runs": [ { "machine": "box1", "at": "2026-01-10T11:02:00Z", "kind": "ci",
          "repo": "x.nvim", "verdict": "green", "duration_s": 5, "cwd": "/home/x" } ], "next": "2-b" }"#,
    )
    .unwrap();
    let machines = Machines::new(Some(program));
    let ask = RunsAsk::from_query(Some("repo=x.nvim&day=2026-01-10&cursor=1-a")).unwrap();
    let page = machines.runs(&ask).await;
    assert_eq!(page["kind"], "hub.machine-runs");
    assert_eq!(page["status"], "ok", "{page}");
    assert_eq!(page["next"], "2-b");
    assert_eq!(page["runs"][0]["machine"], "box1");
    assert!(!page.to_string().contains("/home/x"), "{page}");
    assert_eq!(
        fixture.asked(),
        ["machines runs --json --limit=50 --repo=x.nvim --day=2026-01-10 --cursor=1-a"]
    );
}
