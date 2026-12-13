//! What may not live in this one program: a test that sets the priority class of its process (crates/test-priority)
//! would set it for every module here and the Neovims they start, so such tests stay in a program of their own
//! (`tests/engine.rs`).

use std::path::Path;

#[test]
fn no_module_here_sets_the_priority_of_the_process() {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/it");
    let mut found = Vec::new();
    for entry in std::fs::read_dir(&dir).unwrap().flatten() {
        let path = entry.path();
        if path.extension().is_some_and(|e| e == "rs") {
            let text = std::fs::read_to_string(&path).unwrap();
            if text.contains(concat!("test_", "priority::")) {
                found.push(path.display().to_string());
            }
        }
    }
    assert!(dir.join("main.rs").exists(), "tests/it not found");
    assert!(
        found.is_empty(),
        "a module of tests/it sets the priority of the whole program; give it a program of its own:\n{}",
        found.join("\n")
    );
}
