//! Reading a file of `testing-case/1` and checking it, as `testing.case` and `testing.sheet` of testing.nvim do: the
//! head of the file (schema, kind, id and file name), then every field and step, each problem with its file, its step
//! (counted from 1, as testing.nvim names them) and its field. The steps are checked against the [`Catalog`]: one
//! action, an action of the case's engine, only the fields of that action, the required ones, and each value of the
//! type the catalog gives it in that engine. A value `{ "module": <id>, "target": <name> }` names a target of a module
//! next to the file; it is looked up there and checked as the value it stands for.
//!
//! [`decode`] refuses what is no file of this schema (one problem, nothing else can be said); [`check`] gives every
//! problem of a decoded file. [`load`] does both for a file on disk and says whether it is in the canonical form.

use std::collections::HashMap;
use std::fmt;
use std::path::{Path, PathBuf};

use serde_json::{Map, Value};

use crate::catalog::{Field, StepKind};
use crate::{canonical, Catalog, SCHEMA};

/// The largest file read, as `testing.case.MAX_BYTES`.
pub const MAX_BYTES: usize = 1024 * 1024;

/// The engine of a case that runs no step but asks a person (`ask` steps only).
pub const MANUAL: &str = "manual";

/// The engine that drives a Neovim of its own: the only one with `minit`, `config`, `args`, `prompts`, `ui`, `fakes`.
const RPC: &str = "rpc";
/// The engine that drives its Neovim through a real terminal: the only one with `tmux`.
const PTY: &str = "pty";

/// The engines whose target is the child editor (`pty`: the rpc child seen through a real terminal): what starts and
/// sets up that child (`config`, `args`, `fakes`) belongs to both, as does an `app` (`testing.sheet.CHILD_ENGINES`).
const CHILD_ENGINES: [&str; 2] = [RPC, PTY];

/// The engines whose sizes are pixels and that run an app of `.testing.lua` (`testing.sheet.PIXEL_ENGINES`).
const PIXEL_ENGINES: [&str; 3] = ["browser", "desktop", "webview"];

/// The largest size of a terminal (rows, columns) and of a page or window (pixels), as `testing.sheet` takes them.
const MAX_CELLS: u64 = 1000;
const MAX_PIXELS: u64 = 4000;

/// The steps whose default limit a case's `limits` sets, as `testing.sheet.LIMIT_KEYS`.
const LIMIT_KEYS: [&str; 4] = ["wait", "lua", "settle", "expect"];
/// The largest limit in ms, as `testing.sheet.MAX_MS`.
const MAX_MS: u64 = 600_000;

/// What a file of the schema is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Case,
    Module,
    List,
}

impl Kind {
    pub const ALL: [Kind; 3] = [Kind::Case, Kind::Module, Kind::List];

    /// The word of `kind`.
    #[must_use]
    pub fn word(self) -> &'static str {
        match self {
            Kind::Case => "case",
            Kind::Module => "module",
            Kind::List => "list",
        }
    }

    /// How a file of this kind ends: `<id>.case.json`.
    #[must_use]
    pub fn suffix(self) -> &'static str {
        match self {
            Kind::Case => ".case.json",
            Kind::Module => ".module.json",
            Kind::List => ".list.json",
        }
    }

    #[must_use]
    pub fn parse(word: &str) -> Option<Kind> {
        Kind::ALL.into_iter().find(|k| k.word() == word)
    }

    /// The kind and the id a plain file name says (`login.module.json`); `None` for any other name, a path among them.
    #[must_use]
    pub fn of_file(name: &str) -> Option<(Kind, &str)> {
        Kind::ALL.into_iter().find_map(|k| {
            let id = name.strip_suffix(k.suffix())?;
            is_id(id).then_some((k, id))
        })
    }
}

/// Letters, digits, `_`, `-`, `.`, not starting with a mark: the id of a case, a module, a list, a feature.
#[must_use]
pub fn is_id(s: &str) -> bool {
    let mut bytes = s.bytes();
    bytes.next().is_some_and(|b| b.is_ascii_alphanumeric())
        && bytes.all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b'-'))
}

/// One problem of a file: where it is (the step counted from 1, the field) and what is wrong.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Problem {
    pub file: String,
    pub step: Option<usize>,
    pub field: Option<String>,
    pub message: String,
}

impl Problem {
    fn new(
        file: &str,
        step: Option<usize>,
        field: Option<&str>,
        message: impl Into<String>,
    ) -> Problem {
        Problem {
            file: file.to_owned(),
            step,
            field: field.map(str::to_owned),
            message: message.into(),
        }
    }

    /// The problem as the hub and the web variant hand it to the page: `file`, `step`, `field`, `at`, `message`.
    #[must_use]
    pub fn json(&self) -> Value {
        serde_json::json!({
            "file": self.file, "step": self.step, "field": self.field, "at": self.at(), "message": self.message,
        })
    }

    /// Where in the file, as testing.nvim names it: `steps[2].keys`, `title`, or nothing.
    #[must_use]
    pub fn at(&self) -> String {
        match (self.step, &self.field) {
            (Some(n), Some(f)) => format!("steps[{n}].{f}"),
            (Some(n), None) => format!("steps[{n}]"),
            (None, Some(f)) => f.clone(),
            (None, None) => String::new(),
        }
    }
}

impl fmt::Display for Problem {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let at = self.at();
        if at.is_empty() {
            write!(f, "{}: {}", self.file, self.message)
        } else {
            write!(f, "{}: {at}: {}", self.file, self.message)
        }
    }
}

