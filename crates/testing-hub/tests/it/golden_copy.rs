//! The golden documents of `tests/fixtures/golden` and the types of the page (`ui/src/lib/contract.d.ts`) are
//! copies of testing.nvim's at the commit of `engine.lock`: a bump of the pin that changes the contract shows here.
//! The files are read from that commit (`git show`), whatever the checkout has out. The checkout is
//! `TESTING_ENGINE_DIR`, else `$REPOS_DIR/testing.nvim`; without one the test says so and passes, unless
//! `TESTING_HUB_REQUIRE_ENGINE=1` (CI).

use std::path::{Path, PathBuf};
use std::process::Command;

/// Each copy (relative to this repository) and the file of testing.nvim it is a copy of.
const COPIES: [(&str, &str); 26] = [
    (
        "crates/testing-hub/tests/fixtures/golden/findings.json",
        "TESTS/golden/testing-export-1-findings/findings.json",
    ),
    (
        "crates/testing-hub/tests/fixtures/golden/fleet.json",
        "TESTS/golden/testing-export-1/fleet.json",
    ),
    (
        "crates/testing-hub/tests/fixtures/golden/repo.json",
        "TESTS/golden/testing-export-1/repos/beta.nvim-ac6d3a4ece7f.json",
    ),
    (
        "crates/testing-hub/tests/fixtures/golden/hello.json",
        "TESTS/golden/testing-export-1-hello/hello.json",
    ),
    // The document of `testing call usage` the hub reads (`usage::parse`).
    (
        "crates/testing-hub/tests/fixtures/golden/usage.json",
        "TESTS/golden/testing-usage-1/usage.json",
    ),
    // The answer of `testing call cases` the hub reads (`cases::changed`): what differs, and the last result of each case.
    (
        "crates/testing-hub/tests/fixtures/golden/cases.json",
        "TESTS/golden/testing-export-1-cases/cases.json",
    ),
    (
        "ui/src/lib/contract.d.ts",
        "schemas/testing-export/1/testing-export.d.ts",
    ),
    // The schema the check of the web page is compiled from (ui/web/gen-validate.mjs).
    (
        "ui/src/web/testing-export.schema.json",
        "schemas/testing-export/1/testing-export.schema.json",
    ),
    // The schema the check of a recording's lines is compiled from (the replay of a stepped run in the web page).
    (
        "ui/src/web/testing-sheet-session.schema.json",
        "schemas/testing-sheet-session/1/testing-sheet-session.schema.json",
    ),
    // The document of a run of sheets the hub reads (`launch::sheet_result`): what its fields mean is said there.
    (
        "crates/testing-hub/tests/fixtures/testing-sheet-run.schema.json",
        "schemas/testing-sheet-run/1/testing-sheet-run.schema.json",
    ),
    // A whole export folder: what the web page reads, with its manifest and the sums in it.
    (
        "crates/testing-hub/tests/fixtures/golden-export/testing-export.json",
        "TESTS/golden/testing-export-1/testing-export.json",
    ),
    (
        "crates/testing-hub/tests/fixtures/golden-export/fleet.json",
        "TESTS/golden/testing-export-1/fleet.json",
    ),
    (
        "crates/testing-hub/tests/fixtures/golden-export/repos/alpha.nvim-356bf237c7fc.json",
        "TESTS/golden/testing-export-1/repos/alpha.nvim-356bf237c7fc.json",
    ),
    (
        "crates/testing-hub/tests/fixtures/golden-export/repos/beta.nvim-ac6d3a4ece7f.json",
        "TESTS/golden/testing-export-1/repos/beta.nvim-ac6d3a4ece7f.json",
    ),
    (
        "crates/testing-hub/tests/fixtures/golden-export/repos/gamma.nvim-bed2b5150df9.json",
        "TESTS/golden/testing-export-1/repos/gamma.nvim-bed2b5150df9.json",
    ),
    (
        "crates/testing-hub/tests/fixtures/golden-export/findings/0131da64ae656bac.json",
        "TESTS/golden/testing-export-1/findings/0131da64ae656bac.json",
    ),
    (
        "crates/testing-hub/tests/fixtures/golden-export/findings/27deb46fabd9b7a5.json",
        "TESTS/golden/testing-export-1/findings/27deb46fabd9b7a5.json",
    ),
    (
        "crates/testing-hub/tests/fixtures/golden-export/findings/5af8e067a812c2de.json",
        "TESTS/golden/testing-export-1/findings/5af8e067a812c2de.json",
    ),
    (
        "crates/testing-hub/tests/fixtures/golden-export/findings/b063cb0083d490c6.json",
        "TESTS/golden/testing-export-1/findings/b063cb0083d490c6.json",
    ),
    (
        "crates/testing-hub/tests/fixtures/golden-export/links.json",
        "TESTS/golden/testing-export-1/links.json",
    ),
    // The examples of testing-case/1 the canonical writer and the reader of testcase-core are tested on.
    (
        "crates/testcase-core/tests/fixtures/sign-in.case.json",
        "schemas/testing-case/1/examples/sign-in.case.json",
    ),
    (
        "crates/testcase-core/tests/fixtures/float.case.json",
        "schemas/testing-case/1/examples/float.case.json",
    ),
    (
        "crates/testcase-core/tests/fixtures/order.case.json",
        "schemas/testing-case/1/examples/order.case.json",
    ),
    (
        "crates/testcase-core/tests/fixtures/in-tmux.case.json",
        "schemas/testing-case/1/examples/in-tmux.case.json",
    ),
    (
        "crates/testcase-core/tests/fixtures/login.module.json",
        "schemas/testing-case/1/examples/login.module.json",
    ),
    (
        "crates/testcase-core/tests/fixtures/smoke.list.json",
        "schemas/testing-case/1/examples/smoke.list.json",
    ),
];

