//! The check over many files: `cargo run -p testcase-core --example check -- <dir>...` loads every `*.case.json`,
//! `*.module.json` and `*.list.json` below the folders with the pinned catalog, prints each problem and each file not
//! in the canonical form, then a sum. A probe, not a test: the folders are a person's checkouts (or the output of the
//! example `import`).

use std::path::{Path, PathBuf};

use testcase_core::{check, Catalog, Kind};

fn files(dir: &Path, out: &mut Vec<PathBuf>) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if path.is_dir() {
            if !matches!(
                name.as_ref(),
                ".git" | "node_modules" | "target" | ".deps" | ".claude"
            ) {
                files(&path, out);
            }
        } else if Kind::of_file(&name).is_some() {
            out.push(path);
        }
    }
}

fn main() {
    let dirs: Vec<PathBuf> = std::env::args().skip(1).map(PathBuf::from).collect();
    if dirs.is_empty() {
        eprintln!("usage: check <dir>...");
        std::process::exit(2);
    }
    let catalog = Catalog::pinned();
    let mut found = Vec::new();
    for dir in &dirs {
        files(dir, &mut found);
    }
    let (mut clean, mut refused, mut with_problems, mut not_canonical) = (0, 0, 0, 0);
    for path in &found {
        match check::load(path, &catalog) {
            Err(p) => {
                refused += 1;
                println!("REFUSED\t{}\t{p}", path.display());
            }
            Ok(loaded) => {
                if !loaded.canonical {
                    not_canonical += 1;
                    println!("NOT-CANONICAL\t{}", path.display());
                }
                if loaded.problems.is_empty() {
                    clean += 1;
                } else {
                    with_problems += 1;
                    for p in &loaded.problems {
                        println!("PROBLEM\t{}\t{p}", path.display());
                    }
                }
            }
        }
    }
    println!(
        "files {}: clean {clean}, with problems {with_problems}, refused {refused}; not canonical {not_canonical}",
        found.len()
    );
}