/// The head of a file: JSON, an object of this schema, a kind, an id, and a file name that fits them (`name` is the
/// path or the file name the text came from). One problem: after it, nothing else of the file can be read.
///
/// # Errors
///
/// What makes the text no file of this schema.
pub fn decode(text: &str, name: &str) -> Result<(Kind, Map<String, Value>), Problem> {
    let refuse = |m: String| Problem::new(name, None, None, m);
    if text.len() > MAX_BYTES {
        return Err(refuse(format!("larger than {MAX_BYTES} bytes")));
    }
    let doc: Value = serde_json::from_str(text).map_err(|e| refuse(format!("not JSON ({e})")))?;
    let Value::Object(doc) = doc else {
        return Err(refuse("a case file is a JSON object".into()));
    };
    let schema = doc.get("schema").and_then(Value::as_str);
    if schema != Some(SCHEMA) {
        let newer = schema
            .and_then(|s| s.strip_prefix("testing-case/"))
            .and_then(|v| v.parse::<u64>().ok())
            .is_some_and(|v| v > 1);
        return Err(refuse(if newer {
            format!(
                "written for {}, this app reads {SCHEMA} (update testing-desktop)",
                schema.unwrap_or_default()
            )
        } else {
            format!("schema must be \"{SCHEMA}\"")
        }));
    }
    let kind = doc
        .get("kind")
        .and_then(Value::as_str)
        .and_then(Kind::parse)
        .ok_or_else(|| refuse("kind must be \"case\", \"module\" or \"list\"".into()))?;
    let id = doc
        .get("id")
        .and_then(Value::as_str)
        .filter(|id| is_id(id))
        .ok_or_else(|| Problem::new(name, None, Some("id"), "letters, digits, '_', '-', '.'"))?;
    let base = Path::new(name)
        .file_name()
        .and_then(|b| b.to_str())
        .unwrap_or(name);
    if base.ends_with(".json") && !base.ends_with(kind.suffix()) {
        return Err(refuse(format!(
            "a {} is a file *{}",
            kind.word(),
            kind.suffix()
        )));
    }
    if let Some(stem) = base.strip_suffix(kind.suffix())
        && stem != id
    {
        return Err(Problem::new(
            name,
            None,
            Some("id"),
            format!("id is \"{id}\", the file is named \"{stem}\""),
        ));
    }
    Ok((kind, doc))
}

/// Where the files next to a case are: a folder on disk, or the texts of a folder given by name (the web variant,
/// which reads the folder in the browser).
enum Folder {
    Dir(Option<PathBuf>),
    Files(HashMap<String, String>),
}

/// The modules next to a case, read once each.
pub struct Modules {
    folder: Folder,
    read: HashMap<String, Result<Map<String, Value>, String>>,
}

impl Modules {
    /// The modules of the folder `dir`; `None`: no folder, every module is missing.
    #[must_use]
    pub fn in_dir(dir: Option<&Path>) -> Modules {
        Modules {
            folder: Folder::Dir(dir.map(Path::to_path_buf)),
            read: HashMap::new(),
        }
    }

    /// The modules of a folder given as its files, file name -> text; a name not in it is no file of the folder.
    #[must_use]
    pub fn in_files(files: HashMap<String, String>) -> Modules {
        Modules {
            folder: Folder::Files(files),
            read: HashMap::new(),
        }
    }

    /// Whether the folder has the file `name`; `None`: there is no folder to look in.
    fn has(&self, name: &str) -> Option<bool> {
        match &self.folder {
            Folder::Dir(None) => None,
            Folder::Dir(Some(dir)) => Some(dir.join(name).is_file()),
            Folder::Files(files) => Some(files.contains_key(name)),
        }
    }

    /// The text of the file `name` of the folder, at most [`MAX_BYTES`].
    fn text(&self, name: &str) -> Result<String, String> {
        match &self.folder {
            Folder::Dir(None) => Err(format!("no {name}")),
            Folder::Dir(Some(dir)) => {
                read_limited(&dir.join(name)).map_err(|_| format!("no {name}"))
            }
            Folder::Files(files) => match files.get(name) {
                None => Err(format!("no {name}")),
                Some(text) if text.len() > MAX_BYTES => {
                    Err(format!("{name}: larger than {MAX_BYTES} bytes"))
                }
                Some(text) => Ok(text.clone()),
            },
        }
    }

    /// The module `id` of `engine`, or why there is none.
    fn get(&mut self, id: &str, engine: &str) -> Result<&Map<String, Value>, String> {
        if !self.read.contains_key(id) {
            let got = self.read_module(id);
            self.read.insert(id.to_owned(), got);
        }
        let module = self.read[id].as_ref().map_err(Clone::clone)?;
        let Some(theirs) = module.get("engine").and_then(Value::as_str) else {
            return Err(format!("module {id} names no engine"));
        };
        if theirs != engine {
            return Err(format!(
                "module {id} is for {theirs}, the case for {engine}"
            ));
        }
        Ok(module)
    }

    fn read_module(&self, id: &str) -> Result<Map<String, Value>, String> {
        if !is_id(id) {
            return Err(format!("module \"{id}\": letters, digits, '_', '-', '.'"));
        }
        let file = format!("{id}{}", Kind::Module.suffix());
        let text = self.text(&file)?;
        let (kind, doc) = decode(&text, &file).map_err(|p| p.to_string())?;
        if kind != Kind::Module {
            return Err(format!("{file}: kind must be \"module\""));
        }
        if !doc.get("targets").is_some_and(Value::is_object) {
            return Err(format!("{file}: targets must be an object"));
        }
        Ok(doc)
    }
}

/// The name of a Chromium in `sheets.browser.chromium` of `.testing.lua`, as `testing.sheet` takes it
/// (`^%w[%w._-]*$`): never a path, which stands in `.testing.lua` alone.
fn is_chromium_name(name: &str) -> bool {
    name.starts_with(|c: char| c.is_ascii_alphanumeric())
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
}