fn repo_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

/// The `commit` of `engine.lock`.
fn pinned() -> String {
    let text = std::fs::read_to_string(repo_root().join("engine.lock")).unwrap();
    let commit = text
        .lines()
        .filter_map(|l| l.split_once('='))
        .find(|(k, _)| k.trim() == "commit")
        .map(|(_, v)| v.trim().to_owned())
        .expect("engine.lock names a commit");
    assert!(
        commit.len() == 40 && commit.bytes().all(|b| b.is_ascii_hexdigit()),
        "{commit}"
    );
    commit
}

fn checkout() -> Option<PathBuf> {
    std::env::var_os("TESTING_ENGINE_DIR")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("REPOS_DIR").map(|r| PathBuf::from(r).join("testing.nvim")))
        .filter(|d| d.join("scripts").join("testing.lua").is_file())
}

#[test]
fn the_golden_copies_are_the_files_of_the_pinned_engine() {
    let Some(dir) = checkout() else {
        assert!(
            std::env::var_os("TESTING_HUB_REQUIRE_ENGINE").is_none_or(|v| v != "1"),
            "TESTING_HUB_REQUIRE_ENGINE=1 and no testing.nvim checkout"
        );
        eprintln!("skipped: no testing.nvim checkout");
        return;
    };
    let commit = pinned();
    for (copy, original) in COPIES {
        let out = Command::new("git")
            .arg("-C")
            .arg(&dir)
            .args(["show", &format!("{commit}:{original}")])
            .output()
            .expect("git runs");
        assert!(
            out.status.success(),
            "{original} at {commit}: {}",
            String::from_utf8_lossy(&out.stderr)
        );
        let ours = std::fs::read(repo_root().join(copy)).unwrap();
        // git may hand a text file over with CRLF on Windows (core.autocrlf); the contract is LF.
        let theirs: Vec<u8> = out.stdout.into_iter().filter(|b| *b != b'\r').collect();
        assert_eq!(ours, theirs, "{copy} is not {original} at {commit}");
    }
}

/// Every checkout `engine.lock` pins (testing.nvim, lib.nvim, tasks.nvim) is a whole commit, and the CI fetches each
/// of them in every job that fetches the engine: a pin added to the file but not to `ci.yml` would leave a test of
/// that checkout skipped or failing for a reason that is not its own.
#[test]
fn every_pin_of_engine_lock_is_a_whole_commit_that_the_ci_fetches() {
    let text = std::fs::read_to_string(repo_root().join("engine.lock")).unwrap();
    let pins: Vec<(String, String)> = text
        .lines()
        .filter(|l| !l.trim_start().starts_with('#'))
        .filter_map(|l| l.split_once('='))
        .map(|(k, v)| (k.trim().to_owned(), v.trim().to_owned()))
        .collect();
    let commits: Vec<&(String, String)> =
        pins.iter().filter(|(k, _)| k.ends_with("commit")).collect();
    let names: Vec<&str> = commits.iter().map(|(k, _)| k.as_str()).collect();
    assert_eq!(names, ["commit", "lib_commit", "tasks_commit"], "{text}");
    let ci = std::fs::read_to_string(repo_root().join(".github/workflows/ci.yml")).unwrap();
    let fetches = ci.matches("Fetch the pinned engine").count();
    assert!(fetches >= 2, "{fetches}");
    for (key, commit) in commits {
        assert!(
            commit.len() == 40 && commit.bytes().all(|b| b.is_ascii_hexdigit()),
            "{key} = {commit}"
        );
        let repo_key = key.replace("commit", "repo");
        let repo = &pins
            .iter()
            .find(|(k, _)| *k == repo_key)
            .unwrap_or_else(|| panic!("engine.lock names {repo_key}"))
            .1;
        let read = format!("{key}=\"$(sed -n 's/^{key} *= *//p' engine.lock)\"");
        let name = repo.rsplit('/').next().unwrap();
        let clone = format!("git clone --quiet {repo} engine/{name}");
        let checkout = format!("git -C engine/{name} checkout --quiet \"${key}\"");
        for (what, needle) in [("read", &read), ("clone", &clone), ("checkout", &checkout)] {
            assert_eq!(
                ci.matches(needle.as_str()).count(),
                fetches,
                "ci.yml does not {what} {key} in every fetch: {needle}"
            );
        }
    }
}

