//! The core as the web variant calls it (`testcase_core::web`): the same problems as the hub, which reads the folder on
//! disk, when the page sends the texts of the folder along.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use serde_json::{json, Value};
use testcase_core::check::{self, Problem};
use testcase_core::{web, Catalog};

fn fixtures() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures")
}

/// The files of the fixtures folder, file name -> text.
fn folder() -> BTreeMap<String, String> {
    std::fs::read_dir(fixtures())
        .unwrap()
        .map(|e| e.unwrap().path())
        .filter(|p| p.is_file())
        .map(|p| {
            let name = p.file_name().unwrap().to_str().unwrap().to_owned();
            (name, std::fs::read_to_string(&p).unwrap())
        })
        .collect()
}

fn call(request: &Value) -> Value {
    serde_json::from_str(&web::call(&request.to_string())).unwrap()
}

fn problems(list: &[Problem]) -> Value {
    Value::Array(list.iter().map(Problem::json).collect())
}

/// What the hub says of `text` as the file `name` in the fixtures folder, in the fields of `web::call`'s `read`.
fn native(text: &str, name: &str) -> Value {
    match check::check_text(text, name, Some(&fixtures()), &Catalog::pinned()) {
        Ok(l) => json!({
            "doc": Value::Object(l.doc), "refused": null, "problems": problems(&l.problems), "canonical": l.canonical,
        }),
        Err(p) => json!({ "doc": null, "refused": p.json(), "problems": [], "canonical": false }),
    }
}

#[test]
fn a_file_read_through_the_web_has_the_problems_the_hub_finds_in_the_folder() {
    let files = folder();
    let mut texts: Vec<(String, String)> = files
        .iter()
        .filter(|(n, _)| n.ends_with(".json"))
        .map(|(n, t)| (n.clone(), t.clone()))
        .collect();
    assert!(texts.len() >= 4, "{texts:?}");
    // and broken ones: a missing module, a missing case of a list, a step of another engine, no JSON
    let sign_in = files["sign-in.case.json"].clone();
    texts.push((
        "sign-in.case.json".into(),
        sign_in.replace("\"login\"", "\"gone\""),
    ));
    texts.push((
        "l.list.json".into(),
        r#"{"schema":"testing-case/1","kind":"list","id":"l","title":"L","cases":["sign-in","gone"]}"#.into(),
    ));
    texts.push((
        "t.case.json".into(),
        r#"{"schema":"testing-case/1","kind":"case","id":"t","title":"T","engine":"rpc","app":"x","steps":[{"open":"x"}]}"#.into(),
    ));
    texts.push(("x.case.json".into(), "{".into()));
    let mut some_problem = false;
    for (name, text) in &texts {
        let got = call(&json!({ "op": "read", "file": name, "text": text, "files": files }));
        assert_eq!(got, native(text, name), "{name}");
        some_problem |=
            got["problems"].as_array().is_some_and(|p| !p.is_empty()) || !got["refused"].is_null();
    }
    // the comparison is worth something only if some of them have problems
    assert!(some_problem);
    let gone = call(
        &json!({ "op": "read", "file": "l.list.json", "text": texts[texts.len() - 3].1, "files": files }),
    );
    assert_eq!(gone["problems"][0]["message"], "no gone.case.json");
}

#[test]
fn the_rows_of_the_folder_in_one_call_are_what_a_read_of_each_file_says() {
    let mut files = folder();
    // broken ones too: a missing module, a case of a list that is not there, no JSON, a file too large, and a file
    // of no schema, which gets no row
    files.insert(
        "b.case.json".into(),
        files["sign-in.case.json"]
            .replace("\"login\"", "\"gone\"")
            .replace("\"sign-in\"", "\"b\""),
    );
    files.insert(
        "l.list.json".into(),
        r#"{"schema":"testing-case/1","kind":"list","id":"l","title":"L","cases":["sign-in","gone"]}"#.into(),
    );
    files.insert("x.case.json".into(), "{".into());
    files.insert("y.case.json".into(), "x".repeat(check::MAX_BYTES + 1));
    files.insert("notes.md".into(), "# no case".into());
    let got = call(&json!({ "op": "cases", "files": files }));
    let want: Vec<Value> = files
        .iter()
        .filter(|(n, _)| n.ends_with(".json"))
        .map(|(file, text)| {
            let r = call(&json!({ "op": "read", "file": file, "text": text, "files": files }));
            if r["refused"].is_null() {
                let doc = &r["doc"];
                json!({
                    "file": file, "kind": doc["kind"], "id": doc["id"], "title": doc["title"],
                    "engine": doc["engine"], "problems": r["problems"].as_array().unwrap().len(),
                    "canonical": r["canonical"],
                })
            } else {
                json!({ "file": file, "refused": r["refused"]["message"] })
            }
        })
        .collect();
    assert_eq!(got, json!({ "files": want }));
    // worth something only with clean rows, rows with problems and refused ones
    let rows = want.iter();
    assert!(rows.clone().any(|r| r["problems"] == 0));
    assert!(rows.clone().any(|r| r["problems"].as_u64() > Some(0)));
    assert!(rows.clone().any(|r| !r["refused"].is_null()));
    // the kind is the word of the file's kind, as the hub's row has it
    assert_eq!(got["files"][0]["file"], "b.case.json");
    assert_eq!(got["files"][0]["kind"], "case");
    assert_eq!(
        call(&json!({ "op": "cases" })),
        json!({ "files": [] }),
        "no files: an empty folder"
    );
}