/// Chromium's rule for the name of a native messaging host: dot-separated parts of `a-z`, `0-9` and `_`, at most 200
/// bytes (`testing.sheet.native_host.valid_name`).
fn is_host_name(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 200
        && s.split('.').all(|p| {
            !p.is_empty()
                && p.bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
        })
}

/// A path relative to the project root: not empty, not absolute, no drive, no control character, no part `..`.
fn is_project_path(s: &str) -> bool {
    let b = s.as_bytes();
    !s.is_empty()
        && !matches!(b[0], b'/' | b'\\')
        && !(b.len() >= 2 && b[0].is_ascii_alphabetic() && b[1] == b':')
        && !s.chars().any(char::is_control)
        && !s.split(['/', '\\']).any(|p| p == "..")
}

/// The name of an environment variable: a letter or `_`, then letters, digits and `_`.
fn is_variable(s: &str) -> bool {
    let mut b = s.bytes();
    b.next()
        .is_some_and(|c| c.is_ascii_alphabetic() || c == b'_')
        && b.all(|c| c.is_ascii_alphanumeric() || c == b'_')
}

/// A control character as Lua's `%c` finds it in a text: a byte below 32, or 127.
fn has_control(s: &str) -> bool {
    s.bytes().any(|b| b < 32 || b == 127)
}

/// The most arguments of `args`, bytes of one, commands (`+cmd`, `-c cmd`) and `--cmd cmd` (`testing.sheet.MAX_ARGS`,
/// `MAX_ARG_BYTES`, `MAX_ARG_COMMANDS`, `MAX_ARG_PRE_COMMANDS`; the first `--cmd` is the harness's).
const MAX_ARGS: usize = 20;
const MAX_ARG_BYTES: usize = 1000;
const MAX_ARG_COMMANDS: usize = 10;
const MAX_ARG_PRE_COMMANDS: usize = 9;

/// Why `args` (the child's command line) is wrong, as `testing.sheet.check_args` says it: `+cmd`, `-c cmd`,
/// `--cmd cmd` and file names, nothing else (the harness owns the rest of the command line).
fn args_problem(v: &Value) -> Option<String> {
    let Some(list) = v.as_array() else {
        return Some("a list of texts".to_owned());
    };
    if list.len() > MAX_ARGS {
        return Some(format!("at most {MAX_ARGS} arguments"));
    }
    let (mut commands, mut pre, mut i) = (0, 0, 0);
    while i < list.len() {
        let n = i + 1;
        let Some(a) = list[i].as_str().filter(|a| !a.is_empty()) else {
            return Some(format!("argument {n}: a text, not empty"));
        };
        if a.len() > MAX_ARG_BYTES || has_control(a) {
            return Some(format!(
                "argument {n}: at most {MAX_ARG_BYTES} bytes, no control character"
            ));
        }
        if a == "-c" || a == "--cmd" {
            let command = list.get(i + 1).and_then(Value::as_str);
            if !command
                .is_some_and(|c| !c.is_empty() && !has_control(c) && c.len() <= MAX_ARG_BYTES)
            {
                return Some(format!("argument {n}: {a} takes a command after it"));
            }
            if a == "-c" {
                commands += 1;
            } else {
                pre += 1;
            }
            i += 2;
        } else if a.starts_with('+') {
            commands += 1;
            i += 1;
        } else if a.starts_with('-') {
            return Some(format!(
                "argument {n}: {a} is refused (only +cmd, -c, --cmd and file names)"
            ));
        } else {
            i += 1;
        }
    }
    if commands > MAX_ARG_COMMANDS {
        return Some(format!("at most {MAX_ARG_COMMANDS} commands (+cmd, -c)"));
    }
    if pre > MAX_ARG_PRE_COMMANDS {
        return Some(format!(
            "at most {MAX_ARG_PRE_COMMANDS} --cmd (the first is the case's size)"
        ));
    }
    None
}

/// The most stand-ins of `fakes` and bytes of one name (`testing.sheet.MAX_FAKES`).
const MAX_FAKES: usize = 8;
const MAX_FAKE_BYTES: usize = 40;

/// The longest a stand-in runs on after it has printed, in ms (`testing.sheet.MAX_FAKE_MS`).
const MAX_FAKE_MS: u64 = 60_000;
/// What a stand-in may answer, in the order of the documentation.
const FAKE_KEYS: [&str; 4] = ["stdout", "stderr", "exit_code", "sleep_ms"];

/// Whether `name` is a program name as a stand-in has it: a letter, then letters, digits, `_` and `-`, with `.exe`
/// allowed at the end (what WSL calls through Windows interop).
fn is_program(name: &str) -> bool {
    let bare = name.strip_suffix(".exe").unwrap_or(name);
    let mut b = bare.bytes();
    name.len() <= MAX_FAKE_BYTES
        && b.next().is_some_and(|c| c.is_ascii_alphabetic())
        && b.all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-')
}

const PROGRAM_WORDS: &str =
    "a program name (letters, digits, '_', '-'; no path, no extension but .exe)";

/// A whole number within `min` and `max`; whole also with a fraction of zero (`10.0`), as the engine takes it.
fn is_whole(v: &Value, min: u64, max: u64) -> bool {
    v.as_f64()
        .is_some_and(|n| n.fract() == 0.0 && (min as f64..=max as f64).contains(&n))
}

