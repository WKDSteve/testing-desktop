//! The reader over many sheets: `cargo run -p sheet-read --example probe -- <dir>...` reads every `*.sheet.lua` below
//! the folders and prints one line per file (`path<TAB>steps<TAB>literal<TAB>state`), then a sum. `state` is `listed`,
//! `computed`, `none` or the reason it was not read. A probe, not a test: the folders are a person's checkouts.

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
    let mut files = Vec::new();
    for dir in std::env::args().skip(1) {
        sheets(Path::new(&dir), &mut files);
    }
    files.sort();
    let (mut read, mut failed, mut steps, mut literal, mut computed, mut code) = (0, 0, 0, 0, 0, 0);
    for file in &files {
        let Ok(text) = std::fs::read_to_string(file) else {
            continue;
        };
        match sheet_read::read(&text) {
            Ok(sheet) => {
                read += 1;
                if sheet.has_code_before {
                    code += 1;
                }
                let (n, lit, state) = match &sheet.steps {
                    sheet_read::Steps::Listed(s) => {
                        let lit = s.iter().filter(|x| x.literal).count();
                        (s.len(), lit, "listed")
                    }
                    sheet_read::Steps::Computed(_) => {
                        computed += 1;
                        (0, 0, "computed")
                    }
                    sheet_read::Steps::None => (0, 0, "none"),
                };
                steps += n;
                literal += lit;
                println!("{}\t{n}\t{lit}\t{state}", file.display());
            }
            Err(e) => {
                failed += 1;
                println!("{}\t-\t-\t{e}", file.display());
            }
        }
    }
    eprintln!(
        "sheets {}: read {read}, not read {failed}; steps {steps}, literal {literal}; computed lists {computed}; code before the return {code}",
        files.len()
    );
}
