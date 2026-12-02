//! The import over many sheets: `cargo run -p testcase-core --example import -- <steps.json> <out> <dir>...` reads
//! every `*.sheet.lua` below the folders (the catalog from `testing call steps > steps.json`), writes each sheet whose
//! steps are literals as `<out>/<n>/TESTS/cases/<id>.case.json` and a line `case<TAB>sheet` into `<out>/manifest.tsv`,
//! and prints one line per refused sheet with its first problem, then a sum. A probe, not a test: the folders are a
//! person's checkouts.

use std::path::{Path, PathBuf};

fn sheets(dir: &Path, out: &mut Vec<PathBuf>) {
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
                sheets(&path, out);
            }
        } else if name.ends_with(".sheet.lua") {
            out.push(path);
        }
    }
}

fn main() {
    let mut args = std::env::args().skip(1);
    let (Some(steps), Some(out)) = (args.next(), args.next()) else {
        eprintln!("usage: import <steps.json> <out> <dir>...");
        std::process::exit(2);
    };
    let catalog = testcase_core::Catalog::from_json(&std::fs::read_to_string(&steps).unwrap())
        .unwrap_or_else(|e| panic!("{e}"));
    let out = PathBuf::from(out);
    let mut files = Vec::new();
    for dir in args {
        sheets(Path::new(&dir), &mut files);
    }
    files.sort();
    let mut manifest = String::new();
    let (mut imported, mut refused, mut hints) = (0, 0, 0);
    for (n, file) in files.iter().enumerate() {
        let Ok(text) = std::fs::read_to_string(file) else {
            continue;
        };
        match testcase_core::import::from_sheet(&text, &catalog) {
            Ok(case) => {
                imported += 1;
                hints += case.hints.len();
                let dir = out.join(n.to_string()).join("TESTS").join("cases");
                std::fs::create_dir_all(&dir).unwrap();
                let path = dir.join(format!("{}.case.json", case.id));
                std::fs::write(&path, &case.text).unwrap();
                manifest.push_str(&format!("{}\t{}\n", path.display(), file.display()));
            }
            Err(problems) => {
                refused += 1;
                println!(
                    "{}\trefused\t{} problem(s)\t{}",
                    file.display(),
                    problems.len(),
                    problems[0]
                );
            }
        }
    }
    std::fs::create_dir_all(&out).unwrap();
    std::fs::write(out.join("manifest.tsv"), manifest).unwrap();
    eprintln!(
        "sheets {}: imported {imported}, refused {refused}; comments left out {hints}",
        files.len()
    );
}
