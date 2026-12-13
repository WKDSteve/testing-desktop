//! What may not live in this one program: a test that sets the priority class of its process (crates/test-priority)
//! would set it for every module here and the Neovims they start, so such tests stay in a program of their own
//! (`tests/engine.rs`).

use std::path::Path;

/// The files under `dir`, in its subfolders too (a module may be `name/mod.rs`), that name the crate test-priority:
/// any mention counts, so an import under another name (`use … as tp;`) is found too.
fn callers(dir: &Path, found: &mut Vec<String>) {
    for entry in std::fs::read_dir(dir).unwrap().flatten() {
        let path = entry.path();
        if path.is_dir() {
            callers(&path, found);
        } else if path.extension().is_some_and(|e| e == "rs") {
            let text = std::fs::read_to_string(&path).unwrap();
            if text.contains(concat!("test_", "priority")) {
                found.push(path.display().to_string());
            }
        }
    }
}

#[test]
fn no_module_here_sets_the_priority_of_the_process() {
    let tests = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests");
    assert!(tests.join("it/main.rs").exists(), "tests/it not found");
    assert!(
        tests.join("common/mod.rs").exists(),
        "tests/common not found"
    );
    let mut found = Vec::new();
    // tests/common is part of this program too (`#[path = "../common/mod.rs"]` in main.rs).
    callers(&tests.join("it"), &mut found);
    callers(&tests.join("common"), &mut found);
    assert!(
        found.is_empty(),
        "a module of tests/it or tests/common sets the priority of the whole program; give it a program of its own:\n{}",
        found.join("\n")
    );
}
