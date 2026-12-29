//! What may not live in this one program: a test that sets the priority class of its process (crates/test-priority)
//! would set it for every module here and the Neovims they start, so such tests stay in a program of their own
//! (`tests/engine.rs`). Raising the program to normal is the one exception, in `tests/common` alone.

use std::path::Path;

/// The Rust files under `dir`, in its subfolders too (a module may be `name/mod.rs`), with their text.
fn sources(dir: &Path, found: &mut Vec<(String, String)>) {
    for entry in std::fs::read_dir(dir).unwrap().flatten() {
        let path = entry.path();
        if path.is_dir() {
            sources(&path, found);
        } else if path.extension().is_some_and(|e| e == "rs") {
            let text = std::fs::read_to_string(&path).unwrap();
            found.push((path.display().to_string(), text));
        }
    }
}

/// Is every mention of the crate test-priority in `text` one of `allowed` (`::current`)? Any mention counts, so an
/// import under another name (`use ... as tp;`) is found too.
fn only(text: &str, allowed: &[&str]) -> bool {
    text.split(concat!("test_", "priority"))
        .skip(1)
        .all(|after| {
            allowed.iter().any(|a| {
                after.strip_prefix(a).is_some_and(|rest| {
                    !rest.starts_with(|c: char| c.is_alphanumeric() || c == '_')
                })
            })
        })
}

#[test]
fn no_module_here_sets_the_priority_of_the_process() {
    let tests = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests");
    // tests/common is part of this program too (`#[path = "../common/mod.rs"]` in main.rs).
    let (mut here, mut shared) = (Vec::new(), Vec::new());
    sources(&tests.join("it"), &mut here);
    sources(&tests.join("common"), &mut shared);
    assert!(!here.is_empty() && !shared.is_empty(), "no source found");
    let wrong: Vec<_> = here
        .iter()
        .filter(|(_, text)| !only(text, &["::current", "::Class"]))
        .chain(
            shared
                .iter()
                .filter(|(_, text)| !only(text, &["::raise_to_normal"])),
        )
        .map(|(path, _)| path.as_str())
        .collect();
    assert!(
        wrong.is_empty(),
        "a module of tests/it or tests/common sets the priority of the whole program; give it a program of its own:\n{}",
        wrong.join("\n")
    );
}

#[test]
fn a_mention_that_could_set_the_priority_is_found() {
    let name = concat!("test_", "priority");
    assert!(only(&format!("{name}::current()"), &["::current"]));
    for text in [
        format!("{name}::set(Class::Idle)"),
        format!("use {name} as tp;"),
        format!("{name}::current(); {name}::set(x)"),
        format!("{name}::current_and_set()"),
    ] {
        assert!(!only(&text, &["::current"]), "{text}");
    }
}
