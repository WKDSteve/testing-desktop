//! The machines of the pool (`machines`), against a stand-in for the engine's `testing machines --json`
//! (`tests/fixtures/fake-machines.lua`, run by the real Neovim as the hub runs the engine; without one the tests say so
//! and pass, unless `TESTING_HUB_REQUIRE_ENGINE=1`). What is asserted: the argv is the fixed one, the page gets the
//! fields of the contract and no other, a second ask within the fresh time does not start the engine again, and an
//! engine that is slow, old or gone gives a word and, after a good read, the old list marked stale.

use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde_json::Value;
use testing_hub::machines::Machines;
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
    let first = machines.answer().await;
    assert_eq!(first["status"], "ok", "{first}");
    assert_eq!(first["stale"], false);
    assert!(first["fetched"].as_u64().is_some_and(|t| t > 1_700_000_000));
    let list = first["machines"].as_array().expect("a list");
    assert_eq!(list.len(), 2);
    assert_eq!(list[0]["stats"]["runs_7d"], 12);
    assert_eq!(list[1]["state"], "asleep");
    assert!(!first.to_string().contains("192.0.2.10"), "{first}");
    // A second page within the fresh time does not start the engine again.
    let second = machines.answer().await;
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
    let answer = Machines::new(Some(program)).answer().await;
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
    let answer = Machines::new(Some(program)).answer().await;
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
    let good = machines.answer().await;
    assert_eq!(good["status"], "ok", "{good}");
    fixture.mode("slow");
    let began = std::time::Instant::now();
    let late = machines.answer().await;
    assert!(began.elapsed() < Duration::from_secs(20), "the page waited");
    assert_eq!(late["status"], "timeout", "{late}");
    assert_eq!(late["stale"], true);
    assert_eq!(late["fetched"], good["fetched"]);
    assert_eq!(late["machines"].as_array().map(Vec::len), Some(2));
}
