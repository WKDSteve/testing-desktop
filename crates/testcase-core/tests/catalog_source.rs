//! `fixtures/testing-sheet-steps.json` is no file of testing.nvim but what `testing call steps` prints: the steps and
//! their fields come from one source, the engine of `engine.lock`. This test asks that engine and compares. It runs
//! when the checkout (`TESTING_ENGINE_DIR`, else `$REPOS_DIR/testing.nvim`) has the pinned commit out, as in CI; any
//! other checkout says so and passes, unless `TESTING_HUB_REQUIRE_ENGINE=1` (CI).

use std::path::{Path, PathBuf};
use std::process::Command;

fn repo_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

fn pinned() -> String {
    let text = std::fs::read_to_string(repo_root().join("engine.lock")).unwrap();
    text.lines()
        .filter_map(|l| l.split_once('='))
        .find(|(k, _)| k.trim() == "commit")
        .map(|(_, v)| v.trim().to_owned())
        .expect("engine.lock names a commit")
}

fn required() -> bool {
    std::env::var_os("TESTING_HUB_REQUIRE_ENGINE").is_some_and(|v| v == "1")
}

/// The checkout of the engine when it has the pinned commit out, else why not.
fn pinned_checkout() -> Result<PathBuf, String> {
    let dir = std::env::var_os("TESTING_ENGINE_DIR")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("REPOS_DIR").map(|r| PathBuf::from(r).join("testing.nvim")))
        .filter(|d| d.join("scripts").join("testing.lua").is_file())
        .ok_or("no testing.nvim checkout")?;
    let out = Command::new("git")
        .arg("-C")
        .arg(&dir)
        .args(["rev-parse", "HEAD"])
        .output()
        .map_err(|e| format!("git: {e}"))?;
    let head = String::from_utf8_lossy(&out.stdout).trim().to_owned();
    let commit = pinned();
    if head == commit {
        Ok(dir)
    } else {
        Err(format!("{} has {head} out, not {commit}", dir.display()))
    }
}

#[test]
fn the_catalog_fixture_is_what_the_pinned_engine_prints() {
    let dir = match pinned_checkout() {
        Ok(dir) => dir,
        Err(why) => {
            assert!(!required(), "TESTING_HUB_REQUIRE_ENGINE=1: {why}");
            eprintln!("skipped: {why}");
            return;
        }
    };
    let out = Command::new("nvim")
        .args(["-n", "-i", "NONE", "--headless", "-u", "NONE", "-l"])
        .arg(dir.join("scripts").join("testing.lua"))
        .args(["call", "steps"])
        .current_dir(std::env::temp_dir())
        .output()
        .expect("nvim runs");
    assert!(
        out.status.success(),
        "testing call steps: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    // stdout of Neovim ends its line with CRLF on Windows; the fixture is LF.
    let printed: Vec<u8> = out.stdout.into_iter().filter(|b| *b != b'\r').collect();
    let ours = std::fs::read(
        Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/testing-sheet-steps.json"),
    )
    .unwrap();
    assert!(
        ours == printed,
        "tests/fixtures/testing-sheet-steps.json is not what `testing call steps` prints at {}",
        pinned()
    );
}