/// What is wrong with `fakes` (programs the child finds as recording stand-ins), each as where and why, by the rules of
/// `testing.sheet.check_fakes`: 1 to 8 programs, as a list of names, each once, or as an object of names with what each
/// prints and ends with. A `null` in an object is a field that is not there, as the engine decodes it.
fn fakes_problems(v: &Value) -> Vec<(String, String)> {
    let whole = |why: String| vec![("fakes".to_owned(), why)];
    let form = || {
        whole(format!(
            "1 to {MAX_FAKES} programs: a list of names, or an object of names with their answers"
        ))
    };
    let mut found = Vec::new();
    match v {
        Value::Array(list) if (1..=MAX_FAKES).contains(&list.len()) => {
            for (i, name) in list.iter().enumerate() {
                let n = i + 1;
                match name.as_str().filter(|name| is_program(name)) {
                    None => return whole(format!("program {n}: {PROGRAM_WORDS}")),
                    Some(text) if list[..i].contains(name) => {
                        return whole(format!("program {n}: {text} twice"));
                    }
                    Some(_) => {}
                }
            }
        }
        Value::Object(map)
            if (1..=MAX_FAKES).contains(&map.values().filter(|v| !v.is_null()).count()) =>
        {
            for (name, answer) in map.iter().filter(|(_, v)| !v.is_null()) {
                let at = format!("fakes.{name}");
                if !is_program(name) {
                    found.push((at, PROGRAM_WORDS.to_owned()));
                    continue;
                }
                let answer = match answer {
                    Value::Object(answer) => answer,
                    // the engine reads an empty list as an empty table: no answer
                    Value::Array(a) if a.is_empty() => continue,
                    _ => {
                        found.push((at, format!("an object with {}", FAKE_KEYS.join(", "))));
                        continue;
                    }
                };
                for (key, v) in answer.iter().filter(|(_, v)| !v.is_null()) {
                    let why = match key.as_str() {
                        "stdout" | "stderr" => (!v.as_str().is_some_and(|s| !s.contains('\0')))
                            .then(|| "a text without NUL".to_owned()),
                        "exit_code" => (!is_whole(v, 0, 255))
                            .then(|| "a whole number from 0 to 255".to_owned()),
                        "sleep_ms" => (!is_whole(v, 1, MAX_FAKE_MS)).then(|| {
                            format!("milliseconds, a whole number from 1 to {MAX_FAKE_MS}")
                        }),
                        _ => Some(format!("not an answer (one of {})", FAKE_KEYS.join(", "))),
                    };
                    if let Some(why) = why {
                        found.push((format!("{at}.{key}"), why));
                    }
                }
            }
        }
        _ => return form(),
    }
    found
}

/// Whether a value names a target of a module: `{ "module": <id>, "target": <name> }`, nothing else.
#[must_use]
pub fn is_use(v: &Value) -> bool {
    v.as_object().is_some_and(|m| {
        m.len() == 2
            && m.get("module").is_some_and(Value::is_string)
            && m.get("target").is_some_and(Value::is_string)
    })
}

/// Every problem of a decoded file; `modules` are the modules next to it (a case that uses one).
#[must_use]
pub fn check(
    kind: Kind,
    doc: &Map<String, Value>,
    file: &str,
    catalog: &Catalog,
    modules: &mut Modules,
) -> Vec<Problem> {
    let mut c = Checker {
        file,
        catalog,
        problems: Vec::new(),
    };
    match kind {
        Kind::Case => c.case(doc, modules),
        Kind::Module => c.module(doc),
        Kind::List => c.list(doc, modules),
    }
    c.problems
}

/// A file read and checked.
#[derive(Debug, Clone)]
pub struct Loaded {
    pub kind: Kind,
    pub doc: Map<String, Value>,
    /// Whether the text is in the canonical form (the editor writes it back unchanged).
    pub canonical: bool,
    pub problems: Vec<Problem>,
}

/// Check a text as the file `name` in the folder `dir` (where its modules and the cases of a list are).
///
/// # Errors
///
/// The text is no file of this schema ([`decode`]).
pub fn check_text(
    text: &str,
    name: &str,
    dir: Option<&Path>,
    catalog: &Catalog,
) -> Result<Loaded, Problem> {
    check_text_in(text, name, &mut Modules::in_dir(dir), catalog)
}

/// Check a text as the file `name` with the files next to it in `modules`: [`check_text`] without a folder on disk.
///
/// # Errors
///
/// The text is no file of this schema ([`decode`]).
pub fn check_text_in(
    text: &str,
    name: &str,
    modules: &mut Modules,
    catalog: &Catalog,
) -> Result<Loaded, Problem> {
    let (kind, doc) = decode(text, name)?;
    let problems = check(kind, &doc, name, catalog, modules);
    let canonical = canonical::encode(&doc, catalog) == text;
    Ok(Loaded {
        kind,
        doc,
        canonical,
        problems,
    })
}

/// Read a file and check it; its problems name it by its file name.
///
/// # Errors
///
/// The file cannot be read, or is no file of this schema.
pub fn load(path: &Path, catalog: &Catalog) -> Result<Loaded, Problem> {
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or_default()
        .to_owned();
    let text = read_limited(path).map_err(|e| Problem::new(&name, None, None, e))?;
    check_text(&text, &name, path.parent(), catalog)
}

/// The text of a file of at most [`MAX_BYTES`].
fn read_limited(path: &Path) -> Result<String, String> {
    use std::io::Read;
    let file = std::fs::File::open(path).map_err(|e| format!("cannot be read ({e})"))?;
    let mut text = String::new();
    file.take(MAX_BYTES as u64 + 1)
        .read_to_string(&mut text)
        .map_err(|e| format!("cannot be read ({e})"))?;
    Ok(text)
}

struct Checker<'a> {
    file: &'a str,
    catalog: &'a Catalog,
    problems: Vec<Problem>,
}

/// The engines a case or a module names: the catalog's and `manual`.
fn engine_words(catalog: &Catalog) -> String {
    let mut words: Vec<&str> = catalog.engines.iter().map(String::as_str).collect();
    words.push(MANUAL);
    let last = words.pop().unwrap_or_default();
    format!("{} or {last}", words.join(", "))
}