#[test]
fn a_read_and_a_check_need_the_texts_of_the_modules_and_only_the_names_of_the_rest() {
    let mut files = folder();
    files.insert(
        "l.list.json".into(),
        r#"{"schema":"testing-case/1","kind":"list","id":"l","title":"L","cases":["sign-in","gone"]}"#.into(),
    );
    // what the page sends while typing: the modules whole, every other file by its name alone
    let names: BTreeMap<String, String> = files
        .iter()
        .map(|(n, t)| {
            let text = if n.ends_with(".module.json") {
                t.clone()
            } else {
                String::new()
            };
            (n.clone(), text)
        })
        .collect();
    for (name, text) in files.iter().filter(|(n, _)| n.ends_with(".json")) {
        let read = |f: &BTreeMap<String, String>| {
            call(&json!({ "op": "read", "file": name, "text": text, "files": f }))
        };
        assert_eq!(read(&names), read(&files), "read {name}");
        let doc: Value = serde_json::from_str(text).unwrap();
        let check = |f: &BTreeMap<String, String>| {
            call(&json!({ "op": "check", "file": name, "doc": doc, "files": f }))
        };
        assert_eq!(check(&names), check(&files), "check {name}");
    }
    // worth something only with a module in use and a list with a case that is not there
    let list = call(
        &json!({ "op": "read", "file": "l.list.json", "text": files["l.list.json"], "files": names }),
    );
    assert_eq!(list["problems"][0]["message"], "no gone.case.json");
    let case = call(
        &json!({ "op": "read", "file": "sign-in.case.json", "text": files["sign-in.case.json"], "files": names }),
    );
    assert_eq!(
        case["problems"],
        json!([]),
        "the module login is there: {case}"
    );
}

#[test]
fn without_the_files_of_the_folder_a_module_and_a_case_of_a_list_are_missing() {
    let files = folder();
    let read =
        |name: &str| call(&json!({ "op": "read", "file": name, "text": files[name], "files": {} }));
    let case = read("sign-in.case.json");
    assert!(
        case["problems"]
            .as_array()
            .unwrap()
            .iter()
            .any(|p| p["message"] == "no login.module.json"),
        "{case}"
    );
    let list = read("smoke.list.json");
    assert!(!list["problems"].as_array().unwrap().is_empty(), "{list}");
}

#[test]
fn a_check_gives_the_canonical_text_a_save_writes_and_the_problems_of_it() {
    let files = folder();
    let text = &files["sign-in.case.json"];
    let doc: Value = serde_json::from_str(text).unwrap();
    let got =
        call(&json!({ "op": "check", "file": "sign-in.case.json", "doc": doc, "files": files }));
    assert_eq!(got["text"], json!(text), "the example is canonical");
    assert_eq!(got["problems"], json!([]));
    assert!(got["refused"].is_null());
    let mut bad = doc.clone();
    bad["title"] = json!(7);
    let got =
        call(&json!({ "op": "check", "file": "sign-in.case.json", "doc": bad, "files": files }));
    assert_eq!(got["problems"][0]["at"], "title", "{got}");
    // a doc whose id is not its file name is refused, as the hub refuses it
    let got =
        call(&json!({ "op": "check", "file": "other.case.json", "doc": doc, "files": files }));
    assert!(got["text"].is_null());
    assert!(
        got["refused"]["message"]
            .as_str()
            .unwrap()
            .contains("the file is named \"other\""),
        "{got}"
    );
}