/// Every checkout of `repository: WKDSteve/<name>` in `ci.yml` is by `ref:` at the pin `key` of `engine.lock`; the
/// number of them.
fn ci_checkouts_are_the_pin(name: &str, key: &str) -> usize {
    let text = std::fs::read_to_string(repo_root().join("engine.lock")).unwrap();
    let pin = text
        .lines()
        .filter_map(|l| l.split_once('='))
        .find(|(k, _)| k.trim() == key)
        .map(|(_, v)| v.trim().to_owned())
        .unwrap_or_else(|| panic!("engine.lock names {key}"));
    let ci = std::fs::read_to_string(repo_root().join(".github/workflows/ci.yml")).unwrap();
    let lines: Vec<&str> = ci.lines().collect();
    let mut seen = 0;
    for (i, line) in lines.iter().enumerate() {
        if line.trim() == format!("repository: WKDSteve/{name}") {
            let reference = lines[i + 1..]
                .iter()
                .take(3)
                .find_map(|l| l.trim().strip_prefix("ref: "))
                .unwrap_or_else(|| {
                    panic!("ci.yml line {}: a checkout of {name} without ref", i + 1)
                });
            assert_eq!(reference, pin, "ci.yml line {}: {name} is not {key}", i + 1);
            seen += 1;
        }
    }
    seen
}

/// A lib.nvim the CI checks out by `ref:` (the one of the test sheets, `.deps/lib.nvim`) is the `lib_commit` of
/// `engine.lock`: the apps of the sheets start the engine of `engine.lock` with it, and that engine refuses an older
/// lib.nvim (the e2e job of 3a29eda: "the run of alpha.nvim failed (3)").
#[test]
fn every_lib_nvim_the_ci_checks_out_is_the_lib_of_engine_lock() {
    let seen = ci_checkouts_are_the_pin("lib.nvim", "lib_commit");
    assert!(seen >= 1, "ci.yml checks out no lib.nvim by ref");
}

/// The testing.nvim the CI runs the test sheets with (`.deps/testing.nvim`) is the `commit` of `engine.lock`: a sheet
/// is then checked by the engine the hub is built and tested against. Pinned apart, it stayed at 10dcc98 while
/// engine.lock moved on, and a fix of the engine (the drag of d21d77f, the `pick_dir` of 7e8cf4a) reached the hub's
/// tests but not the sheets.
#[test]
fn the_testing_nvim_of_the_sheets_is_the_engine_of_engine_lock() {
    let seen = ci_checkouts_are_the_pin("testing.nvim", "commit");
    assert!(seen >= 1, "ci.yml checks out no testing.nvim by ref");
}

/// The words in double quotes of the Lua table `<kind> = { ... }` inside `M.ORDER = { ... }` of `lua/testing/case.lua`.
fn order_of(lua: &str, kind: &str) -> Vec<String> {
    let start = lua.find("M.ORDER = {").expect("case.lua has M.ORDER");
    let rest = &lua[start..];
    let at = rest
        .find(&format!("{kind} = {{"))
        .unwrap_or_else(|| panic!("M.ORDER has {kind}"));
    let body = &rest[at..];
    let body = &body[body.find('{').unwrap() + 1..body.find('}').unwrap()];
    body.split('"')
        .skip(1)
        .step_by(2)
        .map(str::to_owned)
        .collect()
}

/// The core writes the fields of a case, a module and a list in the order of the pinned engine
/// (`testing.case.ORDER`): a field the engine places that the core does not know would land at the end, and the
/// editor would call a file of the engine not canonical (the field `perf` of testing.nvim@47f2a71 did).
#[test]
fn the_order_of_the_fields_is_the_one_of_the_pinned_engine() {
    let Some(dir) = checkout() else {
        assert!(
            std::env::var_os("TESTING_HUB_REQUIRE_ENGINE").is_none_or(|v| v != "1"),
            "TESTING_HUB_REQUIRE_ENGINE=1 and no testing.nvim checkout"
        );
        eprintln!("skipped: no testing.nvim checkout");
        return;
    };
    let commit = pinned();
    let out = Command::new("git")
        .arg("-C")
        .arg(&dir)
        .args(["show", &format!("{commit}:lua/testing/case.lua")])
        .output()
        .expect("git runs");
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    let lua = String::from_utf8(out.stdout).unwrap();
    use testcase_core::canonical::{CASE_ORDER, LIST_ORDER, MODULE_ORDER};
    for (kind, ours) in [
        ("case", CASE_ORDER),
        ("module", MODULE_ORDER),
        ("list", LIST_ORDER),
    ] {
        assert_eq!(
            order_of(&lua, kind),
            ours,
            "the order of a {kind} at {commit}"
        );
    }
}