impl Checker<'_> {
    fn problem(&mut self, step: Option<usize>, field: Option<&str>, message: impl Into<String>) {
        self.problems
            .push(Problem::new(self.file, step, field, message));
    }

    fn engine(&mut self, doc: &Map<String, Value>, manual: bool) -> Option<String> {
        let engine = doc.get("engine").and_then(Value::as_str);
        match engine {
            Some(e) if self.catalog.engines.iter().any(|x| x == e) || (manual && e == MANUAL) => {
                Some(e.to_owned())
            }
            _ => {
                let words = engine_words(self.catalog);
                self.problem(None, Some("engine"), format!("must be {words}"));
                None
            }
        }
    }

    fn text(&mut self, doc: &Map<String, Value>, field: &str, required: bool) {
        match doc.get(field) {
            None if !required => {}
            Some(Value::String(s)) if !s.is_empty() => {}
            _ => self.problem(None, Some(field), "a text"),
        }
    }

    /// A list of texts that are not empty, when it is there (`check_strings` of `testing.sheet`).
    fn strings(&mut self, doc: &Map<String, Value>, field: &str) {
        if let Some(v) = doc.get(field)
            && !v
                .as_array()
                .is_some_and(|a| a.iter().all(|s| s.as_str().is_some_and(|s| !s.is_empty())))
        {
            self.problem(None, Some(field), "a list of texts, none empty");
        }
    }

    fn case(&mut self, doc: &Map<String, Value>, modules: &mut Modules) {
        self.text(doc, "title", true);
        let engine = self.engine(doc, true);
        for field in ["judge", "manual"] {
            self.strings(doc, field);
        }
        if let Some(f) = doc.get("feature")
            && !f.as_str().is_some_and(is_id)
        {
            self.problem(
                None,
                Some("feature"),
                "an id: letters, digits, '_', '-', '.'",
            );
        }
        self.head(doc, engine.as_deref());
        let Some(steps) = doc.get("steps").and_then(Value::as_array) else {
            self.problem(None, Some("steps"), "a list of steps");
            return;
        };
        let Some(engine) = engine else { return };
        if engine != MANUAL && steps.is_empty() {
            self.problem(None, Some("steps"), format!("a {engine} case needs steps"));
        }
        let mut kept = Kept::of(steps, doc.get("app").is_some_and(|v| !v.is_null()));
        for (i, step) in steps.iter().enumerate() {
            self.step(step, i + 1, &engine, modules, &kept);
            kept.add(step);
        }
    }

    /// A field that is one of `values`, when it is there.
    fn choice(&mut self, doc: &Map<String, Value>, field: &str, values: &[&str]) {
        if let Some(v) = doc.get(field)
            && !v.as_str().is_some_and(|s| values.contains(&s))
        {
            let words: Vec<String> = values.iter().map(|v| format!("\"{v}\"")).collect();
            self.problem(None, Some(field), format!("must be {}", words.join(" or ")));
        }
    }

    /// The fields of the head besides title and engine, as `testing.sheet` checks a sheet: their types, and which
    /// engine each belongs to (`engine` is `None` when the case names none it knows).
    fn head(&mut self, doc: &Map<String, Value>, engine: Option<&str>) {
        // texts that may be empty: `testing.sheet` asks only for their type
        for field in ["task", "minit", "notes"] {
            if doc.get(field).is_some_and(|v| !v.is_string()) {
                self.problem(None, Some(field), "a text");
            }
        }
        if doc
            .get("app")
            .is_some_and(|v| !v.as_str().is_some_and(is_id))
        {
            self.problem(
                None,
                Some("app"),
                "an app of .testing.lua: letters, digits, '_', '-', '.'",
            );
        }
        self.choice(doc, "config", &["user"]);
        self.choice(doc, "prompts", &["cancel", "real"]);
        self.choice(doc, "ui", &["after-start", "before-enter"]);
        // a case of a headless way (a CLI): `testing perf` counts its starts apart
        self.choice(doc, "perf", &["cli"]);
        if let Some(name) = doc.get("chromium") {
            if !name.as_str().is_some_and(is_chromium_name) {
                self.problem(
                    None,
                    Some("chromium"),
                    "a name of sheets.browser.chromium in .testing.lua (letters, digits, '.', '_', '-'), not a path",
                );
            } else if !doc.contains_key("extension") {
                self.problem(
                    None,
                    Some("chromium"),
                    "belongs to a browser case with an extension",
                );
            }
        }
        if let Some(host) = doc.get("native_host") {
            if !doc.contains_key("extension") {
                self.problem(
                    None,
                    Some("native_host"),
                    "belongs to a browser case with an extension",
                );
            }
            self.native_host(host);
        }
        if let Some(limits) = doc.get("limits") {
            self.limits(limits, engine);
        }
        if let Some(tmux) = doc.get("tmux") {
            self.tmux(tmux, engine);
        }
        if let Some(touch) = doc.get("touch") {
            if !touch.is_boolean() {
                self.problem(None, Some("touch"), "true or false");
            } else if engine.is_some_and(|e| e != "browser") {
                self.problem(None, Some("touch"), "belongs to a browser case");
            } else if doc.contains_key("device") || doc.contains_key("extension") {
                self.problem(
                    None,
                    Some("touch"),
                    "does not go with device (the phone has its own touch screen) or extension",
                );
            }
        }
        let pixels = engine.is_some_and(|e| PIXEL_ENGINES.contains(&e));
        if let Some(sizes) = doc.get("sizes") {
            let max = if pixels { MAX_PIXELS } else { MAX_CELLS };
            let ok = sizes.as_array().is_some_and(|a| {
                !a.is_empty()
                    && a.iter().all(|s| {
                        s.as_object().is_some_and(|m| {
                            m.len() == 2
                                && ["rows", "cols"].iter().all(|k| {
                                    // whole also with a fraction of zero (`24.0`), as `pos_int` takes it
                                    m.get(*k).and_then(Value::as_f64).is_some_and(|n| {
                                        n.fract() == 0.0 && (1.0..=max as f64).contains(&n)
                                    })
                                })
                        })
                    })
            });
            if !ok {
                self.problem(
                    None,
                    Some("sizes"),
                    format!("a list of {{ rows, cols }}, whole numbers from 1 to {max}"),
                );
            }
        }
        // what starts the child editor is checked where it belongs (or where the engine is unknown)
        let child = engine.is_none_or(|e| CHILD_ENGINES.contains(&e));
        if child {
            if let Some(args) = doc.get("args")
                && let Some(why) = args_problem(args)
            {
                self.problem(None, Some("args"), why);
            }
            if let Some(fakes) = doc.get("fakes") {
                for (at, why) in fakes_problems(fakes) {
                    self.problem(None, Some(&at), why);
                }
            }
        }
        let Some(engine) = engine else { return };
        for field in ["prompts", "ui"] {
            if engine != RPC && doc.contains_key(field) {
                self.problem(None, Some(field), "belongs to an rpc case");
            }
        }
        for field in ["config", "args", "fakes"] {
            if !child && doc.contains_key(field) {
                self.problem(None, Some(field), "belongs to an rpc or pty case");
            }
        }
        if doc.contains_key("app") && !pixels && !child {
            self.problem(
                None,
                Some("app"),
                "belongs to an rpc, pty, browser, desktop or webview case",
            );
        }
        if (engine == "desktop" || engine == "webview")
            && !doc.contains_key("app")
            && !doc.contains_key("attach")
        {
            self.problem(None, Some("app"), format!("a {engine} case names its app"));
        }
        if let Some(attach) = doc.get("attach") {
            self.attach(attach, doc, engine);
        }
        if child && doc.contains_key("config") && doc.contains_key("minit") {
            self.problem(
                None,
                Some("minit"),
                "config \"user\" runs the user's init: no minit",
            );
        }
    }

    /// `attach` of a case (desktop only), as `testing.sheet.attach` takes it: a window that is open already in place of
    /// an app, by a part of its title, the file name of its program, or both.
    fn attach(&mut self, attach: &Value, doc: &Map<String, Value>, engine: &str) {
        if engine != "desktop" {
            self.problem(None, Some("attach"), "belongs to a desktop case");
            return;
        }
        for field in ["app", "sizes"] {
            if doc.contains_key(field) {
                self.problem(
                    None,
                    Some(field),
                    "not with attach: the window of a running program is taken as it is",
                );
            }
        }
        // a `null` is a field that is not there, as the engine decodes it
        let parts: Option<Vec<(&String, &Value)>> = attach
            .as_object()
            .map(|m| m.iter().filter(|(_, v)| !v.is_null()).collect());
        let Some(parts) = parts.filter(|p| !p.is_empty()) else {
            self.problem(
                None,
                Some("attach"),
                "an object { title, program }, one of them at least",
            );
            return;
        };
        for (key, v) in parts {
            let at = format!("attach.{key}");
            if key != "title" && key != "program" {
                self.problem(
                    None,
                    Some("attach"),
                    format!("unknown field {key} (title and program)"),
                );
            } else if !v.as_str().is_some_and(|v| !v.trim().is_empty()) {
                self.problem(None, Some(&at), "a text that is not empty");
            } else if key == "program" && v.as_str().is_some_and(|v| v.contains(['/', '\\'])) {
                self.problem(None, Some(&at), "a file name, not a path");
            }
        }
        let steps = doc.get("steps").and_then(Value::as_array);
        for (i, step) in steps.into_iter().flatten().enumerate() {
            for action in ["exit", "procs", "control"] {
                if step.get(action).is_some() {
                    self.problem(
                        Some(i + 1),
                        Some(action),
                        "needs an app the case starts, not attach",
                    );
                }
            }
        }
    }

    /// `limits` of a case (rpc only), as `testing.sheet` takes it: the default limits in ms of the steps.
    fn limits(&mut self, limits: &Value, engine: Option<&str>) {
        // the engine reads an empty list as an empty table: nothing to limit
        if limits.as_array().is_some_and(Vec::is_empty) {
            return;
        }
        let Some(m) = limits.as_object() else {
            self.problem(
                None,
                Some("limits"),
                "an object { wait, lua, settle, expect }",
            );
            return;
        };
        if engine.is_some_and(|e| e != RPC) {
            self.problem(None, Some("limits"), "belongs to an rpc case");
        }
        for (key, v) in m {
            let at = format!("limits.{key}");
            if !LIMIT_KEYS.contains(&key.as_str()) {
                self.problem(
                    None,
                    Some(&at),
                    format!("not a limit (one of {})", LIMIT_KEYS.join(", ")),
                );
            } else if !v
                .as_f64()
                .is_some_and(|n| n.fract() == 0.0 && (1.0..=MAX_MS as f64).contains(&n))
            {
                self.problem(
                    None,
                    Some(&at),
                    format!("milliseconds, a whole number from 1 to {MAX_MS}"),
                );
            }
        }
    }

    /// `tmux` of a case (pty only), as `testing.sheet` takes it: the terminal UI runs in a tmux of its own.
    fn tmux(&mut self, tmux: &Value, engine: Option<&str>) {
        const PASS: &str = "allow_passthrough";
        // the engine reads an empty list as an empty table: tmux with its defaults
        let none = Map::new();
        let m = match tmux {
            Value::Object(m) => m,
            Value::Array(a) if a.is_empty() => &none,
            _ => {
                self.problem(None, Some("tmux"), format!("an object {{ {PASS} }}"));
                return;
            }
        };
        if engine.is_some_and(|e| e != PTY) {
            self.problem(None, Some("tmux"), "belongs to a pty case");
        }
        // a `null` is a field that is not there, as the engine decodes it
        for (key, v) in m.iter().filter(|(_, v)| !v.is_null()) {
            let at = format!("tmux.{key}");
            if key != PASS {
                self.problem(None, Some(&at), format!("not a field of tmux ({PASS})"));
            } else if !v.is_boolean() {
                self.problem(None, Some(&at), "true or false");
            }
        }
    }

    /// The extension's native messaging host, as `testing.sheet.native_host.check` takes it: `{ name, path }` and an
    /// `env`, the name by Chromium's rule, the path a program of the project. Each problem is at its own part.
    fn native_host(&mut self, host: &Value) {
        let Some(m) = host.as_object() else {
            self.problem(None, Some("native_host"), "an object { name, path }");
            return;
        };
        for k in m
            .keys()
            .filter(|k| !["name", "path", "env"].contains(&k.as_str()))
        {
            self.problem(
                None,
                Some("native_host"),
                format!("unknown field {k} (name, path and env)"),
            );
        }
        if let Some(env) = m.get("env") {
            let ok = env.as_object().is_some_and(|e| {
                e.iter().all(|(k, v)| {
                    is_variable(k)
                        && !k.to_uppercase().starts_with("NVIM")
                        && v.as_str().is_some_and(|v| !v.chars().any(char::is_control))
                })
            });
            if !ok {
                self.problem(
                    None,
                    Some("native_host.env"),
                    "an object { NAME = text }: letters, digits, _ (not NVIM*), text without control characters",
                );
            }
        }
        if !m
            .get("name")
            .and_then(Value::as_str)
            .is_some_and(is_host_name)
        {
            self.problem(
                None,
                Some("native_host.name"),
                "dot-separated parts of a-z, 0-9 and _ (Chromium's rule for a host)",
            );
        }
        if !m
            .get("path")
            .and_then(Value::as_str)
            .is_some_and(is_project_path)
        {
            self.problem(
                None,
                Some("native_host.path"),
                "the host program, relative to the project root (no '..', not absolute)",
            );
        }
    }

    fn module(&mut self, doc: &Map<String, Value>) {
        self.text(doc, "title", false);
        self.engine(doc, false);
        if !doc.get("targets").is_some_and(Value::is_object) {
            self.problem(None, Some("targets"), "an object: a name for each target");
        }
    }

    fn list(&mut self, doc: &Map<String, Value>, folder: &Modules) {
        self.text(doc, "title", false);
        let Some(cases) = doc
            .get("cases")
            .and_then(Value::as_array)
            .filter(|a| !a.is_empty())
        else {
            self.problem(None, Some("cases"), "a list of case ids");
            return;
        };
        for (i, id) in cases.iter().enumerate() {
            let field = format!("cases[{}]", i + 1);
            match id.as_str().filter(|id| is_id(id)) {
                None => self.problem(None, Some(&field), "an id"),
                Some(id) => {
                    let file = format!("{id}{}", Kind::Case.suffix());
                    if folder.has(&file) == Some(false) {
                        self.problem(None, Some(&field), format!("no {file}"));
                    }
                }
            }
        }
    }

    fn step(&mut self, step: &Value, n: usize, engine: &str, modules: &mut Modules, kept: &Kept) {
        let Some(step) = step.as_object() else {
            self.problem(Some(n), None, "a step is an object");
            return;
        };
        let catalog = self.catalog;
        let actions: Vec<&StepKind> = catalog
            .steps
            .iter()
            .filter(|k| step.contains_key(&k.action))
            .collect();
        let kind = match actions.as_slice() {
            [] => {
                let names = catalog.actions().join(", ");
                self.problem(Some(n), None, format!("has no action (one of {names})"));
                return;
            }
            [one] => *one,
            [a, b, ..] => {
                self.problem(
                    Some(n),
                    None,
                    format!(
                        "has two actions ({} and {}): one per step",
                        a.action, b.action
                    ),
                );
                return;
            }
        };
        let fits = if engine == MANUAL {
            kind.action == "ask"
        } else {
            kind.engines.iter().any(|e| e == engine)
        };
        if !fits {
            self.problem(
                Some(n),
                Some(&kind.action),
                format!("{} is not a step of a {engine} case", kind.action),
            );
        }
        for (name, value) in step {
            let Some(field) = kind.field(name) else {
                self.problem(
                    Some(n),
                    Some(name),
                    format!("unknown field of a {} step", kind.action),
                );
                continue;
            };
            if is_use(value) {
                let module = value["module"].as_str().unwrap_or_default();
                let target = value["target"].as_str().unwrap_or_default();
                let looked = modules.get(module, engine).and_then(|m| {
                    m.get("targets")
                        .and_then(|t| t.get(target))
                        .cloned()
                        .ok_or_else(|| format!("module {module} has no target {target}"))
                });
                match looked {
                    Ok(v) => {
                        self.value(&v, field, engine, n);
                        self.placeholders(&v, name, step, n, kept);
                    }
                    Err(why) => self.problem(Some(n), Some(name), why),
                }
            } else {
                self.value(value, field, engine, n);
                self.placeholders(value, name, step, n, kept);
            }
        }
        for field in kind.specs.iter().filter(|f| f.required) {
            if !step.contains_key(&field.name) {
                self.problem(Some(n), Some(&field.name), "missing");
            }
        }
    }

    /// The first `${name}` of a value that no step before has kept, as `testing.sheet.keep.check` refuses it. The
    /// address of an `open` may name a value of the case's app, which only the running app knows.
    fn placeholders(
        &mut self,
        v: &Value,
        field: &str,
        step: &Map<String, Value>,
        n: usize,
        kept: &Kept,
    ) {
        if !kept.used || NO_TEXTS.contains(&field) || (kept.app && step.contains_key("open")) {
            return;
        }
        let mut unknown = None;
        each_placeholder(v, &mut |name| {
            if unknown.is_none() && !kept.names.iter().any(|k| k == name) {
                unknown = Some(name.to_owned());
            }
        });
        if let Some(name) = unknown {
            let so_far = if kept.names.is_empty() {
                "nothing is kept yet".to_owned()
            } else {
                format!("kept so far: {}", kept.names.join(", "))
            };
            self.problem(
                Some(n),
                Some(field),
                format!(
                    "no step before keeps ${{{name}}} ({so_far}); $${{{name}}} is the text itself"
                ),
            );
        }
    }

    /// A value of a field, of the type the catalog gives it in `engine`.
    fn value(&mut self, v: &Value, field: &Field, engine: &str, n: usize) {
        if let Some(why) = wrong(v, field, engine) {
            self.problem(Some(n), Some(&field.name), why);
        }
    }
}