#[test]
fn the_engines_and_their_catalog_are_the_hubs() {
    let engines = call(&json!({ "op": "engines" }));
    let names: Vec<&str> = engines["engines"]
        .as_array()
        .unwrap()
        .iter()
        .map(|e| e.as_str().unwrap())
        .collect();
    assert!(
        names.contains(&"browser") && names.contains(&"rpc") && names.contains(&"manual"),
        "{names:?}"
    );
    let browser = call(&json!({ "op": "catalog", "engine": "browser" }));
    assert_eq!(
        browser,
        testcase_core::edit::for_engine(&Catalog::pinned(), "browser").unwrap()
    );
    assert_eq!(
        call(&json!({ "op": "catalog", "engine": "nope" })),
        json!({ "error": "no engine nope" })
    );
}

#[test]
fn a_request_that_is_none_is_answered_with_an_error() {
    let err = |request: &str| {
        serde_json::from_str::<Value>(&web::call(request)).unwrap()["error"]
            .as_str()
            .unwrap()
            .to_owned()
    };
    assert_eq!(err("{"), "the request must be a JSON object");
    assert_eq!(err("[]"), "the request must be a JSON object");
    assert_eq!(err(r#"{"op":"x"}"#), "unknown op \"x\"");
    assert_eq!(
        err(r#"{"op":"read","file":"a.case.json"}"#),
        "text must be a string"
    );
    assert_eq!(
        err(r#"{"op":"read","file":"a.case.json","text":"{}","files":[]}"#),
        "files must be an object: file name -> text"
    );
    assert_eq!(
        err(r#"{"op":"read","file":"a.case.json","text":"{}","files":{"m.module.json":1}}"#),
        "files.m.module.json must be the text of the file"
    );
    assert_eq!(
        err(r#"{"op":"check","file":"a.case.json","doc":[]}"#),
        "doc must be the document, an object"
    );
    // a text larger than a file may be is refused, not read
    let big = "x".repeat(check::MAX_BYTES + 1);
    let got = call(&json!({ "op": "read", "file": "a.case.json", "text": big }));
    assert!(
        got["refused"]["message"]
            .as_str()
            .unwrap()
            .starts_with("larger than"),
        "{got}"
    );
}

#[test]
fn a_rename_gives_the_files_to_write_in_order_as_the_hub_writes_them() {
    let files = folder();
    let got = call(
        &json!({ "op": "rename", "from": "sign-in.case.json", "to": "log-in", "files": files }),
    );
    let changes = got["changes"].as_array().unwrap();
    let names: Vec<&str> = changes
        .iter()
        .map(|c| c["name"].as_str().unwrap())
        .collect();
    // the new file first, the list that names it, the old file last (no text: taken away)
    assert_eq!(names.first(), Some(&"log-in.case.json"), "{got}");
    assert!(names.contains(&"smoke.list.json"), "{got}");
    assert_eq!(names.last(), Some(&"sign-in.case.json"), "{got}");
    assert!(changes.last().unwrap()["text"].is_null());
    let new_text = changes[0]["text"].as_str().unwrap();
    assert!(
        new_text.contains("\"id\": \"log-in\"") || new_text.contains("\"id\":\"log-in\""),
        "{new_text}"
    );
    // each text is what the core writes: canonical, and clean in the folder after the rename
    let mut after = files.clone();
    after.remove("sign-in.case.json");
    for c in &changes[..changes.len() - 1] {
        after.insert(
            c["name"].as_str().unwrap().to_owned(),
            c["text"].as_str().unwrap().to_owned(),
        );
    }
    for c in &changes[..changes.len() - 1] {
        let name = c["name"].as_str().unwrap();
        let read =
            call(&json!({ "op": "read", "file": name, "text": after[name], "files": after }));
        assert_eq!(read["problems"], json!([]), "{name}: {read}");
        assert_eq!(read["canonical"], json!(true), "{name}");
    }
    let refused = |to: &str, from: &str| {
        call(&json!({ "op": "rename", "from": from, "to": to, "files": files }))["refused"]["code"]
            .clone()
    };
    assert_eq!(refused("no way", "sign-in.case.json"), "bad_id");
    assert_eq!(refused("Float", "sign-in.case.json"), "taken");
    assert_eq!(refused("x", "gone.case.json"), "refused");
    // the same name: nothing to do
    assert_eq!(
        call(
            &json!({ "op": "rename", "from": "sign-in.case.json", "to": "sign-in", "files": files })
        ),
        json!({ "changes": [] })
    );
}
