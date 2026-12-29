//! A file is read and checked as testing.nvim does: the examples of testing.nvim are clean, and each kind of mistake is
//! named with its file, its step (from 1) and its field.

use std::path::{Path, PathBuf};

use testcase_core::check::{self, Kind, Modules, Problem};
use testcase_core::Catalog;

fn fixtures() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures")
}

/// The problems of a case with these steps (and engine), checked as `t.case.json` in the fixtures folder. A desktop or
/// webview case names an app, as it must.
fn problems_of(engine: &str, steps: &str) -> Vec<Problem> {
    let app = if engine == "desktop" || engine == "webview" {
        r#""app":"demo","#
    } else {
        ""
    };
    let text = format!(
        r#"{{"schema":"testing-case/1","kind":"case","id":"t","title":"T","engine":"{engine}",{app}"steps":[{steps}]}}"#
    );
    check::check_text(&text, "t.case.json", Some(&fixtures()), &Catalog::pinned())
        .unwrap()
        .problems
}

fn one(engine: &str, steps: &str) -> (Option<usize>, Option<String>, String) {
    let p = problems_of(engine, steps);
    assert_eq!(p.len(), 1, "{p:?}");
    (p[0].step, p[0].field.clone(), p[0].message.clone())
}

#[test]
fn the_examples_of_testing_nvim_are_clean_and_canonical() {
    let catalog = Catalog::pinned();
    for name in [
        "sign-in.case.json",
        "float.case.json",
        "order.case.json",
        "login.module.json",
        "smoke.list.json",
    ] {
        let loaded = check::load(&fixtures().join(name), &catalog).unwrap();
        assert!(loaded.problems.is_empty(), "{name}: {:?}", loaded.problems);
        assert!(loaded.canonical, "{name}");
    }
    let list = check::load(&fixtures().join("smoke.list.json"), &catalog).unwrap();
    assert_eq!(list.kind, Kind::List);
}