/// The fields of a step whose text is never filled in (`testing.sheet.keep`).
const NO_TEXTS: [&str; 4] = ["note", "as", "on", "model"];

/// The most letters of the name of a kept value (`testing.sheet.keep.MAX_NAME`).
const MAX_KEPT_NAME: usize = 30;

/// Letters, digits and `_`, from a letter: the name in a `${name}`.
fn is_placeholder(s: &str) -> bool {
    s.starts_with(|c: char| c.is_ascii_alphabetic())
        && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
}

/// The values the steps so far have kept.
struct Kept {
    /// A step of the case keeps a value: only then `${name}` means something.
    used: bool,
    /// The case runs an app, whose own values the address of an `open` may name.
    app: bool,
    names: Vec<String>,
}

impl Kept {
    fn of(steps: &[Value], app: bool) -> Kept {
        Kept {
            used: steps
                .iter()
                .any(|s| s.get("as").is_some_and(|v| !v.is_null())),
            app,
            names: Vec::new(),
        }
    }

    fn add(&mut self, step: &Value) {
        if let Some(name) = step.get("as").and_then(Value::as_str)
            && !self.names.iter().any(|k| k == name)
        {
            self.names.push(name.to_owned());
        }
    }
}

/// Call `f` for each `${name}` in the texts of a value. An even number of dollars in front of `{name}` writes the text
/// itself (`$${name}`), as `testing.sheet.keep` reads it.
fn each_placeholder(v: &Value, f: &mut impl FnMut(&str)) {
    match v {
        Value::String(s) => {
            let mut rest = s.as_str();
            while let Some(at) = rest.find('$') {
                let after = rest[at..].trim_start_matches('$');
                let dollars = rest.len() - at - after.len();
                rest = after;
                if let Some((name, _)) = after.strip_prefix('{').and_then(|t| t.split_once('}'))
                    && dollars % 2 == 1
                    && is_placeholder(name)
                {
                    f(name);
                }
            }
        }
        Value::Array(list) => {
            for x in list {
                each_placeholder(x, f);
            }
        }
        Value::Object(map) => {
            for x in map.values() {
                each_placeholder(x, f);
            }
        }
        _ => {}
    }
}

/// Why a value is not of its field's type in `engine`, or `None`.
fn wrong(v: &Value, field: &Field, engine: &str) -> Option<String> {
    let text = |v: &Value| v.as_str().is_some_and(|s| !s.is_empty());
    let ok = match field.kind_in(engine) {
        "boolean" => v.is_boolean(),
        "true" => v == &Value::Bool(true),
        "string" | "keys" | "lua" | "js" | "selector" | "element" => v.is_string(),
        "name" => v.as_str().is_some_and(|s| {
            !s.is_empty()
                && s.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
        }),
        "var" => v
            .as_str()
            .is_some_and(|s| s.len() <= MAX_KEPT_NAME && is_placeholder(s)),
        "enum" => v
            .as_str()
            .is_some_and(|s| field.values.iter().any(|x| x == s)),
        "selector_or_false" => text(v) || v == &Value::Bool(false),
        "target" | "js_or_target" | "want" => text(v) || v.is_object(),
        "table" => v.is_object() || v.is_array(),
        "ms" | "integer" => {
            return whole(v, field);
        }
        "number" => {
            return number(v, field, v.as_f64().is_some_and(f64::is_finite), "a number");
        }
        // a type this app does not know yet: testing.nvim checks it when the case runs
        _ => true,
    };
    (!ok).then(|| {
        let what = match field.kind_in(engine) {
            "enum" => format!("one of {}", field.values.join(", ")),
            "true" => "true".to_owned(),
            "boolean" => "true or false".to_owned(),
            "name" => "letters, digits, '_' and '-'".to_owned(),
            "var" => {
                format!("letters, digits and '_', from a letter, at most {MAX_KEPT_NAME}")
            }
            "selector_or_false" => "a CSS selector, or false".to_owned(),
            "target" | "js_or_target" | "want" => "a text or an object".to_owned(),
            "table" => "a table".to_owned(),
            _ => "a text".to_owned(),
        };
        format!("must be {what}")
    })
}

fn whole(v: &Value, field: &Field) -> Option<String> {
    // a whole number also when it is written with a fraction of zero (`2000.0`), as testing.nvim takes it
    let is_whole = v
        .as_f64()
        .is_some_and(|x| x.is_finite() && x.fract() == 0.0);
    number(v, field, is_whole, "a whole number")
}

fn number(v: &Value, field: &Field, is_number: bool, what: &str) -> Option<String> {
    let x = v.as_f64().filter(|_| is_number);
    let within =
        x.is_some_and(|x| field.min.is_none_or(|m| x >= m) && field.max.is_none_or(|m| x <= m));
    if within {
        return None;
    }
    Some(match (field.min, field.max) {
        (Some(lo), Some(hi)) => format!("must be {what} from {lo} to {hi}"),
        (Some(lo), None) => format!("must be {what} from {lo}"),
        (None, Some(hi)) => format!("must be {what} up to {hi}"),
        (None, None) => format!("must be {what}"),
    })
}