#[test]
fn a_file_of_another_schema_kind_or_name_is_refused_with_one_problem() {
    let catalog = Catalog::pinned();
    let refused = |text: &str, name: &str| {
        check::check_text(text, name, None, &catalog)
            .unwrap_err()
            .to_string()
    };
    assert!(refused("{", "a.case.json").contains("not JSON"));
    assert!(refused("[]", "a.case.json").contains("a JSON object"));
    assert_eq!(
        refused(r#"{"schema":"testing-case/2"}"#, "a.case.json"),
        "a.case.json: written for testing-case/2, this app reads testing-case/1 (update testing-desktop)"
    );
    let head = r#"{"schema":"testing-case/1","kind":"case","id":"a","title":"A","engine":"rpc","steps":[]}"#;
    assert_eq!(
        refused(head, "b.case.json"),
        r#"b.case.json: id: id is "a", the file is named "b""#
    );
    assert_eq!(
        refused(head, "a.module.json"),
        "a.module.json: a case is a file *.case.json"
    );
    assert!(
        refused(&head.replace("\"case\"", "\"suite\""), "a.case.json").contains("kind must be")
    );
    assert!(refused(
        &head.replace("\"id\":\"a\"", "\"id\":\"../a\""),
        "a.case.json"
    )
    .contains("id: letters"));
}

#[test]
fn a_step_is_named_by_its_number_and_field() {
    // an unknown field of a step
    assert_eq!(
        one("rpc", r#"{"keys":"x"},{"keys":"y","speed":2}"#),
        (
            Some(2),
            Some("speed".into()),
            "unknown field of a keys step".into()
        )
    );
    // no action, two actions
    let (step, field, message) = one("rpc", r#"{"note":"n"}"#);
    assert_eq!((step, field), (Some(1), None));
    assert!(
        message.starts_with("has no action (one of keys, "),
        "{message}"
    );
    assert_eq!(
        one("rpc", r#"{"keys":"x","lua":"y"}"#).2,
        "has two actions (keys and lua): one per step"
    );
    // a required field
    assert_eq!(
        one("browser", r##"{"fill":"#name"}"##),
        (Some(1), Some("value".into()), "missing".into())
    );
    // a type, a limit, the values of an enum
    assert_eq!(
        one("rpc", r#"{"keys":"x","ignore_errmsg":"yes"}"#),
        (
            Some(1),
            Some("ignore_errmsg".into()),
            "must be true or false".into()
        )
    );
    assert_eq!(
        one("rpc", r#"{"wait":"true","timeout":0}"#).2,
        "must be a whole number from 1 to 600000"
    );
    assert_eq!(
        one("rpc", r#"{"wait":"true","timeout":1.5}"#).2,
        "must be a whole number from 1 to 600000"
    );
    assert_eq!(
        one("browser", r#"{"scheme":"blue"}"#).2,
        "must be one of light, dark"
    );
    assert_eq!(
        one("rpc", r#"{"screen":"a b"}"#).2,
        "must be letters, digits, '_' and '-'"
    );
    assert_eq!(one("browser", r#"{"blur":false}"#).2, "must be true");
    // a step is an object
    assert_eq!(one("rpc", r#""x""#).2, "a step is an object");
}

/// `keep` with `as` keeps a value; `${name}` in a later step takes it. The words are those of testing.nvim
/// (`testing.sheet.keep`), the place is the field of the step.
#[test]
fn a_name_no_step_before_has_kept_is_named_at_its_field() {
    let keep = r#"{"keep":"vim.g.n","as":"order"}"#;
    let clean = |engine: &str, steps: &str| {
        assert_eq!(problems_of(engine, steps), [], "{steps}");
    };
    let unknown = |engine: &str, steps: &str, at: (usize, &str), words: &str| {
        assert_eq!(
            one(engine, steps),
            (Some(at.0), Some(at.1.to_owned()), words.to_owned()),
            "{steps}"
        );
    };
    clean(
        "rpc",
        &(keep.to_owned() + r#",{"expect":"'${order}' ~= ''"}"#),
    );
    unknown(
        "rpc",
        &(keep.to_owned() + r#",{"lua":"x()"},{"expect":"'${oder}' ~= ''"}"#),
        (3, "expect"),
        "no step before keeps ${oder} (kept so far: order); $${oder} is the text itself",
    );
    // kept only later, and a step does not read its own value
    unknown(
        "rpc",
        &(r#"{"expect":"'${order}' ~= ''"},"#.to_owned() + keep),
        (1, "expect"),
        "no step before keeps ${order} (nothing is kept yet); $${order} is the text itself",
    );
    unknown(
        "rpc",
        r#"{"keep":"'${order}'","as":"order"}"#,
        (1, "keep"),
        "no step before keeps ${order} (nothing is kept yet); $${order} is the text itself",
    );
    // deep in a value: the field of the step is named
    unknown(
        "browser",
        r#"{"keep":{"text":"4711"},"as":"n"},{"wait":{"text":"No ${m}"}}"#,
        (2, "wait"),
        "no step before keeps ${m} (kept so far: n); $${m} is the text itself",
    );
    // two dollars write the text, three a dollar and the value; other braces and the note hold no names
    clean(
        "rpc",
        &(keep.to_owned()
            + r#",{"lua":"x('$${oder} $$${order} ${a.b} ${} ${ $ ${'","note":"${why}"}"#),
    );
    unknown(
        "rpc",
        &(keep.to_owned() + r#",{"lua":"x('$$${oder}')"}"#),
        (2, "lua"),
        "no step before keeps ${oder} (kept so far: order); $${oder} is the text itself",
    );
    // a case that keeps nothing has no names
    clean("rpc", r#"{"lua":"x('${free}')"}"#);
    // the name itself
    let bad = "must be letters, digits and '_', from a letter, at most 30";
    unknown("rpc", r#"{"keep":"1","as":"1a"}"#, (1, "as"), bad);
    unknown("rpc", r#"{"keep":"1","as":""}"#, (1, "as"), bad);
    unknown("rpc", r#"{"keep":"1"}"#, (1, "as"), "missing");
    // the address of an `open` may name a value of the app of the case
    let steps = r#"{"keep":"location.hash","as":"n"},{"open":"${link}#${n}"}"#;
    unknown(
        "browser",
        steps,
        (2, "open"),
        "no step before keeps ${link} (kept so far: n); $${link} is the text itself",
    );
    let text = r#"{"schema":"testing-case/1","kind":"case","id":"t","title":"T","engine":"browser","app":"shop","steps":["#
        .to_owned()
        + steps
        + "]}";
    let loaded = check::check_text(&text, "t.case.json", None, &Catalog::pinned()).unwrap();
    assert_eq!(loaded.problems, []);
}

#[test]
fn a_step_of_another_engine_is_named_and_a_field_takes_the_type_of_its_engine() {
    assert_eq!(
        one("rpc", r##"{"click":"#save"}"##),
        (
            Some(1),
            Some("click".into()),
            "click is not a step of a rpc case".into()
        )
    );
    // `wait` is Lua in the editor, a text or { name, state } on the desktop: an object is right only there
    assert!(problems_of("desktop", r#"{"wait":{"name":"Save","state":"enabled"}}"#).is_empty());
    assert_eq!(
        one("rpc", r#"{"wait":{"name":"Save"}}"#).2,
        "must be a text"
    );
    // a manual case asks only
    assert!(problems_of("manual", r#"{"ask":"Does it look right?"}"#).is_empty());
    assert_eq!(
        one("manual", r#"{"keys":"x"}"#).2,
        "keys is not a step of a manual case"
    );
}

#[test]
fn the_head_of_a_case_is_checked_field_by_field() {
    let catalog = Catalog::pinned();
    let text = r#"{"schema":"testing-case/1","kind":"case","id":"t","title":"","engine":"vim","sizes":[{"rows":0,"cols":80}],"judge":"x","steps":[]}"#;
    let got = check::check_text(text, "t.case.json", None, &catalog).unwrap();
    let at: Vec<String> = got.problems.iter().map(Problem::at).collect();
    assert_eq!(
        at,
        ["title", "engine", "judge", "sizes"],
        "{:?}",
        got.problems
    );
    assert_eq!(
        got.problems[1].to_string(),
        "t.case.json: engine: must be rpc, pty, browser, webview, desktop or manual"
    );
    assert!(!got.canonical);
    // an rpc case without steps
    let empty = r#"{"schema":"testing-case/1","kind":"case","id":"t","title":"T","engine":"rpc","steps":[]}"#;
    let got = check::check_text(empty, "t.case.json", None, &catalog).unwrap();
    assert_eq!(got.problems[0].message, "a rpc case needs steps");
}

/// The problems of the head of a case of `engine` with these further fields (`"k":v,...`), as `field: message`.
fn head_problems(engine: &str, fields: &str) -> Vec<String> {
    let text = format!(
        r#"{{"schema":"testing-case/1","kind":"case","id":"t","title":"T","engine":"{engine}",{fields}"steps":[{{"ask":"ok?"}}]}}"#
    );
    check::check_text(&text, "t.case.json", None, &Catalog::pinned())
        .unwrap()
        .problems
        .iter()
        .filter(|p| p.step.is_none())
        .map(|p| format!("{}: {}", p.at(), p.message))
        .collect()
}

#[test]
fn the_further_fields_of_the_head_are_checked_as_testing_sheet_checks_a_sheet() {
    // what fits the engine is clean
    assert_eq!(
        head_problems(
            "browser",
            r#""task":"a/b","feature":"f","app":"demo-hub","sizes":[{"rows":700,"cols":1200}],"judge":["x"],"manual":["y"],"notes":"","#
        ),
        Vec::<String>::new()
    );
    assert_eq!(
        head_problems(
            "rpc",
            r#""minit":"TESTS/minimal_init.lua","args":["-c","echo"],"prompts":"real","ui":"before-enter","fakes":["xdg-open"],"sizes":[{"rows":24,"cols":80}],"perf":"cli","#
        ),
        Vec::<String>::new()
    );
    // the values
    assert_eq!(
        head_problems(
            "rpc",
            r#""task":4,"minit":3,"notes":7,"config":"mine","prompts":"yes","ui":"late","perf":"gui","#
        ),
        [
            "task: a text",
            "minit: a text",
            "notes: a text",
            "config: must be \"user\"",
            "prompts: must be \"cancel\" or \"real\"",
            "ui: must be \"after-start\" or \"before-enter\"",
            "perf: must be \"cli\"",
            "minit: config \"user\" runs the user's init: no minit",
        ]
    );
    // the command line of the child and its stand-ins, as `check_args` and `check_fakes` of testing.sheet
    assert_eq!(
        head_problems(
            "pty",
            r#""args":["-c","echo","--clean"],"fakes":["git","git"],"#
        ),
        [
            "args: argument 3: --clean is refused (only +cmd, -c, --cmd and file names)",
            "fakes: program 2: git twice",
        ]
    );
    assert_eq!(
        head_problems("rpc", r#""args":["-c"],"fakes":[],"judge":[""],"#),
        [
            "judge: a list of texts, none empty",
            "args: argument 1: -c takes a command after it",
            "fakes: 1 to 8 programs: a list of names, or an object of names with their answers",
        ]
    );
    // a stand-in with an answer: each problem at its own part, all of them at once
    assert_eq!(
        head_problems(
            "pty",
            r#""fakes":{"gh":{"stdout":1,"stdin":true},"git.exe":{"exit_code":256,"sleep_ms":0},"../x":{},"jq":"1"},"tmux":{"allow_passthrough":"on","x":1},"#
        ),
        [
            "tmux.allow_passthrough: true or false",
            "tmux.x: not a field of tmux (allow_passthrough)",
            "fakes.../x: a program name (letters, digits, '_', '-'; no path, no extension but .exe)",
            "fakes.gh.stdin: not an answer (one of stdout, stderr, exit_code, sleep_ms)",
            "fakes.gh.stdout: a text without NUL",
            "fakes.git.exe.exit_code: a whole number from 0 to 255",
            "fakes.git.exe.sleep_ms: milliseconds, a whole number from 1 to 60000",
            "fakes.jq: an object with stdout, stderr, exit_code, sleep_ms",
        ]
    );
    assert_eq!(
        head_problems("browser", r#""app":"../x","#),
        ["app: an app of .testing.lua: letters, digits, '_', '-', '.'"]
    );
    // the sizes: pixels up to 4000 for a page, rows and columns up to 1000 for a terminal
    assert_eq!(
        head_problems("browser", r#""sizes":[{"rows":4000,"cols":4000}],"#),
        Vec::<String>::new()
    );
    assert_eq!(
        head_problems("rpc", r#""sizes":[{"rows":1001,"cols":80}],"#),
        ["sizes: a list of { rows, cols }, whole numbers from 1 to 1000"]
    );
    // which engine a field belongs to
    assert_eq!(
        head_problems(
            "browser",
            r#""config":"user","args":[],"prompts":"real","ui":"after-start","fakes":[],"#
        ),
        [
            "prompts: belongs to an rpc case",
            "ui: belongs to an rpc case",
            "config: belongs to an rpc or pty case",
            "args: belongs to an rpc or pty case",
            "fakes: belongs to an rpc or pty case",
        ]
    );
    assert_eq!(
        head_problems("manual", r#""app":"demo","#),
        ["app: belongs to an rpc, pty, browser, desktop or webview case"]
    );
    assert_eq!(
        head_problems("desktop", ""),
        ["app: a desktop case names its app"]
    );
    assert_eq!(
        head_problems("desktop", r#""app":"demo","#),
        Vec::<String>::new()
    );
    // a window that is open already in place of an app, as `testing.sheet.attach` takes it
    for right in [
        r#""attach":{"title":"Notes"},"#,
        r#""attach":{"program":"notes.exe","title":null},"#,
        r#""attach":{"title":"Notes","program":"notes"},"#,
    ] {
        assert_eq!(
            head_problems("desktop", right),
            Vec::<String>::new(),
            "{right}"
        );
    }
    let none = ["attach: an object { title, program }, one of them at least"];
    for wrong in [
        r#""attach":{},"#,
        r#""attach":[],"#,
        r#""attach":"Notes","#,
        r#""attach":{"title":null},"#,
    ] {
        assert_eq!(head_problems("desktop", wrong), none, "{wrong}");
    }
    assert_eq!(
        head_problems(
            "desktop",
            r#""attach":{"title":" ","program":"C:/x/notes.exe","pid":7},"app":"demo","sizes":[{"rows":1,"cols":1}],"#
        ),
        [
            "app: not with attach: the window of a running program is taken as it is",
            "sizes: not with attach: the window of a running program is taken as it is",
            "attach: unknown field pid (title and program)",
            "attach.program: a file name, not a path",
            "attach.title: a text that is not empty",
        ]
    );
    assert_eq!(
        head_problems("webview", r#""app":"demo","attach":{"title":"Notes"},"#),
        ["attach: belongs to a desktop case"]
    );
}

#[test]
fn the_chromium_of_an_extension_is_a_name_and_never_a_path() {
    let of = |v: &str| head_problems("browser", &format!(r#""extension":"ext","chromium":{v},"#));
    assert_eq!(of(r#""chrome-for-testing""#), Vec::<String>::new());
    for bad in [
        r#""C:/chrome.exe""#,
        r#""../chrome""#,
        r#""-x""#,
        r#""""#,
        "1",
    ] {
        assert_eq!(
            of(bad),
            ["chromium: a name of sheets.browser.chromium in .testing.lua (letters, digits, '.', '_', '-'), not a path"],
            "{bad}"
        );
    }
    assert_eq!(
        head_problems("browser", r#""chromium":"stable","#),
        ["chromium: belongs to a browser case with an extension"]
    );
}

#[test]
fn the_native_host_is_checked_at_its_parts_and_only_goes_with_an_extension() {
    let host = |v: &str| {
        head_problems(
            "browser",
            &format!(r#""extension":"ext","native_host":{v},"#),
        )
    };
    assert_eq!(
        host(
            r#"{"name":"io.example.app_1","path":"target/debug/host${exe}","env":{"HOST_MODE":"test"}}"#
        ),
        Vec::<String>::new()
    );
    // without an extension the engine refuses the sheet
    assert_eq!(
        head_problems(
            "browser",
            r#""native_host":{"name":"io.example","path":"host"},"#
        ),
        ["native_host: belongs to a browser case with an extension"]
    );
    // each part where it is wrong
    assert_eq!(
        host(r#"{"name":"Io.Example","path":"host"}"#),
        ["native_host.name: dot-separated parts of a-z, 0-9 and _ (Chromium's rule for a host)"]
    );
    for path in [
        r#""""#,
        r#""/abs""#,
        r#""C:/x""#,
        r#""a/../b""#,
        r#""..\\b""#,
        "3",
    ] {
        assert_eq!(
            host(&format!(r#"{{"name":"io.example","path":{path}}}"#)),
            ["native_host.path: the host program, relative to the project root (no '..', not absolute)"],
            "{path}"
        );
    }
    assert_eq!(
        host(r#"{"name":"a..b","path":"x","port":1,"env":{"NVIM_X":"1"}}"#),
        [
            "native_host: unknown field port (name, path and env)",
            "native_host.env: an object { NAME = text }: letters, digits, _ (not NVIM*), text without control characters",
            "native_host.name: dot-separated parts of a-z, 0-9 and _ (Chromium's rule for a host)",
        ]
    );
    assert_eq!(
        host(r#""io.example""#),
        ["native_host: an object { name, path }"]
    );
}

#[test]
fn a_target_of_a_module_is_looked_up_next_to_the_case_and_checked_as_its_value() {
    // login.module.json (browser): targets user, password, submit
    assert!(problems_of(
        "browser",
        r#"{"fill":{"module":"login","target":"user"},"value":"me"}"#
    )
    .is_empty());
    assert_eq!(
        one("browser", r#"{"click":{"module":"login","target":"nope"}}"#),
        (
            Some(1),
            Some("click".into()),
            "module login has no target nope".into()
        )
    );
    let (_, _, message) = one("browser", r#"{"click":{"module":"gone","target":"x"}}"#);
    assert_eq!(message, "no gone.module.json");
    // the module is for the browser
    let (_, field, message) = one(
        "desktop",
        r#"{"click":{"module":"login","target":"submit"}}"#,
    );
    assert_eq!(field.as_deref(), Some("click"));
    assert_eq!(message, "module login is for browser, the case for desktop");
    // without a folder no module is there
    let text = r#"{"schema":"testing-case/1","kind":"case","id":"t","title":"T","engine":"browser","steps":[{"click":{"module":"login","target":"submit"}}]}"#;
    let mut none = Modules::in_dir(None);
    let (kind, doc) = check::decode(text, "t.case.json").unwrap();
    let p = check::check(kind, &doc, "t.case.json", &Catalog::pinned(), &mut none);
    assert_eq!(p[0].message, "no login.module.json");
}

#[test]
fn a_list_names_cases_that_are_there_and_a_module_has_targets() {
    let catalog = Catalog::pinned();
    let list = r#"{"schema":"testing-case/1","kind":"list","id":"l","cases":["sign-in","gone",3]}"#;
    let got = check::check_text(list, "l.list.json", Some(&fixtures()), &catalog).unwrap();
    let said: Vec<String> = got.problems.iter().map(ToString::to_string).collect();
    assert_eq!(
        said,
        [
            "l.list.json: cases[2]: no gone.case.json",
            "l.list.json: cases[3]: an id",
        ]
    );
    let module =
        r#"{"schema":"testing-case/1","kind":"module","id":"m","engine":"manual","targets":[]}"#;
    let got = check::check_text(module, "m.module.json", None, &catalog).unwrap();
    let at: Vec<String> = got.problems.iter().map(Problem::at).collect();
    assert_eq!(at, ["engine", "targets"]);
}

#[test]
fn a_file_name_says_its_kind_and_id_and_nothing_else_is_one() {
    assert_eq!(
        Kind::of_file("login.module.json"),
        Some((Kind::Module, "login"))
    );
    assert_eq!(Kind::of_file("a.b.case.json"), Some((Kind::Case, "a.b")));
    for bad in [
        "../a.case.json",
        "a/b.case.json",
        ".case.json",
        "a.json",
        "-a.list.json",
        "a b.case.json",
    ] {
        assert_eq!(Kind::of_file(bad), None, "{bad}");
    }
}

#[test]
fn a_whole_number_written_with_a_zero_fraction_is_whole_as_testing_nvim_takes_it() {
    assert!(problems_of("rpc", r#"{"wait":"true","timeout":2000.0}"#).is_empty());
    assert_eq!(
        one("rpc", r#"{"wait":"true","timeout":2000.5}"#).2,
        "must be a whole number from 1 to 600000"
    );
}

#[test]
fn a_module_that_names_no_engine_is_said_so() {
    let dir = std::env::temp_dir().join(format!("testcase-core-noengine-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(
        dir.join("bare.module.json"),
        r##"{"schema":"testing-case/1","kind":"module","id":"bare","targets":{"go":"#go"}}"##,
    )
    .unwrap();
    let text = r#"{"schema":"testing-case/1","kind":"case","id":"t","title":"T","engine":"browser","steps":[{"click":{"module":"bare","target":"go"}}]}"#;
    let got = check::check_text(text, "t.case.json", Some(&dir), &Catalog::pinned()).unwrap();
    std::fs::remove_dir_all(&dir).unwrap();
    assert_eq!(got.problems.len(), 1, "{:?}", got.problems);
    assert_eq!(got.problems[0].message, "module bare names no engine");
}

#[test]
fn the_limits_of_a_case_name_an_unknown_key_at_it() {
    let problems = head_problems("rpc", r#""limits":{"wait":10,"waits":1,"lua":0},"#);
    assert_eq!(
        problems,
        [
            "limits.lua: milliseconds, a whole number from 1 to 600000",
            "limits.waits: not a limit (one of wait, lua, settle, expect)",
        ]
    );
}
